"""Google Classroom deadlines as Khotta tasks.

The phone asks Google for a short-lived access token with two read-only scopes and sends it to
POST /api/classroom/sync. We check the token was issued for our GOOGLE_CLIENT_ID, use it for this
one sync and never store it. Each person links each of their Classroom courses to a Khotta project
once (or skips it). Every published assignment (overdue, turned in, or with no due date too) becomes one task in that project:
a second student syncing the same assignment joins the existing task instead of making a new one.
On every sync a moved due date or a new title updates the task, and work turned in on Classroom
marks that person's part done.

Automatic sync (when GOOGLE_CLIENT_SECRET is set): the phone gets a one-time authorization code from
Google instead, POST /api/classroom/connect swaps it for a refresh token, which is stored encrypted
(Fernet, key derived from JWT_SECRET) in classroom_auth. The cron tick then syncs everyone every
few hours and tells people about new deadlines. Disconnect revokes the token at Google.
"""

import base64
import hashlib
import json
import logging
from datetime import datetime, timedelta

import httpx
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import services as S
from .config import get_settings
from .models import ClassroomAuth, ClassroomLink, Project, Task, User, utcnow
from .push import notify

log = logging.getLogger("khotta.classroom")

SCOPES = ("https://www.googleapis.com/auth/classroom.courses.readonly",
          "https://www.googleapis.com/auth/classroom.coursework.me.readonly")
API = "https://classroom.googleapis.com/v1"
TOKENINFO = "https://oauth2.googleapis.com/tokeninfo"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
AUTO_EVERY = timedelta(hours=3)   # how often the cron syncs each connected person
AUTO_PER_TICK = 10                # people synced per cron tick, so one tick stays short
# Google treats this older name as the same permission as classroom.coursework.me.readonly, and its
# consent screen settings show the older one, so a token may come back with either.
ALIASES = {SCOPES[1]: "https://www.googleapis.com/auth/classroom.student-submissions.me.readonly"}
MAX_COURSES = 40
DONE_STATES = ("TURNED_IN", "RETURNED")


class ClassroomError(S.ServiceError):
    pass


# ---------- Google calls (tests replace _get) ----------

def _get(url: str, token: str | None = None, params: dict | None = None) -> dict:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    try:
        with httpx.Client(timeout=20) as c:
            r = c.get(url, params=params, headers=headers)
    except httpx.HTTPError as e:
        raise ClassroomError(503, "Couldn't reach Google Classroom. Try again.") from e
    if r.status_code == 401 or (r.status_code == 400 and url == TOKENINFO):
        raise ClassroomError(400, "Google's sign-in for Classroom expired. Tap Sync again.")
    if r.status_code == 403:
        raise ClassroomError(403, "Google didn't let Khotta read Classroom. With a university account, "
                                  "its admin may need to allow Khotta first.")
    if r.status_code == 404:
        return {}
    if r.status_code >= 400:
        raise ClassroomError(502, "Google Classroom had a problem. Try again in a minute.")
    return r.json()


def _all(url: str, token: str, key: str, params: dict | None = None, limit: int = 500) -> list[dict]:
    out: list[dict] = []
    params = dict(params or {})
    while True:
        page = _get(url, token, params)
        out += page.get(key) or []
        nxt = page.get("nextPageToken")
        if not nxt or len(out) >= limit:
            return out[:limit]
        params["pageToken"] = nxt


def check_token(token: str) -> dict:
    """The token must be ours (issued for GOOGLE_CLIENT_ID) and carry both Classroom scopes."""
    client = get_settings().google_client_id
    if not client:
        raise ClassroomError(400, "Google isn't set up on this server yet")
    if not token or len(token) > 4096:
        raise ClassroomError(400, "Missing Google token")
    info = _get(TOKENINFO, params={"access_token": token})
    if client not in (info.get("aud"), info.get("azp")):
        raise ClassroomError(400, "That Google sign-in wasn't made for Khotta")
    granted = set((info.get("scope") or "").split())
    if not all(s in granted or ALIASES.get(s) in granted for s in SCOPES):
        raise ClassroomError(403, "Khotta needs permission to see your classes and coursework. Tap Sync and allow both.")
    return info


def due_of(cw: dict) -> datetime | None:
    """Classroom's due date and time are in UTC; no time means 23:59 that day."""
    d = cw.get("dueDate") or {}
    if not d.get("year") or not d.get("month") or not d.get("day"):
        return None
    t = cw.get("dueTime") or {}
    if not t:
        t = {"hours": 23, "minutes": 59}
    try:
        return datetime(d["year"], d["month"], d["day"], int(t.get("hours") or 0), int(t.get("minutes") or 0))
    except (TypeError, ValueError):
        return None


