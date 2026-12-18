"""Business logic shared by the REST API and the AI assistant.

Every write goes through here, so permissions, activity log and notifications
behave the same whether you tap a button or say it out loud.
"""

import json
import re
from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .models import (
    PRIORITIES,
    TASK_STATUSES,
    Activity,
    ChecklistItem,
    Project,
    ProjectMember,
    Task,
    TaskAssignee,
    TaskComment,
    TaskDependency,
    User,
    WorkspaceMember,
    utcnow,
)
from .push import notify
from . import photos

STATUS_LABEL = {
    "backlog": "Backlog",
    "todo": "To do",
    "in_progress": "In progress",
    "review": "Review",
    "done": "Done",
}


class ServiceError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------- helpers ----------

def iso(dt: datetime | None) -> str | None:
    return dt.isoformat(timespec="seconds") + "Z" if dt else None


def parse_dt(value) -> datetime | None:
    """Accept ISO strings (with or without offset). Store as naive UTC."""
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        s = str(value).strip().replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(s)
        except ValueError as e:
            raise ServiceError(400, f"Invalid date: {value}") from e
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def workspace_id_for(db: Session, user: User) -> int:
    wid = db.scalar(select(WorkspaceMember.workspace_id).where(WorkspaceMember.user_id == user.id))
    if wid is None:
        raise ServiceError(403, "You are not in a team yet")
    return wid


def workspace_users(db: Session, workspace_id: int) -> list[User]:
    return list(
        db.scalars(
            select(User).join(WorkspaceMember, WorkspaceMember.user_id == User.id)
            .where(WorkspaceMember.workspace_id == workspace_id)
            .order_by(User.name)
        )
    )


def project_role(db: Session, project_id: int, user: User) -> str | None:
    return db.scalar(
        select(ProjectMember.role).where(ProjectMember.project_id == project_id, ProjectMember.user_id == user.id)
    )


def get_project(db: Session, project_id: int, user: User, admin: bool = False) -> Project:
    project = db.get(Project, project_id)
    if not project:
        raise ServiceError(404, "Project not found")
    role = project_role(db, project_id, user)
    if role is None:
        raise ServiceError(403, "You are not a member of this project")
    if admin and role != "admin":
        raise ServiceError(403, "Only the project admin can do this")
    return project


def get_task(db: Session, task_id: int, user: User) -> Task:
    task = db.get(Task, task_id)
    if not task:
        raise ServiceError(404, "Task not found")
    get_project(db, task.project_id, user)
    return task


def user_projects(db: Session, user: User, include_archived: bool = False) -> list[Project]:
    q = (
        select(Project).join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(ProjectMember.user_id == user.id)
    )
    if not include_archived:
        q = q.where(Project.status == "active")
    return list(db.scalars(q.order_by(Project.deadline.is_(None), Project.deadline, Project.id)))


def project_member_ids(db: Session, project_id: int) -> list[int]:
    return list(db.scalars(select(ProjectMember.user_id).where(ProjectMember.project_id == project_id)))


def log_activity(db: Session, project_id: int, user: User | None, action: str, detail: str = "", task_id: int | None = None):
    db.add(Activity(project_id=project_id, user_id=user.id if user else None, task_id=task_id, action=action, detail=detail))


def dependencies_of(db: Session, task_id: int) -> list[int]:
    return list(db.scalars(select(TaskDependency.depends_on_id).where(TaskDependency.task_id == task_id)))


def is_blocked(db: Session, task: Task) -> bool:
    deps = dependencies_of(db, task.id)
    if not deps:
        return False
    open_count = db.scalar(
        select(Task.id).where(Task.id.in_(deps), Task.status != "done").limit(1)
    )
    return open_count is not None


# ---------- serializers ----------

