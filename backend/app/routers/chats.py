"""Project group chats: list, messages, Khotta's settings, mute, and approving Khotta's cards."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import groupchat as G
from .. import services as S
from ..auth import current_user
from ..db import get_db
from ..models import GroupMessage, PendingAction, User

router = APIRouter(prefix="/api", tags=["chats"])


class MessageIn(BaseModel):
    body: str


class SettingsIn(BaseModel):
    khotta: bool | None = None
    mode: str | None = None       # mention | ideas
    ideas: bool | None = None
    tasks: bool | None = None
    catchup: bool | None = None


class MuteIn(BaseModel):
    muted: bool


def _action_out(a: PendingAction) -> dict:
    return {"id": a.id, "tool": a.tool, "summary": a.summary, "status": a.status, "result": a.result}


@router.get("/chats")
def chats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return G.chat_list(db, user)


@router.get("/chats/unread")
def chats_unread(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"unread": G.total_unread(db, user)}


@router.get("/projects/{project_id}/chat")
def chat(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The last 200 messages. Opening the chat marks it read; last_read says where you were."""
    p = S.get_project(db, project_id, user)
    rows = db.scalars(select(GroupMessage).where(GroupMessage.project_id == p.id)
                      .order_by(GroupMessage.id.desc()).limit(200)).all()
    before = G.mark_read(db, p.id, user.id)
    row = db.get(G.GroupRead, (p.id, user.id))
    db.commit()
    return {"settings": G.settings_out(p), "muted": bool(row.muted) if row else False, "last_read": before,
            "messages": [G.message_out(db, m) for m in reversed(rows)]}


@router.post("/projects/{project_id}/chat")
def send(project_id: int, body: MessageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return G.post(db, user, project_id, body.body)


@router.patch("/projects/{project_id}/chat/settings")
def settings(project_id: int, body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return G.update_settings(db, user, project_id, body.model_dump(exclude_none=True))


@router.post("/projects/{project_id}/chat/mute")
def mute(project_id: int, body: MuteIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    S.get_project(db, project_id, user)
    G.set_muted(db, project_id, user.id, body.muted)
    db.commit()
    return {"muted": body.muted}


@router.post("/chat-actions/{action_id}/approve")
def approve(action_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _action_out(G.approve(db, user, action_id))


@router.post("/chat-actions/{action_id}/reject")
def reject(action_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _action_out(G.reject(db, user, action_id))