# ---------- links ----------

def _links(db: Session, user: User) -> dict[str, ClassroomLink]:
    return {link.course_id: link for link in db.scalars(select(ClassroomLink).where(ClassroomLink.user_id == user.id))}


def _usable(db: Session, user: User, link: ClassroomLink | None) -> int | None:
    """The project a link points to, if it still exists and the person is still in it."""
    if not link or not link.project_id:
        return None
    p = db.get(Project, link.project_id)
    if not p or p.status != "active" or S.project_role(db, p.id, user) is None:
        return None
    return p.id


def _suggest(db: Session, user: User, course_id: str) -> int | None:
    """A project a teammate already linked this course to, if you're in it too."""
    for pid in db.scalars(select(ClassroomLink.project_id).where(
            ClassroomLink.course_id == course_id, ClassroomLink.user_id != user.id,
            ClassroomLink.project_id.is_not(None))):
        if S.project_role(db, pid, user) is not None:
            return pid
    return None


def course_out(db: Session, user: User, course: dict, link: ClassroomLink | None) -> dict:
    pid = _usable(db, user, link)
    return {"id": course["id"], "name": course.get("name") or "Untitled class", "section": course.get("section") or "",
            "project_id": pid, "skipped": bool(link and link.project_id is None),
            "decided": bool(link) and (pid is not None or link.project_id is None),
            "suggested_project_id": None if link else _suggest(db, user, course["id"])}


def status(db: Session, user: User) -> dict:
    links = list(_links(db, user).values())
    imported = db.scalar(select(func.count()).select_from(Task).where(
        Task.source == "classroom", S.assigned_to(user.id))) or 0
    synced = [link.synced_at for link in links if link.synced_at]
    auth = db.get(ClassroomAuth, user.id)
    if auth and auth.last_sync:
        synced.append(auth.last_sync)
    return {"available": bool(get_settings().google_client_id), "scopes": list(SCOPES), "aliases": ALIASES,
            "auto_available": auto_available(), "auto": bool(auth) and auto_available(),
            "error": auth.last_error if auth else None,
            "linked": sum(1 for link in links if _usable(db, user, link)), "skipped": sum(1 for link in links if link.project_id is None),
            "tasks": imported, "last_sync": S.iso(max(synced)) if synced else None}


def save_links(db: Session, user: User, items: list[dict]) -> None:
    """items: {course_id, course_name, project_id | None, new_project: bool}."""
    links = _links(db, user)
    for it in items[:MAX_COURSES]:
        cid = str(it.get("course_id") or "").strip()[:64]
        if not cid:
            continue
        name = str(it.get("course_name") or "").strip()[:200]
        pid = it.get("project_id")
        if it.get("new_project"):
            pid = S.create_project(db, user, name or "Classroom course", description="Deadlines from Google Classroom").id
        elif pid is not None:
            S.get_project(db, int(pid), user)  # must be in it
            pid = int(pid)
        link = links.get(cid)
        if link is None:
            link = links[cid] = ClassroomLink(user_id=user.id, course_id=cid)
            db.add(link)
        link.course_name = name or link.course_name
        link.project_id = pid
    db.flush()


# ---------- sync ----------

def _meta(course: dict, cw: dict) -> str:
    """What the task card shows about the coursework: class, kind and points. Submission state is per person."""
    pts = cw.get("maxPoints")
    return json.dumps({"course": (course.get("name") or "")[:200], "type": cw.get("workType") or "ASSIGNMENT",
                       "points": pts if isinstance(pts, (int, float)) and pts > 0 else None})


def _apply(db: Session, user: User, pid: int, course: dict, cw: dict, sub_state: str | None, now: datetime,
           counts: dict) -> None:
    due = due_of(cw)
    if cw.get("state", "PUBLISHED") != "PUBLISHED" or not cw.get("id"):
        return
    cid = str(cw["id"])[:64]
    title = (cw.get("title") or "Classroom assignment").strip()[:240]
    url = (cw.get("alternateLink") or "")[:500] or None
    t = db.scalar(select(Task).where(Task.project_id == pid, Task.source == "classroom", Task.external_id == cid))
    if t is None:
        desc = (cw.get("description") or "").strip()[:2000]
        t = S.create_task(db, user, pid, title, description=desc, due_at=due, assignee_ids=[user.id])
        t.source, t.external_id, t.external_url = "classroom", cid, url
        t.external_meta = _meta(course, cw)
        counts["added"] += 1
        counts["new"].append(t)
    else:
        changed = False
        if t.title != title:
            t.title, changed = title, True
        if t.due_at != due:
            t.due_at, changed = due, True
        if url and t.external_url != url:
            t.external_url = url
        t.external_meta = _meta(course, cw)
        if user.id not in t.assignee_ids:
            if t.status == "done":  # finished by the others so far: keep their parts done, yours starts open
                for a in t.assignee_links:
                    a.done_at = a.done_at or t.completed_at or now
            S._set_assignees(db, t, t.assignee_ids + [user.id])
            S.log_activity(db, pid, user, "classroom_joined", t.title, t.id)
            changed = True
        if changed:
            counts["updated"] += 1
    db.flush()
    if sub_state in DONE_STATES and not t.done_for(user.id):
        S.update_task(db, user, t.id, status="done")
        counts["done"] += 1
    elif sub_state == "RECLAIMED_BY_STUDENT" and t.done_for(user.id):
        S.update_task(db, user, t.id, status="todo")  # unsubmitted on Classroom: your part is open again
        counts["updated"] += 1