def task_out(db: Session, t: Task) -> dict:
    deps = dependencies_of(db, t.id)
    checks = db.scalars(select(ChecklistItem.done).where(ChecklistItem.task_id == t.id)).all()
    return {
        "id": t.id,
        "project_id": t.project_id,
        "title": t.title,
        "description": t.description,
        "status": t.status,
        "priority": t.priority,
        "assignee_id": t.assignee_id,
        "assignee_ids": t.assignee_ids,
        "done_ids": t.done_ids,
        "parts": [{"user_id": a.user_id, "done_at": iso(a.done_at)} for a in t.assignee_links] if t.shared else [],
        "due_at": iso(t.due_at),
        "estimate_hours": t.estimate_hours,
        "start_at": iso(t.start_at),
        "position": t.position,
        "created_by": t.created_by,
        "depends_on": deps,
        "blocked": is_blocked(db, t) if deps else False,
        "created_at": iso(t.created_at),
        "completed_at": iso(t.completed_at),
        "checklist_total": len(checks),
        "checklist_done": sum(1 for c in checks if c),
        "comment_count": db.scalar(select(func.count()).select_from(TaskComment).where(TaskComment.task_id == t.id)) or 0,
        "source": t.source,
        "external_url": t.external_url,
        "external": _external(t),
    }


def _external(t: Task) -> dict | None:
    """Details from where an imported task came from (GitHub or Classroom), for its row and card."""
    if not t.source or not t.external_meta:
        return None
    try:
        meta = json.loads(t.external_meta)
    except ValueError:
        return None
    if not isinstance(meta, dict):
        return None
    meta.pop("api", None)  # GitHub API links and notification ids stay on the server
    meta.pop("thread", None)
    return meta


def project_out(db: Session, p: Project, user: User) -> dict:
    rows = db.execute(select(Task.status, Task.due_at).where(Task.project_id == p.id)).all()
    tasks = [r[0] for r in rows]
    now = utcnow()
    return {
        "id": p.id,
        "name": p.name,
        "description": p.description,
        "brief": p.brief,
        "color": p.color,
        "deadline": iso(p.deadline),
        "status": p.status,
        "my_role": project_role(db, p.id, user),
        "members": [{"user_id": m.user_id, "role": m.role} for m in p.members],
        "task_count": len(tasks),
        "done_count": sum(1 for s in tasks if s == "done"),
        "late_count": sum(1 for s, due in rows if s != "done" and due is not None and due < now),
        "photo_url": photos.url("project", p.id, p.photo_version),
        "thumb_url": photos.url("project_thumb", p.id, p.photo_version),
    }


def user_out(u: User) -> dict:
    return {"id": u.id, "name": u.name, "email": u.email,
            "photo_url": photos.url("user", u.id, u.photo_version)}


# ---------- projects ----------

def create_project(db: Session, user: User, name: str, description: str = "", deadline=None,
                   color: str | None = None, member_ids: list[int] | None = None) -> Project:
    name = (name or "").strip()
    if not name:
        raise ServiceError(400, "Project needs a name")
    wid = workspace_id_for(db, user)
    p = Project(workspace_id=wid, name=name, description=description or "", deadline=parse_dt(deadline),
                color=color or "#2D5BFF", created_by=user.id)
    db.add(p)
    db.flush()
    db.add(ProjectMember(project_id=p.id, user_id=user.id, role="admin"))
    team_ids = {u.id for u in workspace_users(db, wid)}
    for uid in set(member_ids or []):
        if uid != user.id and uid in team_ids:
            db.add(ProjectMember(project_id=p.id, user_id=uid, role="member"))
            notify(db, uid, "project_added", "Added to a new project", f"{user.name} added you to {p.name}", f"/projects/{p.id}")
    log_activity(db, p.id, user, "project_created", p.name)
    db.flush()
    db.refresh(p)
    return p


