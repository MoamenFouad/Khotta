from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import current_user, hash_password, make_token, verify_password
from ..config import get_settings
from ..db import get_db
from ..models import User, Workspace, WorkspaceMember
from ..services import user_out

router = APIRouter(prefix="/api/auth", tags=["auth"])


class RegisterIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    email: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=6, max_length=200)
    invite_code: str


class LoginIn(BaseModel):
    email: str
    password: str


class SettingsIn(BaseModel):
    name: str | None = None
    timezone: str | None = None
    brief_hour: int | None = Field(default=None, ge=0, le=23)
    ai_auto_approve: bool | None = None
    ai_language: str | None = None
    roast_ok: bool | None = None
    roast_level: str | None = None


def me_out(u: User) -> dict:
    return {**user_out(u), "timezone": u.timezone, "brief_hour": u.brief_hour, "ai_auto_approve": u.ai_auto_approve,
            "ai_language": u.ai_language or "en", "roast_ok": bool(u.roast_ok), "roast_level": u.roast_level or "spicy"}


@router.post("/register")
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise HTTPException(400, "This email already has an account, sign in instead")

    code = body.invite_code.strip()
    ws = db.scalar(select(Workspace).where(Workspace.invite_code == code))
    if ws is None:
        # First person to use the server's invite code creates the team.
        if code != get_settings().invite_code:
            raise HTTPException(400, "Wrong invite code, ask your team admin for it")
        ws = Workspace(name="Our team", invite_code=code)
        db.add(ws)
        db.flush()
        role = "owner"
    else:
        role = "member"

    u = User(name=body.name.strip(), email=email, password_hash=hash_password(body.password),
             timezone=get_settings().default_timezone)
    db.add(u)
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=u.id, role=role))
    db.commit()
    return {"token": make_token(u.id), "user": me_out(u)}


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    if not u or not verify_password(body.password, u.password_hash):
        raise HTTPException(400, "Email or password is wrong")
    return {"token": make_token(u.id), "user": me_out(u)}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return me_out(user)


@router.patch("/me")
def update_me(body: SettingsIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.name is not None and body.name.strip():
        user.name = body.name.strip()
    if body.timezone is not None:
        try:
            ZoneInfo(body.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise HTTPException(400, "Unknown timezone")
        user.timezone = body.timezone
    if body.brief_hour is not None:
        user.brief_hour = body.brief_hour
    if body.ai_auto_approve is not None:
        user.ai_auto_approve = body.ai_auto_approve
    if body.ai_language is not None:
        if body.ai_language not in ("en", "ar"):
            raise HTTPException(400, "Language must be en or ar")
        user.ai_language = body.ai_language
    if body.roast_ok is not None:
        user.roast_ok = body.roast_ok
    if body.roast_level is not None:
        if body.roast_level not in ("mild", "spicy"):
            raise HTTPException(400, "Roast level is mild or spicy")
        user.roast_level = body.roast_level
    db.merge(user)
    db.commit()
    return me_out(user)