def sync(db: Session, user: User, token: str, checked: bool = False) -> dict:
    """Read the person's classes; import deadlines from the linked ones. Returns the courses for the picker."""
    if not checked:
        check_token(token)
    courses = _all(f"{API}/courses", token, "courses", {"studentId": "me", "courseStates": "ACTIVE", "pageSize": 50},
                   limit=MAX_COURSES)
    links = _links(db, user)
    now = utcnow()
    counts: dict = {"added": 0, "updated": 0, "done": 0, "new": []}
    for course in courses:
        if not course.get("id"):
            continue
        link = links.get(course["id"])
        pid = _usable(db, user, link)
        if pid is None:
            continue
        if course.get("name") and link.course_name != course["name"][:200]:
            link.course_name = course["name"][:200]
        base = f"{API}/courses/{course['id']}/courseWork"
        work = _all(base, token, "courseWork", {"courseWorkStates": "PUBLISHED", "pageSize": 100})
        subs = _all(f"{base}/-/studentSubmissions", token, "studentSubmissions", {"userId": "me", "pageSize": 100})
        state = {str(s.get("courseWorkId")): s.get("state") for s in subs}
        for cw in work:
            _apply(db, user, pid, course, cw, state.get(str(cw.get("id"))), now, counts)
        link.synced_at = now
    db.flush()
    new = counts.pop("new")
    return {**counts, "new_tasks": [{"id": t.id, "project_id": t.project_id, "title": t.title, "due_at": S.iso(t.due_at)}
                                    for t in new],
            "courses": [course_out(db, user, c, links.get(c["id"])) for c in courses if c.get("id")]}


# ---------- automatic sync: refresh tokens ----------

def auto_available() -> bool:
    s = get_settings()
    return bool(s.google_client_id and s.google_client_secret)