def update_project(db: Session, user: User, project_id: int, **fields) -> Project:
    p = get_project(db, project_id, user, admin=True)
    if "name" in fields and fields["name"] is not None:
        if not fields["name"].strip():
            raise ServiceError(400, "Project needs a name")
        p.name = fields["name"].strip()
    if "description" in fields and fields["description"] is not None:
        p.description = fields["description"]
    if "color" in fields and fields["color"]:
        p.color = fields["color"]
    if "deadline" in fields:
        p.deadline = parse_dt(fields["deadline"])
    if "status" in fields and fields["status"] in ("active", "archived"):
        p.status = fields["status"]
    log_activity(db, p.id, user, "project_updated")
    return p


def set_member(db: Session, user: User, project_id: int, member_id: int, role: str = "member") -> None:
    p = get_project(db, project_id, user, admin=True)
    if role not in ("admin", "member"):
        raise ServiceError(400, "Role must be admin or member")
    team_ids = {u.id for u in workspace_users(db, p.workspace_id)}
    if member_id not in team_ids:
        raise ServiceError(400, "That person is not in your team")
    m = db.get(ProjectMember, (project_id, member_id))
    if m:
        if m.role == "admin" and role == "member":
            admins = db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.role == "admin")).all()
            if len(admins) <= 1:
                raise ServiceError(400, "A project needs at least one admin")
        m.role = role
    else:
        db.add(ProjectMember(project_id=project_id, user_id=member_id, role=role))
        if member_id != user.id:
            notify(db, member_id, "project_added", "Added to a project", f"{user.name} added you to {p.name}", f"/projects/{p.id}")
    log_activity(db, project_id, user, "member_set", f"{member_id}:{role}")


def remove_member(db: Session, user: User, project_id: int, member_id: int) -> None:
    get_project(db, project_id, user, admin=True)
    m = db.get(ProjectMember, (project_id, member_id))
    if not m:
        return
    if m.role == "admin":
        admins = db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id, ProjectMember.role == "admin")).all()
        if len(admins) <= 1:
            raise ServiceError(400, "A project needs at least one admin")
    db.delete(m)
    for t in db.scalars(select(Task).where(Task.project_id == project_id, assigned_to(member_id))):
        _set_assignees(db, t, [u for u in t.assignee_ids if u != member_id])
    log_activity(db, project_id, user, "member_removed", str(member_id))


# ---------- tasks ----------

def assigned_to(user_id: int):
    """SQL condition: the task has this person on it (alone or with others)."""
    return or_(Task.assignee_id == user_id,
               Task.id.in_(select(TaskAssignee.task_id).where(TaskAssignee.user_id == user_id)))


def share_hours(t: Task, default: float = 2) -> float:
    """A shared task's estimate is split between the people on it."""
    return (t.estimate_hours or default) / max(1, len(t.assignee_ids))


def resolve_assignees(db: Session, project_id: int, assignee_id=None, assignee_ids=None, assign_all=False) -> list[int] | None:
    """Turn what the caller sent into a checked list of people, or None if it didn't say.

    assign_all (or "all" in assignee_ids) means every member of the project."""
    members = project_member_ids(db, project_id)
    if assign_all or (isinstance(assignee_ids, (list, tuple)) and "all" in assignee_ids) or assignee_ids == "all":
        return sorted(members, key=lambda u: (u != assignee_id, u))
    if assignee_ids == [] and assignee_id is not None:
        assignee_ids = None  # an empty list next to a single id means that one person
    if assignee_ids is not None:
        ids = []
        for x in assignee_ids:
            try:
                x = int(x)
            except (TypeError, ValueError):
                raise ServiceError(400, "Assignees must be user ids") from None
            if x not in ids:
                ids.append(x)
    elif assignee_id is not None:
        ids = [int(assignee_id)]
    else:
        return None
    for x in ids:
        if x not in members:
            raise ServiceError(400, "Everyone assigned must be a member of the project")
    return ids


