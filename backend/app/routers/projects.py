from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import github_sync as GH
from .. import nudges as N
from .. import planning
from .. import services as S
from ..auth import current_user
from ..db import get_db
from ..models import Activity, Task, User

router = APIRouter(prefix="/api", tags=["projects"])


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = ""
    color: str | None = None
    deadline: str | None = None
    member_ids: list[int] = []


class ProjectPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    color: str | None = None
    deadline: str | None = None
    status: str | None = None


class MemberIn(BaseModel):
    user_id: int
    role: str = "member"


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=240)
    description: str = ""
    assignee_id: int | None = None
    assignee_ids: list[int] | None = None
    assign_all: bool = False
    due_at: str | None = None
    priority: str = "medium"
    status: str = "todo"
    estimate_hours: float | None = None
    start_at: str | None = None
    depends_on: list[int] = []


class TaskPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    assignee_id: int | None = None
    assignee_ids: list[int] | None = None
    assign_all: bool | None = None
    due_at: str | None = None
    priority: str | None = None
    status: str | None = None
    for_everyone: bool | None = None  # admins: close a shared task for everyone
    estimate_hours: float | None = None
    start_at: str | None = None
    position: float | None = None


class DependencyIn(BaseModel):
    depends_on_id: int


class ChecklistIn(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=30)


class ChecklistPatch(BaseModel):
    text: str | None = None
    done: bool | None = None


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


# ---------- projects ----------

@router.get("/projects")
def list_projects(archived: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [S.project_out(db, p, user) for p in S.user_projects(db, user, include_archived=archived)]


@router.post("/projects")
def create_project(body: ProjectIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = S.create_project(db, user, body.name, body.description, body.deadline, body.color, body.member_ids)
    db.commit()
    return S.project_out(db, p, user)


@router.get("/projects/{project_id}")
def get_project(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = S.get_project(db, project_id, user)
    tasks = db.scalars(select(Task).where(Task.project_id == p.id).order_by(Task.position, Task.id)).all()
    users = {u.id: u for u in S.workspace_users(db, p.workspace_id)}
    return {
        "project": S.project_out(db, p, user),
        "members": [{**S.user_out(users[m.user_id]), "role": m.role} for m in p.members if m.user_id in users],
        "tasks": [S.task_out(db, t) for t in tasks],
    }


@router.patch("/projects/{project_id}")
def patch_project(project_id: int, body: ProjectPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = S.update_project(db, user, project_id, **body.model_dump(exclude_unset=True))
    db.commit()
    return S.project_out(db, p, user)


@router.delete("/projects/{project_id}")
def delete_project(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = S.get_project(db, project_id, user, admin=True)
    from .photos import drop_project_photos
    drop_project_photos(db, p.id)
    # Chat files and course material are big; remove them explicitly (SQLite doesn't cascade).
    from sqlalchemy import delete as sql_delete
    from ..models import ChatMedia, Material, MaterialChunk
    for model in (MaterialChunk, Material, ChatMedia):
        db.execute(sql_delete(model).where(model.project_id == p.id))
    db.delete(p)
    db.commit()
    return {"ok": True}


@router.put("/projects/{project_id}/members")
def set_member(project_id: int, body: MemberIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.set_member(db, user, project_id, body.user_id, body.role)
    db.commit()
    return {"ok": True}


@router.delete("/projects/{project_id}/members/{member_id}")
def remove_member(project_id: int, member_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.remove_member(db, user, project_id, member_id)
    db.commit()
    return {"ok": True}


@router.get("/projects/{project_id}/activity")
def activity(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.get_project(db, project_id, user)
    rows = db.scalars(select(Activity).where(Activity.project_id == project_id)
                      .order_by(Activity.created_at.desc()).limit(50)).all()
    return [{"id": a.id, "user_id": a.user_id, "task_id": a.task_id, "action": a.action,
             "detail": a.detail, "created_at": S.iso(a.created_at)} for a in rows]


# ---------- tasks ----------

@router.post("/projects/{project_id}/tasks")
def create_task(project_id: int, body: TaskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = S.create_task(db, user, project_id, **body.model_dump())
    db.commit()
    return S.task_out(db, t)


@router.patch("/tasks/{task_id}")
def patch_task(task_id: int, body: TaskPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    fields = body.model_dump(exclude_unset=True)
    t = S.update_task(db, user, task_id, **fields)
    db.commit()
    if fields.get("status") == "done" and t.source == "github":
        GH.mark_read(db, user, t)  # ticked here: the GitHub notification is read too
    return S.task_out(db, t)


@router.delete("/tasks/{task_id}")
def delete_task(task_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.delete_task(db, user, task_id)
    db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/dependencies")
def add_dep(task_id: int, body: DependencyIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.add_dependency(db, user, task_id, body.depends_on_id)
    db.commit()
    return S.task_out(db, db.get(Task, task_id))


@router.delete("/tasks/{task_id}/dependencies/{depends_on_id}")
def remove_dep(task_id: int, depends_on_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.remove_dependency(db, user, task_id, depends_on_id)
    db.commit()
    return S.task_out(db, db.get(Task, task_id))


@router.get("/projects/{project_id}/timeline")
def timeline(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = S.get_project(db, project_id, user)
    return planning.schedule(db, p, user.timezone)


# ---------- checklist ----------

@router.get("/tasks/{task_id}/checklist")
def get_checklist(task_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [S.checklist_out(c) for c in S.checklist(db, user, task_id)]


@router.post("/tasks/{task_id}/checklist")
def add_checklist(task_id: int, body: ChecklistIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.add_checklist_items(db, user, task_id, body.texts)
    db.commit()
    return [S.checklist_out(c) for c in S.checklist(db, user, task_id)]


@router.patch("/checklist/{item_id}")
def patch_checklist(item_id: int, body: ChecklistPatch, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = S.update_checklist_item(db, user, item_id, body.text, body.done)
    db.commit()
    return S.checklist_out(item)


@router.delete("/checklist/{item_id}")
def delete_checklist(item_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.delete_checklist_item(db, user, item_id)
    db.commit()
    return {"ok": True}


# ---------- comments ----------

@router.get("/tasks/{task_id}/comments")
def get_comments(task_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return [S.comment_out(c) for c in S.comments(db, user, task_id)]


@router.post("/tasks/{task_id}/comments")
def add_comment(task_id: int, body: CommentIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    c = S.add_comment(db, user, task_id, body.body)
    db.commit()
    return S.comment_out(c)


@router.delete("/comments/{comment_id}")
def delete_comment(comment_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.delete_comment(db, user, comment_id)
    db.commit()
    return {"ok": True}


class NudgeIn(BaseModel):
    user_id: int


@router.post("/tasks/{task_id}/nudge")
def nudge(task_id: int, body: NudgeIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return N.nudge(db, user, task_id, body.user_id)


@router.get("/tasks/{task_id}/nudges")
def nudged(task_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.get_task(db, task_id, user)
    return {"nudged": N.nudged_ids(db, task_id)}