def _fernet() -> Fernet:
    key = hashlib.sha256(b"khotta-classroom:" + get_settings().jwt_secret.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _post(url: str, data: dict) -> tuple[int, dict]:
    try:
        with httpx.Client(timeout=20) as c:
            r = c.post(url, data=data)
    except httpx.HTTPError as e:
        raise ClassroomError(503, "Couldn't reach Google. Try again.") from e
    try:
        body = r.json()
    except ValueError:
        body = {}
    return r.status_code, body


def _granted_ok(scope: str) -> bool:
    granted = set((scope or "").split())
    return all(s in granted or ALIASES.get(s) in granted for s in SCOPES)


def exchange_code(code: str, origin: str) -> dict:
    """Swap the one-time code from Google's popup for tokens. Popup codes are bound to "postmessage";
    if Google wants the page's origin instead, try that."""
    st = get_settings()
    if not auto_available():
        raise ClassroomError(400, "Automatic Classroom sync isn't set up on this server yet")
    if not code or len(code) > 2048:
        raise ClassroomError(400, "Missing Google code")
    base = {"code": code, "client_id": st.google_client_id, "client_secret": st.google_client_secret,
            "grant_type": "authorization_code"}
    tries = ["postmessage"] + ([origin] if origin else [])
    for i, redirect in enumerate(tries):
        status, body = _post(TOKEN_URL, {**base, "redirect_uri": redirect})
        if status == 200 and body.get("access_token"):
            return body
        if body.get("error") == "redirect_uri_mismatch" and i + 1 < len(tries):
            continue
        log.warning("Classroom code exchange failed: %s", body.get("error"))
        raise ClassroomError(400, "Google didn't accept that sign-in. Tap Connect again.")
    raise ClassroomError(400, "Google didn't accept that sign-in. Tap Connect again.")


class Disconnected(ClassroomError):
    """Google no longer accepts the refresh token: revoked, expired or the password changed."""


def access_token_for(auth: ClassroomAuth) -> str:
    st = get_settings()
    try:
        refresh = _fernet().decrypt(auth.refresh_enc.encode()).decode()
    except (InvalidToken, ValueError) as e:
        raise Disconnected(409, "Connect Google Classroom again.") from e
    status, body = _post(TOKEN_URL, {"client_id": st.google_client_id, "client_secret": st.google_client_secret,
                                     "refresh_token": refresh, "grant_type": "refresh_token"})
    if status == 200 and body.get("access_token"):
        return body["access_token"]
    if body.get("error") in ("invalid_grant", "unauthorized_client", "invalid_client"):
        raise Disconnected(409, "Google disconnected Khotta from Classroom. Connect again.")
    raise ClassroomError(502, "Google had a problem. Try again in a minute.")


def connect(db: Session, user: User, code: str, origin: str = "") -> dict:
    tokens = exchange_code(code, origin)
    if not _granted_ok(tokens.get("scope", "")):
        raise ClassroomError(403, "Khotta needs permission to see your classes and coursework. Tap Connect and allow both.")
    auto = bool(tokens.get("refresh_token"))
    if auto:
        auth = db.get(ClassroomAuth, user.id) or ClassroomAuth(user_id=user.id)
        auth.refresh_enc = _fernet().encrypt(tokens["refresh_token"].encode()).decode()
        auth.connected_at, auth.last_error = utcnow(), None
        db.add(auth)
    out = sync(db, user, tokens["access_token"], checked=True)
    if auto:
        db.get(ClassroomAuth, user.id).last_sync = utcnow()
    return {**out, "auto": auto}


def sync_saved(db: Session, user: User) -> dict:
    """Sync with the stored connection (the Sync Now button once automatic sync is on)."""
    auth = db.get(ClassroomAuth, user.id)
    if not auth or not auto_available():
        raise ClassroomError(400, "Connect Google Classroom first")
    try:
        out = sync(db, user, access_token_for(auth), checked=True)
    except Disconnected:
        db.delete(auth)
        db.flush()
        raise
    auth.last_sync, auth.last_error = utcnow(), None
    return out


def disconnect(db: Session, user: User) -> None:
    auth = db.get(ClassroomAuth, user.id)
    if not auth:
        return
    try:
        _post(REVOKE_URL, {"token": _fernet().decrypt(auth.refresh_enc.encode()).decode()})
    except (ClassroomError, InvalidToken, ValueError):
        pass  # gone on our side either way
    db.delete(auth)
    db.flush()


def _tell_new(db: Session, user: User, new: list[dict]) -> None:
    new = [n for n in new if not (t := db.get(Task, n["id"])) or not t.done_for(user.id)]
    if not new:
        return
    first = new[0]
    if len(new) == 1:
        title, body = "New deadline from Classroom", f"“{first['title']}” was added to your tasks."
    else:
        title = f"{len(new)} new deadlines from Classroom"
        body = ", ".join(f"“{n['title']}”" for n in new[:3]) + (" and more" if len(new) > 3 else "") + " were added."
    notify(db, user.id, "classroom_new", title, body, f"/projects/{first['project_id']}?task={first['id']}")


def auto_sync(db: Session, now: datetime | None = None) -> int:
    """Cron: sync the people whose last automatic sync is older than AUTO_EVERY. Returns how many ran."""
    if not auto_available():
        return 0
    now = now or utcnow()
    due = list(db.scalars(select(ClassroomAuth).where(
        (ClassroomAuth.last_sync.is_(None)) | (ClassroomAuth.last_sync <= now - AUTO_EVERY))
        .order_by(ClassroomAuth.last_sync.is_not(None), ClassroomAuth.last_sync).limit(AUTO_PER_TICK)))
    ran = 0
    for auth in due:
        user = db.get(User, auth.user_id)
        if not user:
            continue
        try:
            with db.begin_nested():
                out = sync(db, user, access_token_for(auth), checked=True)
                _tell_new(db, user, out["new_tasks"])
            auth.last_sync, auth.last_error = now, None
            ran += 1
        except Disconnected:
            db.delete(auth)
            notify(db, user.id, "classroom_disconnected", "Reconnect Google Classroom",
                   "Google stopped letting Khotta read your classes. Open Settings and tap Connect.", "/settings")
        except Exception as e:  # one person's problem never stops the others
            auth.last_sync = now  # try again next round, not every tick
            auth.last_error = (getattr(e, "message", None) or type(e).__name__)[:300]
            log.warning("Classroom auto sync failed for user %s: %s", user.id, auth.last_error)
    db.flush()
    return ran