def _set_assignees(db: Session, t: Task, ids: list[int]) -> list[int]:
    """Replace who's on the task. Returns the people newly added."""
    before = set(t.assignee_ids)
    keep = {a.user_id: a for a in t.assignee_links}
    for uid, link in keep.items():
        if uid not in ids:
            t.assignee_links.remove(link)
    db.flush()  # delete removed rows before re-adding anyone, so primary keys never clash
    for i, uid in enumerate(ids):
        if uid in keep:
            keep[uid].position = i
        else:
            t.assignee_links.append(TaskAssignee(user_id=uid, position=i))
    t.assignee_links.sort(key=lambda a: a.position)
    t.assignee_id = ids[0] if ids else None
    _settle_shared(t)
    db.flush()
    return [u for u in ids if u not in before]


def _settle_shared(t: Task) -> None:
    """Keep a shared task's status in line with its parts after people are added or removed."""
    if len(t.assignee_links) < 2:
        return
    parts_done = [a for a in t.assignee_links if a.done_at]
    if t.status != "done" and parts_done and len(parts_done) == len(t.assignee_links):
        t.status, t.completed_at = "done", utcnow()   # the last unfinished person was taken off
    elif t.status == "done" and parts_done and len(parts_done) < len(t.assignee_links):
        t.status, t.completed_at = "in_progress", None  # someone new joined a finished task


def _set_shared_status(db: Session, user: User, t: Task, st: str, for_everyone: bool) -> None:
    """Status changes on a task with several people: done means done for you, not for everyone."""
    mine = next((a for a in t.assignee_links if a.user_id == user.id), None)
    admin = project_role(db, t.project_id, user) == "admin"
    now = utcnow()
    if st == "done":
        if for_everyone or not mine:
            if not admin:
                raise ServiceError(403, "This task is shared: each person marks their own part done, "
                                        "and a project admin can close it for everyone")
            if t.status != "done":
                for a in t.assignee_links:
                    a.done_at = a.done_at or now
                log_activity(db, t.project_id, user, "task_closed_for_all", t.title, t.id)
        elif not mine.done_at:
            mine.done_at = now
            log_activity(db, t.project_id, user, "part_done", t.title, t.id)
            left = [a.user_id for a in t.assignee_links if not a.done_at]
            for uid in left:
                notify(db, uid, "part_done", f"{user.name.split()[0]} finished their part",
                       f"{user.name} finished their part of “{t.title}”. "
                       + ("You're the last one left." if len(left) == 1 else f"{len(left)} people left, including you."),
                       f"/projects/{t.project_id}?task={t.id}")
        if all(a.done_at for a in t.assignee_links):
            t.status, t.completed_at = "done", now
        elif t.status in ("backlog", "todo"):
            t.status = "in_progress"
        return
    # Moving out of done
    if mine and mine.done_at:
        mine.done_at = None  # only your part reopens
        log_activity(db, t.project_id, user, "part_reopened", t.title, t.id)
        if t.status == "done":
            t.status, t.completed_at = ("in_progress" if any(a.done_at for a in t.assignee_links) else st), None
        elif st not in ("backlog", "todo"):
            t.status = st
    elif t.status == "done":
        for a in t.assignee_links:  # reopening a finished task reopens it for everyone
            a.done_at = None
        t.status, t.completed_at = st, None
    else:
        t.status = st


def _notify_assigned(db: Session, actor: User, task: Task, new_ids: list[int]):
    if not new_ids:
        return
    project = db.get(Project, task.project_id)
    names = {u.id: u.name.split()[0] for u in db.scalars(select(User).where(User.id.in_(task.assignee_ids)))}
    for uid in new_ids:
        if uid == actor.id:
            continue
        others = [names[o] for o in task.assignee_ids if o != uid and o in names]
        with_ = ""
        if others:
            with_ = " with " + (", ".join(others[:-1]) + " and " + others[-1] if len(others) > 1 else others[0])
        notify(db, uid, "task_assigned", "New task for you",
               f"{actor.name} assigned you “{task.title}”{with_} in {project.name}", f"/projects/{task.project_id}?task={task.id}")


