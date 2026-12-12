"""Nudge a teammate about a task they haven't finished their part of.

Anyone in the project can nudge. A person gets at most one nudge per task a day, whoever sends
it, so a nudge stays a friendly poke and never becomes spam. The nudged person gets a push and an
inbox entry that says who, which task, when it's due, and whether their part is the last one.
"""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import services as S
from .models import Nudge, Task, User, utcnow
from .push import notify
from .scheduler import _fmt_time, _fmt_when

COOLDOWN = timedelta(hours=24)


def recent(db: Session, task_id: int) -> list[Nudge]:
    return db.scalars(select(Nudge).where(Nudge.task_id == task_id, Nudge.created_at > utcnow() - COOLDOWN)
                      .order_by(Nudge.created_at.desc())).all()


def _due_phrase(t: Task, tz: str) -> str:
    if not t.due_at:
        return "has no due date yet"
    left = t.due_at - utcnow()
    if left < timedelta(0):
        return "is overdue"
    hours = left.total_seconds() / 3600
    if hours < 1:
        return "closes in less than an hour"
    if hours < 12:
        n = round(hours)
        return f"closes in {n} {'hour' if n == 1 else 'hours'}"
    return f"is due {_fmt_when(t.due_at, tz)}" if hours >= 24 else f"is due at {_fmt_time(t.due_at, tz)}"


def message(t: Task, sender: User, target: User) -> tuple[str, str]:
    first = sender.name.split()[0]
    last = t.pending_ids == [target.id] and len(t.assignee_ids) > 1
    body = f"{t.title} {_due_phrase(t, target.timezone)}"
    body += " and your part is the last one." if last else "."
    return f"{first} nudged you", body


def nudge(db: Session, sender: User, task_id: int, to_id: int) -> dict:
    t = S.get_task(db, task_id, sender)  # sender must be in the project
    if to_id == sender.id:
        raise S.ServiceError(400, "You can't nudge yourself")
    if to_id not in t.assignee_ids:
        raise S.ServiceError(400, "They aren't on this task")
    if t.done_for(to_id):
        raise S.ServiceError(400, "They already finished their part")
    if any(n.to_id == to_id for n in recent(db, t.id)):
        raise S.ServiceError(429, "They were nudged about this today already")
    target = db.get(User, to_id)
    if target is None:
        raise S.ServiceError(404, "Person not found")
    db.add(Nudge(task_id=t.id, from_id=sender.id, to_id=to_id))
    title, body = message(t, sender, target)
    notify(db, to_id, "nudge", title, body, f"/projects/{t.project_id}?task={t.id}")
    db.commit()
    return {"ok": True, "nudged": nudged_ids(db, t.id)}


def nudged_ids(db: Session, task_id: int) -> list[int]:
    """Who can't be nudged about this task again until tomorrow."""
    return sorted({n.to_id for n in recent(db, task_id)})
