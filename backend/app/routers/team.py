from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import current_user
from ..db import get_db
from ..models import Project, Task, User, Workspace, WorkspaceMember, utcnow
from ..services import task_out, user_out, workspace_id_for, workspace_users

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
        mine = [t for t in open_tasks if t.assignee_id == u.id]
        people.append({
            **user_out(u),
            "team_role": roles.get(u.id, "member"),
            "open": len(mine),
            "in_progress": sum(1 for t in mine if t.status == "in_progress"),
            "overdue": sum(1 for t in mine if t.due_at and t.due_at < now),
            "due_this_week": sum(1 for t in mine if t.due_at and now <= t.due_at <= week),
            "hours": round(sum(t.estimate_hours or 0 for t in mine), 1),
        })
    unassigned = sum(1 for t in open_tasks if t.assignee_id is None)
    return {"team": {"id": ws.id, "name": ws.name, "invite_code": ws.invite_code},
            "people": people, "unassigned": unassigned}


@router.get("/my-tasks")
def my_tasks(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Open tasks assigned to me in active projects, soonest first."""
    rows = db.scalars(
        select(Task).join(Project, Project.id == Task.project_id)
        .where(Task.assignee_id == user.id, Task.status != "done", Project.status == "active")
    ).all()
    rank = {"urgent": 0, "high": 1, "medium": 2, "low": 3}
    far = utcnow() + timedelta(days=3650)
    rows = sorted(rows, key=lambda t: (t.due_at or far, rank.get(t.priority, 2)))
    return [task_out(db, t) for t in rows]