def create_task(db: Session, user: User, project_id: int, title: str, description: str = "",
                assignee_id: int | None = None, due_at=None, priority: str = "medium",
                status: str = "todo", estimate_hours: float | None = None,
                depends_on: list[int] | None = None, start_at=None,
                assignee_ids: list[int] | None = None, assign_all: bool = False) -> Task:
    get_project(db, project_id, user)
    title = (title or "").strip()
    if not title:
        raise ServiceError(400, "Task needs a title")
    if status not in TASK_STATUSES:
        raise ServiceError(400, f"Status must be one of {TASK_STATUSES}")
    if priority not in PRIORITIES:
        raise ServiceError(400, f"Priority must be one of {PRIORITIES}")
    ids = resolve_assignees(db, project_id, assignee_id, assignee_ids, assign_all) or []
    last = db.scalar(select(Task.position).where(Task.project_id == project_id, Task.status == status)
                     .order_by(Task.position.desc()).limit(1)) or 0
    t = Task(project_id=project_id, title=title, description=description or "",
             due_at=parse_dt(due_at), start_at=parse_dt(start_at), priority=priority, status=status, estimate_hours=estimate_hours,
             position=last + 1, created_by=user.id, completed_at=utcnow() if status == "done" else None)
    db.add(t)
    db.flush()
    new_ids = _set_assignees(db, t, ids)
    for dep in depends_on or []:
        add_dependency(db, user, t.id, int(dep))
    log_activity(db, project_id, user, "task_created", t.title, t.id)
    _notify_assigned(db, user, t, new_ids)
    return t


def update_task(db: Session, user: User, task_id: int, **fields) -> Task:
    t = get_task(db, task_id, user)
    project = db.get(Project, t.project_id)
    old_status = t.status
    new_ids: list[int] | None = None
    by_parts = False  # the status changed because someone finished or reopened their part

    if fields.get("title") is not None:
        if not fields["title"].strip():
            raise ServiceError(400, "Task needs a title")
        t.title = fields["title"].strip()
    if fields.get("description") is not None:
        t.description = fields["description"]
    if fields.get("priority") is not None:
        if fields["priority"] not in PRIORITIES:
            raise ServiceError(400, f"Priority must be one of {PRIORITIES}")
        t.priority = fields["priority"]
    if fields.get("assign_all") or "assignee_ids" in fields or "assignee_id" in fields:
        ids = resolve_assignees(db, t.project_id, fields.get("assignee_id"), fields.get("assignee_ids"),
                                bool(fields.get("assign_all")))
        if ids is None:  # sent assignee_id: null or assignee_ids: null, so unassign
            ids = []
        if ids != t.assignee_ids:
            new_ids = _set_assignees(db, t, ids)
    if "due_at" in fields:
        t.due_at = parse_dt(fields["due_at"])
    if "estimate_hours" in fields:
        t.estimate_hours = fields["estimate_hours"]
    if "start_at" in fields:
        t.start_at = parse_dt(fields["start_at"])
    if fields.get("position") is not None:
        t.position = float(fields["position"])
    if fields.get("status") is not None:
        st = fields["status"]
        if st not in TASK_STATUSES:
            raise ServiceError(400, f"Status must be one of {TASK_STATUSES}")
        view = "done" if t.done_for(user.id) else t.status
        if t.shared:
            if st != view or fields.get("for_everyone"):
                _set_shared_status(db, user, t, st, bool(fields.get("for_everyone")))
                by_parts = True
        else:
            t.status = st
            t.completed_at = utcnow() if st == "done" else None
    db.flush()

    if new_ids is not None:
        _notify_assigned(db, user, t, new_ids)
        log_activity(db, t.project_id, user, "task_assigned", ",".join(map(str, t.assignee_ids)), t.id)

    if t.status != old_status:
        if not by_parts or t.status == "done":  # parts already have their own log lines
            log_activity(db, t.project_id, user, "task_moved", f"{old_status}->{t.status}", t.id)
        if t.status == "review":
            admins = db.scalars(select(ProjectMember.user_id).where(
                ProjectMember.project_id == t.project_id, ProjectMember.role == "admin")).all()
            for aid in admins:
                if aid != user.id:
                    notify(db, aid, "task_review", "Task waiting for review",
                           f"{user.name} finished “{t.title}” and needs your review", f"/projects/{t.project_id}?task={t.id}")
        if old_status == "review" and t.status in ("in_progress", "todo"):
            for uid in t.pending_ids:  # an admin sent it back
                if uid != user.id:
                    notify(db, uid, "task_sent_back", "Sent back to you",
                           f"{user.name} sent “{t.title}” back for more work", f"/projects/{t.project_id}?task={t.id}")
        if t.status == "done":
            _notify_unblocked(db, user, t, project)
            if t.created_by and t.created_by != user.id and t.created_by not in t.assignee_ids:
                notify(db, t.created_by, "task_done", "Task done", f"{user.name} finished “{t.title}”",
                       f"/projects/{t.project_id}?task={t.id}")
    return t


