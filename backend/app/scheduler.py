"""Time-based notifications. Safe to run as often as you like: every reminder is sent once.

Triggered by POST /api/cron/tick (from cron-job.org / GitHub Actions) or by the
in-process loop when RUN_SCHEDULER=true.
"""

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import SessionLocal
from .models import Notification, Project, ProjectMember, ReminderLog, Task, User, utcnow
from . import classroom, github_sync, roast
from .push import notify
from .services import assigned_to

log = logging.getLogger("khotta.scheduler")


def _once(db: Session, key: str) -> bool:
    if db.scalar(select(ReminderLog.id).where(ReminderLog.key == key)):
        return False
    db.add(ReminderLog(key=key))
    db.flush()
    return True


def _local(dt_utc: datetime, tz: str) -> datetime:
    return dt_utc.replace(tzinfo=timezone.utc).astimezone(ZoneInfo(tz))


def _fmt_time(dt_utc: datetime, tz: str) -> str:
    d = _local(dt_utc, tz)
    h = d.hour % 12 or 12
    return f"{h}:{d.minute:02d} {'AM' if d.hour < 12 else 'PM'}"


def _fmt_when(dt_utc: datetime, tz: str) -> str:
    return f"{_local(dt_utc, tz).strftime('%a')} {_fmt_time(dt_utc, tz)}"


def task_reminders(db: Session, now: datetime) -> int:
    sent = 0
    tasks = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(Task.status != "done", Task.due_at.is_not(None),
               Project.status == "active", Task.due_at <= now + timedelta(hours=24))
    ).all()
    for t in tasks:
        stamp = t.due_at.isoformat()
        url = f"/projects/{t.project_id}?task={t.id}"
        left = t.due_at - now
        for uid in t.pending_ids:  # people who already finished their part aren't reminded
            user = db.get(User, uid)
            if not user:
                continue
            # The lead keeps the old key so nobody gets a repeat after multi-assign shipped.
            sfx = "" if uid == t.assignee_id else f":{uid}"
            if left <= timedelta(0):
                if _once(db, f"overdue:{t.id}:{stamp}{sfx}"):
                    notify(db, uid, "task_overdue", "Overdue", f"“{t.title}” was due {_fmt_when(t.due_at, user.timezone)}", url)
                    sent += 1
            elif left <= timedelta(hours=2):
                _once(db, f"due24:{t.id}:{stamp}{sfx}")  # no need for the 24h one any more
                if _once(db, f"due2:{t.id}:{stamp}{sfx}"):
                    notify(db, uid, "task_due_soon", "Due in under 2 hours", f"“{t.title}” is due at {_fmt_time(t.due_at, user.timezone)}", url)
                    sent += 1
            elif _once(db, f"due24:{t.id}:{stamp}{sfx}"):
                notify(db, uid, "task_due_soon", "Due within 24 hours", f"“{t.title}” is due {_fmt_when(t.due_at, user.timezone)}", url)
                sent += 1
    return sent


def project_deadlines(db: Session, now: datetime) -> int:
    sent = 0
    projects = db.scalars(select(Project).where(Project.status == "active", Project.deadline.is_not(None),
                                                Project.deadline > now, Project.deadline <= now + timedelta(days=3))).all()
    for p in projects:
        days = (p.deadline - now).days
        bucket = "1d" if p.deadline - now <= timedelta(days=1) else "3d"
        open_count = len(db.scalars(select(Task.id).where(Task.project_id == p.id, Task.status != "done")).all())
        for uid in db.scalars(select(ProjectMember.user_id).where(ProjectMember.project_id == p.id)):
            if _once(db, f"proj{bucket}:{p.id}:{uid}:{p.deadline.isoformat()}"):
                when = "tomorrow" if bucket == "1d" else f"in {max(days, 1)} days"
                notify(db, uid, "project_deadline", f"{p.name} is due {when}",
                       f"{open_count} task{'s' if open_count != 1 else ''} still open", f"/projects/{p.id}")
                sent += 1
    return sent


def morning_briefs(db: Session, now: datetime) -> int:
    sent = 0
    for u in db.scalars(select(User)).all():
        local = _local(now, u.timezone)
        # A 3-hour window tolerates late or sleeping cron pings.
        if not (u.brief_hour <= local.hour < u.brief_hour + 3):
            continue
        if not _once(db, f"brief:{u.id}:{local.date().isoformat()}"):
            continue
        end_of_day = (local.replace(hour=23, minute=59, second=59)).astimezone(timezone.utc).replace(tzinfo=None)
        mine = db.scalars(
            select(Task).join(Project, Project.id == Task.project_id)
            .where(assigned_to(u.id), Task.status != "done", Project.status == "active")
        ).all()
        overdue = [t for t in mine if t.due_at and t.due_at < now]
        today = [t for t in mine if t.due_at and now <= t.due_at <= end_of_day]
        doing = [t for t in mine if t.status == "in_progress"]
        if not (overdue or today or doing):
            continue
        parts = []
        if today:
            parts.append(f"{len(today)} due today")
        if overdue:
            parts.append(f"{len(overdue)} overdue")
        if doing:
            parts.append(f"{len(doing)} in progress")
        first = (overdue + today + doing)[0]
        notify(db, u.id, "brief", f"Good morning, {u.name.split()[0]} ☀️",
               f"{', '.join(parts)}. Start with “{first.title}”.", "/")
        sent += 1
    return sent


