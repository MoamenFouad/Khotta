"""Roasts: a funny nudge in Egyptian Franko when someone goes quiet on their tasks.

Opt-in only: a person is roasted only if they turned "Roast me when I slack" on.
- Automatic: once a day at most, between 10 am and 10 pm their time, if they have open tasks
  due soon (or overdue) and haven't touched anything for 2 days (1 day if a task is overdue).
- Manual: a teammate taps 🔥 on the Team page, at most once every 6 hours per pair.
Roasts are about the work only: never looks, family, religion, money or anything personal.
"""

import logging
import random
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import Activity, ReminderLog, Task, TaskComment, User, utcnow
from .push import notify
from .roast_lines import MILD, OVERDUE, SOON, SPICY

log = logging.getLogger("khotta.roast")

IDLE_HOURS = 48
IDLE_HOURS_OVERDUE = 24

def _idle_text(hours: float) -> str:
    days = int(hours // 24)
    if days >= 3:
        return f"{days} ayam"
    if days == 2:
        return "yomen"
    if days == 1:
        return "yom"
    return "sa3a" if hours < 2 else f"{int(hours)} sa3at"


def _assigned(user_id: int):
    from .services import assigned_to  # services imports roast lazily, so import here

    return assigned_to(user_id)


def last_active(db: Session, user_id: int) -> datetime | None:
    times = [
        db.scalar(select(func.max(Activity.created_at)).where(Activity.user_id == user_id)),
        db.scalar(select(func.max(TaskComment.created_at)).where(TaskComment.user_id == user_id)),
        db.scalar(select(func.max(Task.completed_at)).where(_assigned(user_id))),
    ]
    times = [t for t in times if t]
    return max(times) if times else None


def worst_task(db: Session, user_id: int, now: datetime) -> Task | None:
    """The task to roast them about: overdue first, then the one due soonest."""
    tasks = db.scalars(select(Task).where(_assigned(user_id), Task.status != "done", Task.due_at.is_not(None),
                                          Task.due_at <= now + timedelta(days=7))).all()
    if not tasks:
        return None
    return sorted(tasks, key=lambda t: t.due_at)[0]


_last: dict[str, set[str]] = {}  # recently used lines per person, so they don't repeat


def write_roast(name: str, task: str, idle_hours: float, overdue: bool, level: str, by: str | None = None,
                due_in_hours: float | None = None) -> str:
    """Pick a hand-written roast that fits: overdue, due soon, or just quiet. No repeats until the pool runs out."""
    first = name.split()[0]
    if level == "spicy":
        if overdue:
            pool = OVERDUE + SPICY[:8]
        elif due_in_hours is not None and due_in_hours <= 36:
            pool = SOON + SPICY[:8]
        else:
            pool = SPICY
    else:
        pool = MILD
    used = _last.setdefault(first.lower(), set())
    fresh = [line for line in pool if line not in used] or pool
    if len(fresh) == len(pool):
        used.clear()
    line = random.choice(fresh)
    used.add(line)
    short = task if len(task) <= 28 else task[:26].rstrip() + "…"
    return line.format(name=first, task=short, idle=_idle_text(idle_hours))


def _local_hour(now: datetime, tz: str) -> int:
    return now.replace(tzinfo=ZoneInfo("UTC")).astimezone(ZoneInfo(tz)).hour


def auto_roasts(db: Session, now: datetime) -> int:
    sent = 0
    for u in db.scalars(select(User).where(User.roast_ok.is_(True))):
        if not 10 <= _local_hour(now, u.timezone) < 22:
            continue
        task = worst_task(db, u.id, now)
        if not task:
            continue
        overdue = task.due_at < now
        seen = last_active(db, u.id) or task.created_at
        idle = (now - seen).total_seconds() / 3600
        if idle < (IDLE_HOURS_OVERDUE if overdue else IDLE_HOURS):
            continue
        day = now.replace(tzinfo=ZoneInfo("UTC")).astimezone(ZoneInfo(u.timezone)).date().isoformat()
        key = f"roast:auto:{u.id}:{day}"
        if db.scalar(select(ReminderLog.id).where(ReminderLog.key == key)):
            continue
        db.add(ReminderLog(key=key))
        text = write_roast(u.name, task.title, idle, overdue, u.roast_level or "spicy",
                           due_in_hours=(task.due_at - now).total_seconds() / 3600)
        notify(db, u.id, "roast", "🔥", text, f"/projects/{task.project_id}?task={task.id}")
        sent += 1
    return sent


def manual_roast(db: Session, sender: User, target: User, now: datetime | None = None) -> str:
    from .services import ServiceError
    now = now or utcnow()
    if not target.roast_ok:
        raise ServiceError(403, f"{target.name.split()[0]} hasn't turned roasts on. They can do it in Settings.")
    window = now.replace(minute=0, second=0, microsecond=0)
    window = window - timedelta(hours=window.hour % 6)
    key = f"roast:manual:{sender.id}:{target.id}:{window.isoformat()}"
    if db.scalar(select(ReminderLog.id).where(ReminderLog.key == key)):
        raise ServiceError(429, f"You already roasted {target.name.split()[0]} recently. Give them a few hours 😅")
    task = worst_task(db, target.id, now)
    if not task:
        raise ServiceError(400, f"{target.name.split()[0]} has nothing due this week. Nothing to roast them about.")
    seen = last_active(db, target.id) or task.created_at
    idle = max(1.0, (now - seen).total_seconds() / 3600)
    db.add(ReminderLog(key=key))
    text = write_roast(target.name, task.title, idle, task.due_at < now, target.roast_level or "spicy", by=sender.name,
                       due_in_hours=(task.due_at - now).total_seconds() / 3600)
    title = "🔥" if sender.id == target.id else f"🔥 {sender.name.split()[0]}"
    notify(db, target.id, "roast", title, text, f"/projects/{task.project_id}?task={task.id}")
    return text
