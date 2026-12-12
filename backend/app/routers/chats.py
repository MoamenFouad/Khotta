"""Project group chats: list, messages, Khotta's settings, mute, and approving Khotta's cards."""

import re

from fastapi import APIRouter, Depends, File, Form, Header, UploadFile
from fastapi.responses import Response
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
    reply_to: int | None = None


class ReactIn(BaseModel):
    emoji: str | None = None  # None removes your reaction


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
            "reactions": list(G.REACTIONS), "messages": G.messages_out(db, list(reversed(rows)))}


@router.post("/projects/{project_id}/chat")
def send(project_id: int, body: MessageIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return G.post(db, user, project_id, body.body, reply_to=body.reply_to)


@router.post("/projects/{project_id}/chat/media")
def send_media(project_id: int, file: UploadFile = File(...), kind: str = Form(...), caption: str = Form(""),
               reply_to: int | None = Form(None), duration: float | None = Form(None),
               user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A voice note (written out for search and tasks), a photo (resized, no metadata) or a file."""
    data = file.file.read(G.MAX_FILE + 1)
    return G.post_media(db, user, project_id, kind, data, file.filename or kind, file.content_type or "",
                        caption=caption, reply_to=reply_to, duration=duration)


@router.post("/projects/{project_id}/chat/messages/{message_id}/react")
def react(project_id: int, message_id: int, body: ReactIn, user: User = Depends(current_user),
          db: Session = Depends(get_db)):
    return G.react(db, user, project_id, message_id, body.emoji)


@router.delete("/projects/{project_id}/chat/messages/{message_id}")
def unsend(project_id: int, message_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return G.unsend(db, user, project_id, message_id)


@router.post("/projects/{project_id}/chat/messages/{message_id}/tasks")
def tasks_from(project_id: int, message_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Voice note or long message to proposed tasks, as a card anyone in the project can approve."""
    return G.tasks_from(db, user, project_id, message_id)


@router.get("/chat-media/{media_id}")
def media(media_id: int, s: str = "", range: str | None = Header(default=None), db: Session = Depends(get_db)):
    """Signed link, so <img> and <audio> load it without the sign-in header. Supports Range for iPhone audio."""
    md = G.media_file(db, media_id, s)
    inline = md.mime in G.INLINE_MIME or md.mime.startswith("audio/")
    safe_name = re.sub(r'[^\w. -]', "_", md.filename or "file")[:120]
    headers = {"Cache-Control": "private, max-age=31536000, immutable", "Accept-Ranges": "bytes",
               "X-Content-Type-Options": "nosniff",
               "Content-Disposition": f'{"inline" if inline else "attachment"}; filename="{safe_name}"'}
    mime = md.mime if inline else "application/octet-stream"
    data, total = md.data, len(md.data)
    m = re.fullmatch(r"bytes=(\d*)-(\d*)", (range or "").strip())
    if m and (m.group(1) or m.group(2)):
        if m.group(1):
            start = int(m.group(1))
            end = min(int(m.group(2)), total - 1) if m.group(2) else total - 1
        else:
            start, end = max(0, total - int(m.group(2))), total - 1
        if start > end or start >= total:
            return Response(status_code=416, headers={"Content-Range": f"bytes */{total}"})
        headers["Content-Range"] = f"bytes {start}-{end}/{total}"
        return Response(data[start:end + 1], status_code=206, media_type=mime, headers=headers)
    return Response(data, media_type=mime, headers=headers)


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
