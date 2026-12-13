from datetime import timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import social, whatsnew
from ..auth import current_user, hash_password, make_token, verify_password
from ..config import get_settings
from ..db import get_db
from ..models import Task, User, Workspace, WorkspaceMember, utcnow
from ..scheduler import REMIND_CHOICES
from ..services import assigned_to, project_out, share_hours, user_out, user_projects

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
    remind_every: int | None = None
    quiet_start: int | None = Field(default=None, ge=0, le=23)
    quiet_end: int | None = Field(default=None, ge=0, le=23)
    whats_new_seen: str | None = Field(default=None, max_length=20)


def me_out(u: User) -> dict:
    return {**user_out(u), "timezone": u.timezone, "brief_hour": u.brief_hour, "ai_auto_approve": u.ai_auto_approve,
            "ai_language": u.ai_language or "en", "roast_ok": bool(u.roast_ok), "roast_level": u.roast_level or "spicy",
            "roasts_available": get_settings().roasts_enabled,
            "remind_every": u.remind_every if u.remind_every is not None else 4,
            "quiet_start": u.quiet_start if u.quiet_start is not None else 23,
            "quiet_end": u.quiet_end if u.quiet_end is not None else 9,
            "has_password": bool(u.password_hash), "google": bool(u.google_sub), "apple": bool(u.apple_sub),
            "whats_new_seen": u.whats_new_seen, "whats_new_unseen": whatsnew.unseen(u.whats_new_seen)}


def _workspace_for(db: Session, code: str) -> tuple[Workspace, str]:
    """The team an invite code opens, and the role a new person gets in it."""
    code = (code or "").strip()
    ws = db.scalar(select(Workspace).where(Workspace.invite_code == code)) if code else None
    if ws is not None:
        return ws, "member"
    # First person to use the server's invite code creates the team.
    if not code or code != get_settings().invite_code:
        raise HTTPException(400, "Wrong invite code, ask your team admin for it")
    ws = Workspace(name="Our team", invite_code=code)
    db.add(ws)
    db.flush()
    return ws, "owner"


@router.post("/register")
def register(body: RegisterIn, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise HTTPException(400, "This email already has an account, sign in instead")

    ws, role = _workspace_for(db, body.invite_code)
    u = User(name=body.name.strip(), email=email, password_hash=hash_password(body.password),
             timezone=get_settings().default_timezone, whats_new_seen=whatsnew.LATEST)
    db.add(u)
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=u.id, role=role))
    db.commit()
    return {"token": make_token(u.id), "user": me_out(u)}


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    if u is not None and not u.password_hash:
        raise HTTPException(400, "This account signs in with Google or Apple. Use that button, or set a password in Profile.")
    if not u or not verify_password(body.password, u.password_hash):
        raise HTTPException(400, "Email or password is wrong")
    return {"token": make_token(u.id), "user": me_out(u)}


class SocialIn(BaseModel):
    provider: str                  # google | apple
    id_token: str = Field(min_length=20, max_length=8000)
    invite_code: str | None = None  # only needed the first time, to join the team
    name: str | None = None         # Apple sends the name to the page once, not in the token


@router.get("/providers")
def providers():
    """Which sign-in buttons to show. Client ids are public by design."""
    return {"google": social.client_id("google") or None, "apple": social.client_id("apple") or None}


@router.post("/social")
def social_sign_in(body: SocialIn, db: Session = Depends(get_db)):
    """Sign in with Google or Apple. Links to an existing account with the same verified email."""
    try:
        claims = social.verify(body.provider, body.id_token)
    except social.SocialError as e:
        raise HTTPException(e.status, e.message)
    col = User.google_sub if body.provider == "google" else User.apple_sub
    u = db.scalar(select(User).where(col == claims["sub"]))
    if u is None and claims["email"] and claims["email_verified"]:
        u = db.scalar(select(User).where(func.lower(User.email) == claims["email"]))
        if u is not None:
            setattr(u, col.key, claims["sub"])
    if u is None:
        if not claims["email"]:
            raise HTTPException(400, "Share your email when you sign in, so your team can find you")
        if not (body.invite_code or "").strip():
            raise HTTPException(409, "New here? Enter your team's invite code to join")
        ws, role = _workspace_for(db, body.invite_code)
        name = (claims["name"] or (body.name or "").strip() or claims["email"].split("@")[0])[:80]
        u = User(name=name, email=claims["email"], password_hash="", timezone=get_settings().default_timezone,
                 whats_new_seen=whatsnew.LATEST)
        setattr(u, col.key, claims["sub"])
        db.add(u)
        db.flush()
        db.add(WorkspaceMember(workspace_id=ws.id, user_id=u.id, role=role))
    db.commit()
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
    if body.remind_every is not None:
        if body.remind_every not in REMIND_CHOICES:
            raise HTTPException(400, "Reminders can be off or every 1, 2, 3, 4 or 6 hours")
        user.remind_every = body.remind_every
    if body.quiet_start is not None:
        user.quiet_start = body.quiet_start
    if body.quiet_end is not None:
        user.quiet_end = body.quiet_end
    if body.whats_new_seen is not None:
        if not whatsnew.valid(body.whats_new_seen):
            raise HTTPException(400, "Unknown What's new release")
        user.whats_new_seen = max(body.whats_new_seen, user.whats_new_seen or "")
    db.merge(user)
    db.commit()
    return me_out(user)


class PasswordIn(BaseModel):
    current: str = ""
    new: str = Field(min_length=6, max_length=200)


@router.post("/me/password")
def change_password(body: PasswordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    # People who joined with Google or Apple have no password yet; they can set one without a current one.
    if user.password_hash and not verify_password(body.current, user.password_hash):
        raise HTTPException(400, "Your current password isn't right")
    user.password_hash = hash_password(body.new)
    db.commit()
    return {"ok": True}


@router.get("/me/stats")
def my_stats(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """For the Profile page: what you finished, how often on time, what's open, and your projects."""
    tasks = db.scalars(select(Task).where(assigned_to(user.id))).all()
    week_ago = utcnow() - timedelta(days=7)
    finished = [(t, t.done_at_for(user.id)) for t in tasks if t.done_for(user.id)]
    with_due = [(t, at) for t, at in finished if t.due_at and at]
    on_time = sum(1 for t, at in with_due if at <= t.due_at)
    open_tasks = [t for t in tasks if not t.done_for(user.id)]
    week = utcnow() + timedelta(days=7)
    projects = user_projects(db, user)
    return {
        "finished_total": len(finished),
        "finished_week": sum(1 for _, at in finished if at and at >= week_ago),
        "on_time_pct": round(100 * on_time / len(with_due)) if with_due else None,
        "open": len(open_tasks),
        "hours_week": round(sum(share_hours(t) for t in open_tasks if t.due_at and t.due_at <= week), 1),
        "projects": [{k: v for k, v in project_out(db, p, user).items()
                      if k in ("id", "name", "thumb_url", "my_role", "task_count", "done_count")}
                     for p in projects if p.status == "active"],
    }
