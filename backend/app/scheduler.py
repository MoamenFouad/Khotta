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

from .db import SessionLocal
from .models import Project, ProjectMember, ReminderLog, Task, User, utcnow
from .push import notify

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
    ampm = "ص" if d.hour < 12 else "م"
    return f"{h}:{d.minute:02d} {ampm}"


def task_reminders(db: Session, now: datetime) -> int:
    sent = 0
    tasks = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(Task.status != "done", Task.due_at.is_not(None), Task.assignee_id.is_not(None),
               Project.status == "active", Task.due_at <= now + timedelta(hours=24))
    ).all()
    for t in tasks:
        user = db.get(User, t.assignee_id)
        if not user:
            continue
        stamp = t.due_at.isoformat()
        url = f"/projects/{t.project_id}?task={t.id}"
        left = t.due_at - now
        if left <= timedelta(0):
            if _once(db, f"overdue:{t.id}:{stamp}"):
                notify(db, user.id, "task_overdue", "تاسك عدّت معادها", f"«{t.title}» كان معادها {_fmt_time(t.due_at, user.timezone)}", url)
                sent += 1
        elif left <= timedelta(hours=2):
            _once(db, f"due24:{t.id}:{stamp}")  # no need for the 24h one any more
            if _once(db, f"due2:{t.id}:{stamp}"):
                notify(db, user.id, "task_due_soon", "فاضل أقل من ساعتين", f"«{t.title}» معادها {_fmt_time(t.due_at, user.timezone)}", url)
                sent += 1
        elif _once(db, f"due24:{t.id}:{stamp}"):
            notify(db, user.id, "task_due_soon", "معادها بكرة أو النهارده", f"«{t.title}» معادها {_fmt_time(t.due_at, user.timezone)}", url)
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
                when = "بكرة" if bucket == "1d" else f"بعد {max(days, 1)} أيام"
                notify(db, uid, "project_deadline", f"ديدلاين «{p.name}» {when}",
                       f"فاضل {open_count} تاسك مخلصوش", f"/projects/{p.id}")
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
            .where(Task.assignee_id == u.id, Task.status != "done", Project.status == "active")
        ).all()
        overdue = [t for t in mine if t.due_at and t.due_at < now]
        today = [t for t in mine if t.due_at and now <= t.due_at <= end_of_day]
        doing = [t for t in mine if t.status == "in_progress"]
        if not (overdue or today or doing):
            continue
        parts = []
        if today:
            parts.append(f"{len(today)} النهارده")
        if overdue:
            parts.append(f"{len(overdue)} متأخرة")
        if doing:
            parts.append(f"{len(doing)} شغال فيها")
        first = (overdue + today + doing)[0]
        notify(db, u.id, "brief", f"صباح الخير يا {u.name.split()[0]} ☀️",
               f"{'، '.join(parts)}. ابدأ بـ«{first.title}»", "/")
        sent += 1
    return sent


def run_tick(db: Session, now: datetime | None = None) -> dict:
    now = now or utcnow()
    result = {
        "task_reminders": task_reminders(db, now),
        "project_deadlines": project_deadlines(db, now),
        "briefs": morning_briefs(db, now),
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
