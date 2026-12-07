from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import roast
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..models import Activity, Project, ProjectMember, Task, User, Workspace, WorkspaceMember, utcnow
from ..services import (ServiceError, assigned_to, iso, share_hours, task_out, user_out, user_projects,
                        workspace_id_for, workspace_users)

router = APIRouter(prefix="/api/team", tags=["team"])


@router.get("")
def team(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Everyone in the team with their load across every active project."""
    wid = workspace_id_for(db, user)
    ws = db.get(Workspace, wid)
    now = utcnow()
    week = now + timedelta(days=7)
    open_tasks = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(Project.workspace_id == wid, Project.status == "active", Task.status != "done")
    ).all()
    roles = dict(db.execute(select(WorkspaceMember.user_id, WorkspaceMember.role)
                            .where(WorkspaceMember.workspace_id == wid)).all())
    people = []
    for u in workspace_users(db, wid):
        mine = [t for t in open_tasks if u.id in t.pending_ids]
        people.append({
            **user_out(u),
            "team_role": roles.get(u.id, "member"),
            "open": len(mine),
            "in_progress": sum(1 for t in mine if t.status == "in_progress"),
            "overdue": sum(1 for t in mine if t.due_at and t.due_at < now),
            "due_this_week": sum(1 for t in mine if t.due_at and now <= t.due_at <= week),
            "hours": round(sum(share_hours(t, 0) for t in mine), 1),
            "roast_ok": bool(u.roast_ok) and get_settings().roasts_enabled,
            "last_active": iso(roast.last_active(db, u.id)),
        })
    unassigned = sum(1 for t in open_tasks if not t.assignee_ids)
    return {"team": {"id": ws.id, "name": ws.name, "invite_code": ws.invite_code},
            "people": people, "unassigned": unassigned}


def _local_day_bounds(tz: str, day_offset: int = 0) -> tuple[datetime, datetime]:
    """[start, end) of a local calendar day, as naive UTC."""
    z = ZoneInfo(tz)
    local = datetime.now(z).replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=day_offset)
    start = local.astimezone(timezone.utc).replace(tzinfo=None)
    end = (local + timedelta(days=1)).astimezone(timezone.utc).replace(tzinfo=None)
    return start, end


RANK = {"urgent": 0, "high": 1, "medium": 2, "low": 3}


def _my_views(db: Session, user: User, all_tasks: list[Task] | None = None) -> dict[str, list[Task]]:
    """The task lists behind the Projects tiles. Counts and pages both come from here, so they match.

    "Open for me" means I still have work on it: on a shared task, my own part isn't done."""
    now = utcnow()
    if all_tasks is None:
        all_tasks = db.scalars(
            select(Task).join(Project, Project.id == Task.project_id)
            .where(Project.workspace_id == workspace_id_for(db, user), Project.status == "active")
        ).all()
    day_start, day_end = _local_day_bounds(user.timezone)
    far = now + timedelta(days=3650)
    order = lambda ts: sorted(ts, key=lambda t: (t.due_at or far, RANK.get(t.priority, 2)))  # noqa: E731
    open_mine = order([t for t in all_tasks if user.id in t.pending_ids])
    admin_projects = set(db.scalars(select(ProjectMember.project_id).where(
        ProjectMember.user_id == user.id, ProjectMember.role == "admin")).all())
    done_today = [t for t in all_tasks if user.id in t.assignee_ids
                  and (d := t.done_at_for(user.id)) and day_start <= d < day_end]
    return {
        "mine": open_mine,
        "today": [t for t in open_mine if t.due_at and day_start <= t.due_at < day_end],
        "overdue": [t for t in open_mine if t.due_at and t.due_at < now],
        "review": order([t for t in all_tasks if t.status == "review" and t.project_id in admin_projects]),
        "done_today": sorted(done_today, key=lambda t: t.done_at_for(user.id)),
    }


@router.get("/tasks/{view}")
def task_view(view: str, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """One of the Projects tiles as a page: today, overdue, mine or review."""
    if view not in ("today", "overdue", "mine", "review"):
        raise HTTPException(404, "Unknown list")
    views = _my_views(db, user)
    projects = {p.id: p for p in user_projects(db, user)}

    def out(t: Task) -> dict:
        p = projects.get(t.project_id)
        return {**task_out(db, t), "project_name": p.name if p else "", "project_color": p.color if p else "#8E8E93",
                "my_done_at": iso(t.done_at_for(user.id))}

    return {
        "tasks": [out(t) for t in views[view]],
        "done_today": [out(t) for t in views["done_today"]] if view == "today" else [],
    }


@router.get("/summary")
def summary(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Numbers for the Today rings, Projects tiles and Team stats."""
    wid = workspace_id_for(db, user)
    now = utcnow()
    tz = user.timezone
    all_tasks = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(Project.workspace_id == wid, Project.status == "active")
    ).all()
    mine = [t for t in all_tasks if user.id in t.assignee_ids]
    views = _my_views(db, user, all_tasks)

    day_start, day_end = _local_day_bounds(tz)
    done_today = views["done_today"]
    open_due_today = [t for t in views["mine"] if t.due_at and t.due_at < day_end]
    week_ago = now - timedelta(days=7)
    two_weeks_ago = now - timedelta(days=14)
    finished_week = [t for t in all_tasks if t.completed_at and t.completed_at >= week_ago]
    finished_prev = [t for t in all_tasks if t.completed_at and two_weeks_ago <= t.completed_at < week_ago]
    timed = [t for t in finished_week if t.due_at]
    on_time = [t for t in timed if t.completed_at <= t.due_at]
    open_all = [t for t in all_tasks if t.status != "done"]
    due_week = [t for t in all_tasks if t.due_at and week_ago <= t.due_at <= now + timedelta(days=7)]

    # On-time streak: days back from today with no task of mine that ended up late.
    streak = 0
    joined = user.created_at
    for back in range(0, 60):
        s, e = _local_day_bounds(tz, -back)
        if e <= joined:
            break
        due_that_day = [t for t in mine if t.due_at and s <= t.due_at < e and t.due_at <= now]
        if any((t.done_at_for(user.id) or now) > t.due_at for t in due_that_day):
            break
        streak += 1

    # Planned hours per day for the next 7 days, per person (no estimate counts as 1 h).
    days = []
    for offset in range(7):
        s, e = _local_day_bounds(tz, offset)
        per = {}
        for t in open_all:
            if t.due_at and s <= t.due_at < e:
                for uid in t.pending_ids:
                    per[uid] = per.get(uid, 0) + share_hours(t, 1)
        local = s.replace(tzinfo=timezone.utc).astimezone(ZoneInfo(tz))
        days.append({"date": local.date().isoformat(), "hours": {str(k): round(v, 1) for k, v in per.items()}})

    return {
        "my": {
            "done_today": len(done_today),
            "planned_today": len(done_today) + len(open_due_today),
            "open": len(views["mine"]),
            "due_today": len(views["today"]),
            "overdue": len(views["overdue"]),
            "streak": streak,
        },
        "team": {
            "finished_week": len(finished_week),
            "finished_prev_week": len(finished_prev),
            "due_week_done": sum(1 for t in due_week if t.status == "done"),
            "due_week_total": len(due_week),
            "on_time_pct": round(100 * len(on_time) / len(timed)) if timed else None,
            "late_week": len(timed) - len(on_time),
            "open": len(open_all),
            "unassigned": sum(1 for t in open_all if not t.assignee_ids),
            "review_waiting": len(views["review"]),
        },
        "hours_by_day": days,
    }


@router.get("/activity")
def activity(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Latest changes across every project I'm in."""
    project_ids = [p.id for p in user_projects(db, user)]
    if not project_ids:
        return []
    rows = db.scalars(select(Activity).where(Activity.project_id.in_(project_ids))
                      .order_by(Activity.created_at.desc()).limit(25)).all()
    names = {u.id: u.name for u in workspace_users(db, workspace_id_for(db, user))}
    projects = {p.id: p.name for p in db.scalars(select(Project).where(Project.id.in_(project_ids)))}
    out = []
    for a in rows:
        task = db.get(Task, a.task_id) if a.task_id else None
        out.append({
            "id": a.id, "action": a.action, "detail": a.detail, "created_at": iso(a.created_at),
            "user_id": a.user_id, "user_name": names.get(a.user_id, "Someone"),
            "project_id": a.project_id, "project_name": projects.get(a.project_id, ""),
            "task_id": a.task_id, "task_title": task.title if task else None,
        })
    return out


@router.get("/my-tasks")
def my_tasks(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Open tasks assigned to me in active projects, soonest first."""
    rows = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(assigned_to(user.id), Task.status != "done", Project.status == "active")
    ).all()
    rank = {"urgent": 0, "high": 1, "medium": 2, "low": 3}
    far = utcnow() + timedelta(days=3650)
    rows = sorted(rows, key=lambda t: (t.due_at or far, rank.get(t.priority, 2)))
    return [task_out(db, t) for t in rows if user.id in t.pending_ids]  # your finished parts drop off


@router.post("/{user_id}/roast")
def roast_someone(user_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Send a teammate a roast about the task they're ignoring. Only works if they opted in."""
    if not get_settings().roasts_enabled:
        raise HTTPException(403, "Roasts are coming soon")
    wid = workspace_id_for(db, user)
    target = db.get(User, user_id)
    if not target or target.id not in {u.id for u in workspace_users(db, wid)}:
        raise HTTPException(404, "That person isn't in your team")
    try:
        text = roast.manual_roast(db, user, target)
    except ServiceError as e:
        raise HTTPException(e.status, e.message)
    db.commit()
    return {"sent": True, "text": text}