def _notify_unblocked(db: Session, actor: User, done_task: Task, project: Project):
    waiting_ids = db.scalars(select(TaskDependency.task_id).where(TaskDependency.depends_on_id == done_task.id)).all()
    for wid in waiting_ids:
        w = db.get(Task, wid)
        if not w or w.status == "done" or is_blocked(db, w):
            continue
        for uid in w.pending_ids:
            notify(db, uid, "task_unblocked", "You can start now",
                   f"“{done_task.title}” is done, so “{w.title}” is unblocked", f"/projects/{project.id}?task={w.id}")


def delete_task(db: Session, user: User, task_id: int) -> None:
    t = get_task(db, task_id, user)
    role = project_role(db, t.project_id, user)
    if role != "admin" and t.created_by != user.id:
        raise ServiceError(403, "Only the project admin or the person who created the task can delete it")
    log_activity(db, t.project_id, user, "task_deleted", t.title)
    db.delete(t)


def _would_cycle(db: Session, task_id: int, depends_on_id: int) -> bool:
    # Does depends_on_id (transitively) depend on task_id already?
    stack, seen = [depends_on_id], set()
    while stack:
        cur = stack.pop()
        if cur == task_id:
            return True
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(dependencies_of(db, cur))
    return False


def add_dependency(db: Session, user: User, task_id: int, depends_on_id: int) -> None:
    t = get_task(db, task_id, user)
    d = get_task(db, depends_on_id, user)
    if t.id == d.id:
        raise ServiceError(400, "A task cannot depend on itself")
    if t.project_id != d.project_id:
        raise ServiceError(400, "Dependencies must be in the same project")
    if db.get(TaskDependency, (t.id, d.id)):
        return
    if _would_cycle(db, t.id, d.id):
        raise ServiceError(400, "That would make a loop: these tasks would wait on each other forever")
    db.add(TaskDependency(task_id=t.id, depends_on_id=d.id))
    db.flush()


def remove_dependency(db: Session, user: User, task_id: int, depends_on_id: int) -> None:
    get_task(db, task_id, user)
    dep = db.get(TaskDependency, (task_id, depends_on_id))
    if dep:
        db.delete(dep)


# ---------- checklist ----------

def checklist_out(c: ChecklistItem) -> dict:
    return {"id": c.id, "text": c.text, "done": c.done, "position": c.position}


def checklist(db: Session, user: User, task_id: int) -> list[ChecklistItem]:
    get_task(db, task_id, user)
    return list(db.scalars(select(ChecklistItem).where(ChecklistItem.task_id == task_id)
                           .order_by(ChecklistItem.position, ChecklistItem.id)))


