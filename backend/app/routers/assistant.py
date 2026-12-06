from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ai
from .. import files as F
from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..models import ChatAttachment, ChatMessage, PendingAction, User
from ..scheduler import run_tick

router = APIRouter(prefix="/api", tags=["assistant"])

MAX_AUDIO = 15 * 1024 * 1024  # ~10+ minutes of compressed speech


class ChatIn(BaseModel):
    text: str
    via_voice: bool = False


def _wrap(fn):
    try:
        return fn()
    except ai.AIError as e:
        raise HTTPException(e.status, e.message)


@router.get("/ai/messages")
def history(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id)
                      .order_by(ChatMessage.id.desc()).limit(40)).all()
    return [ai.message_out(db, m) for m in reversed(rows)]


@router.delete("/ai/messages")
def clear_history(user: User = Depends(current_user), db: Session = Depends(get_db)):
    for a in db.scalars(select(ChatAttachment).where(ChatAttachment.user_id == user.id)):
        db.delete(a)
    # Old suggestions go too, so they can't reappear under a new message with a reused id.
    for p in db.scalars(select(PendingAction).where(PendingAction.user_id == user.id)):
        db.delete(p)
    for m in db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id)):
        db.delete(m)
    db.commit()
    return {"ok": True}


@router.post("/ai/chat")
def chat(body: ChatIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return _wrap(lambda: ai.chat(db, user, body.text, via_voice=body.via_voice))


@router.get("/ai/status")
def status(user: User = Depends(current_user)):
    return {"brain": ai.brain()}


@router.post("/ai/transcribe")
def transcribe(audio: UploadFile = File(...), quick: bool = Form(False),
               user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Speech to text only. quick=true is the live preview while recording (faster model, its own limit)."""
    data = audio.file.read()
    if len(data) < 800:
        if quick:
            return {"text": ""}
        raise HTTPException(400, "That recording is too short. Tap the mic and keep talking.")
    if len(data) > MAX_AUDIO:
        raise HTTPException(400, "That recording is too long. Split it into a few shorter ones.")
    text = _wrap(lambda: ai.transcribe(data, audio.filename or "voice.m4a", audio.content_type or "audio/mp4",
                                       hint=ai.voice_hint(db, user), fast=quick))
    return {"text": text}


@router.post("/ai/chat-file")
def chat_file(file: UploadFile = File(...), text: str = Form(""), via_voice: bool = Form(False),
              user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A message with a file. The file is read into text once and kept for follow-up questions."""
    data = file.file.read(F.MAX_BYTES + 1)
    name = (file.filename or "file")[-200:]
    try:
        content, kind = F.extract(name, data, file.content_type or "")
    except F.FileError as e:
        raise HTTPException(400, str(e))
    att = ChatAttachment(user_id=user.id, filename=name, kind=kind, text=content)
    db.add(att)
    db.flush()
    return _wrap(lambda: ai.chat(db, user, text, via_voice=via_voice, attachment=att))


@router.post("/ai/voice")
def voice(audio: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    # Sync on purpose: FastAPI runs it in a thread, so slow AI calls never block other requests.
    data = audio.file.read()
    if len(data) < 800:
        raise HTTPException(400, "That recording is too short. Tap the mic and keep talking.")
    if len(data) > MAX_AUDIO:
        raise HTTPException(400, "That recording is too long. Split it into a few shorter ones.")

    def run():
        text = ai.transcribe(data, audio.filename or "voice.m4a", audio.content_type or "audio/mp4",
                             hint=ai.voice_hint(db, user))
        return ai.chat(db, user, text, via_voice=True)

    return _wrap(run)


@router.post("/ai/actions/{action_id}/approve")
def approve(action_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = ai.approve(db, user, action_id)
    return {"id": a.id, "status": a.status, "result": a.result}


@router.post("/ai/actions/{action_id}/reject")
def reject(action_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    a = ai.reject(db, user, action_id)
    return {"id": a.id, "status": a.status}


@router.post("/ai/messages/{message_id}/approve-all")
def approve_all(message_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ids = db.scalars(select(PendingAction.id).where(PendingAction.message_id == message_id,
                                                    PendingAction.user_id == user.id,
                                                    PendingAction.status == "pending")
                     .order_by(PendingAction.id)).all()
    out = [ai.approve(db, user, i) for i in ids]
    return [{"id": a.id, "status": a.status, "result": a.result} for a in out]


@router.get("/ai/suggestions")
def suggestions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {"text": _wrap(lambda: ai.suggestions(db, user))}


# ---------- cron ----------

@router.api_route("/cron/tick", methods=["GET", "POST"])
def cron_tick(secret: str | None = Query(default=None), x_cron_secret: str | None = Header(default=None),
              db: Session = Depends(get_db)):
    if (secret or x_cron_secret) != get_settings().cron_secret:
        raise HTTPException(403, "Bad cron secret")
    ai.expire_old_pending(db)
    return run_tick(db)