REMIND_CHOICES = (0, 1, 2, 3, 4, 6)
REMINDER_KINDS = ("brief", "nudge", "task_due_soon", "task_overdue")


def is_quiet(hour: int, start: int, end: int) -> bool:
    """Quiet hours can wrap midnight (23 to 9). Equal start and end means no quiet hours."""
    if start == end:
        return False
    return start <= hour < end if start < end else (hour >= start or hour < end)


def build_nudge(db: Session, u: User, now: datetime) -> tuple[str, str] | None:
    """What a reminder would say right now, or None if there's nothing worth a ping."""
    mine = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(assigned_to(u.id), Task.status != "done", Project.status == "active")
    ).all()
    mine = [t for t in mine if u.id in t.pending_ids]
    soon = now + timedelta(hours=48)
    overdue = sorted([t for t in mine if t.due_at and t.due_at < now], key=lambda t: t.due_at)
    due = sorted([t for t in mine if t.due_at and now <= t.due_at <= soon], key=lambda t: t.due_at)
    doing = [t for t in mine if t.status == "in_progress" and t not in overdue and t not in due]
    if not (overdue or due or doing):
        return None
    local_now = _local(now, u.timezone)

    def when(t: Task) -> str:
        if t in overdue:
            return "overdue"
        if not t.due_at:
            return "in progress"
        d = _local(t.due_at, u.timezone)
        day = "today" if d.date() == local_now.date() else "tomorrow" if d.date() == (local_now + timedelta(days=1)).date() else d.strftime("%a")
        return f"{day} {_fmt_time(t.due_at, u.timezone)}"

    items = overdue + due + doing
    if overdue:
        title = f"{len(overdue)} task{' is' if len(overdue) == 1 else 's are'} overdue"
    elif any(_local(t.due_at, u.timezone).date() == local_now.date() for t in due):
        n = sum(1 for t in due if _local(t.due_at, u.timezone).date() == local_now.date())
        title = f"{n} task{'' if n == 1 else 's'} due today"
    elif due:
        title = f"{len(due)} task{'' if len(due) == 1 else 's'} due soon"
    else:
        title = f"Keep going on {len(doing)} task{'' if len(doing) == 1 else 's'}"
    body = " · ".join(f"{t.title} ({when(t)})" for t in items[:3])
    if len(items) > 3:
        body += f" · +{len(items) - 3} more"
    return title, body


def nudges(db: Session, now: datetime) -> int:
    """Regular reminders, as often as each person chose, never in their quiet hours."""
    sent = 0
    for u in db.scalars(select(User).where(User.remind_every > 0)).all():
        every = u.remind_every if u.remind_every in REMIND_CHOICES else 4
        local = _local(now, u.timezone)
        if is_quiet(local.hour, u.quiet_start, u.quiet_end):
            continue
        # Count slots from the end of quiet hours, so with 9 AM and every 4 h you get 9, 1, 5 and 9 PM.
        start = u.quiet_end if u.quiet_start != u.quiet_end else 0
        minutes = (local.hour * 60 + local.minute - start * 60) % 1440
        day = (local - timedelta(minutes=minutes)).date().isoformat()
        key = f"nudge:{u.id}:{day}:{every}:{minutes // (every * 60)}"
        if db.scalar(select(ReminderLog.id).where(ReminderLog.key == key)):
            continue
        # Don't pile on: skip if they just got a reminder or are in the app working right now.
        recent = db.scalar(select(Notification.id).where(
            Notification.user_id == u.id, Notification.kind.in_(REMINDER_KINDS),
            Notification.created_at >= now - timedelta(minutes=45)).limit(1))
        active = roast.last_active(db, u.id)
        if recent or (active and active >= now - timedelta(minutes=30)):
            continue
        msg = build_nudge(db, u, now)
        if not msg or not _once(db, key):
            continue
        notify(db, u.id, "nudge", msg[0], msg[1], "/")
        sent += 1
    return sent


def run_tick(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    result = {
        "task_reminders": task_reminders(db, now),
        "project_deadlines": project_deadlines(db, now),
        "briefs": morning_briefs(db, now),
        "nudges": nudges(db, now),
        "roasts": roast.auto_roasts(db, now) if get_settings().roasts_enabled else 0,
        "classroom": classroom.auto_sync(db, now),
        "github": github_sync.auto_sync(db, now),
    }
    db.commit()
    return result


async def loop(every_seconds: int = 300):
    while True:
        try:
            with SessionLocal() as db:
                r = run_tick(db)
                if any(r.values()):
                    log.info("tick: %s", r)
        except Exception:
            log.exception("scheduler tick failed")
        await asyncio.sleep(every_seconds)