def add_checklist_items(db: Session, user: User, task_id: int, texts: list[str]) -> list[ChecklistItem]:
    get_task(db, task_id, user)
    last = db.scalar(select(func.max(ChecklistItem.position)).where(ChecklistItem.task_id == task_id)) or 0
    out = []
    for text in texts:
        text = (text or "").strip()[:240]
        if text:
            last += 1
            item = ChecklistItem(task_id=task_id, text=text, position=last)
            db.add(item)
            out.append(item)
    if not out:
        raise ServiceError(400, "Write the step first")
    db.flush()
    return out


def _check_item(db: Session, user: User, item_id: int) -> ChecklistItem:
    item = db.get(ChecklistItem, item_id)
    if not item:
        raise ServiceError(404, "Step not found")
    get_task(db, item.task_id, user)
    return item


def update_checklist_item(db: Session, user: User, item_id: int, text: str | None = None, done: bool | None = None) -> ChecklistItem:
    item = _check_item(db, user, item_id)
    if text is not None:
        if not text.strip():
            raise ServiceError(400, "A step needs text")
        item.text = text.strip()[:240]
    if done is not None and bool(done) != item.done:
        item.done = bool(done)
        t = db.get(Task, item.task_id)
        if t and item.done:
            log_activity(db, t.project_id, user, "step_done", item.text[:80], t.id)
    return item


def delete_checklist_item(db: Session, user: User, item_id: int) -> None:
    db.delete(_check_item(db, user, item_id))


# ---------- comments ----------

def comment_out(c: TaskComment) -> dict:
    return {"id": c.id, "task_id": c.task_id, "user_id": c.user_id, "body": c.body, "created_at": iso(c.created_at)}


def comments(db: Session, user: User, task_id: int) -> list[TaskComment]:
    get_task(db, task_id, user)
    return list(db.scalars(select(TaskComment).where(TaskComment.task_id == task_id).order_by(TaskComment.id)))


def add_comment(db: Session, user: User, task_id: int, body: str) -> TaskComment:
    t = get_task(db, task_id, user)
    body = (body or "").strip()
    if not body:
        raise ServiceError(400, "Write something first")
    c = TaskComment(task_id=task_id, user_id=user.id, body=body[:4000])
    db.add(c)
    db.flush()
    # Tell the people who care: assignee, creator, anyone @mentioned, and earlier commenters.
    members = {u.id: u for u in workspace_users(db, workspace_id_for(db, user)) if u.id in project_member_ids(db, t.project_id)}
    lowered = body.lower()
    mentioned = {uid for uid, u in members.items()
                 if re.search(rf"@{re.escape(u.name.split()[0].lower())}(?![\w])", lowered)}
    earlier = set(db.scalars(select(TaskComment.user_id).where(TaskComment.task_id == task_id)))
    # You don't get notified about your own comment, unless you @mention yourself (handy as a reminder).
    to = (({t.created_by, *t.assignee_ids} | earlier) - {None, user.id}) | mentioned
    for uid in to:
        if uid in members:
            if uid in mentioned:
                title = "You mentioned yourself" if uid == user.id else f"{user.name.split()[0]} mentioned you"
            else:
                title = "New comment"
            notify(db, uid, "task_comment", title, f"{user.name} on “{t.title}”: {body[:120]}",
                   f"/projects/{t.project_id}?task={t.id}")
    log_activity(db, t.project_id, user, "task_commented", body[:80], t.id)
    return c


def delete_comment(db: Session, user: User, comment_id: int) -> None:
    c = db.get(TaskComment, comment_id)
    if not c:
        raise ServiceError(404, "Comment not found")
    t = get_task(db, c.task_id, user)
    if c.user_id != user.id and project_role(db, t.project_id, user) != "admin":
        raise ServiceError(403, "You can only delete your own comments")
    db.delete(c)
