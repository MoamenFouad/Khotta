"""Google Classroom deadlines as Khotta tasks.

The phone asks Google for a short-lived access token with two read-only scopes and sends it to
POST /api/classroom/sync. We check the token was issued for our GOOGLE_CLIENT_ID, use it for this
one sync and never store it. Each person links each of their Classroom courses to a Khotta project
once (or skips it). Every published assignment with a due date becomes one task in that project:
a second student syncing the same assignment joins the existing task instead of making a new one.
On every sync a moved due date or a new title updates the task, and work turned in on Classroom
marks that person's part done.
"""

from datetime import datetime, timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import services as S
from .config import get_settings
from .models import ClassroomLink, Project, Task, User, utcnow

SCOPES = ("https://www.googleapis.com/auth/classroom.courses.readonly",
          "https://www.googleapis.com/auth/classroom.coursework.me.readonly")
API = "https://classroom.googleapis.com/v1"
TOKENINFO = "https://oauth2.googleapis.com/tokeninfo"
# Google treats this older name as the same permission as classroom.coursework.me.readonly, and its
# consent screen settings show the older one, so a token may come back with either.
ALIASES = {SCOPES[1]: "https://www.googleapis.com/auth/classroom.student-submissions.me.readonly"}
MAX_COURSES = 40
PAST_DAYS = 7          # older deadlines than this aren't imported (but tasks already made still update)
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
        raise ClassroomError(401, "Google's sign-in for Classroom expired. Tap Sync again.")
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
        raise ClassroomError(401, "That Google sign-in wasn't made for Khotta")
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
    return {"available": bool(get_settings().google_client_id), "scopes": list(SCOPES), "aliases": ALIASES,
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

def _apply(db: Session, user: User, pid: int, course: dict, cw: dict, sub_state: str | None, now: datetime,
           counts: dict) -> None:
    due = due_of(cw)
    if cw.get("state", "PUBLISHED") != "PUBLISHED" or due is None or not cw.get("id"):
        return
    cid = str(cw["id"])[:64]
    title = (cw.get("title") or "Classroom assignment").strip()[:240]
    url = (cw.get("alternateLink") or "")[:500] or None
    t = db.scalar(select(Task).where(Task.project_id == pid, Task.source == "classroom", Task.external_id == cid))
    if t is None:
        if due < now - timedelta(days=PAST_DAYS):
            return
        desc = (cw.get("description") or "").strip()[:2000]
        t = S.create_task(db, user, pid, title, description=desc, due_at=due, assignee_ids=[user.id])
        t.source, t.external_id, t.external_url = "classroom", cid, url
        counts["added"] += 1
    else:
        changed = False
        if t.title != title:
            t.title, changed = title, True
        if t.due_at != due:
            t.due_at, changed = due, True
        if url and t.external_url != url:
            t.external_url = url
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


def sync(db: Session, user: User, token: str) -> dict:
    """Read the person's classes; import deadlines from the linked ones. Returns the courses for the picker."""
    check_token(token)
    courses = _all(f"{API}/courses", token, "courses", {"studentId": "me", "courseStates": "ACTIVE", "pageSize": 50},
                   limit=MAX_COURSES)
    links = _links(db, user)
    now = utcnow()
    counts = {"added": 0, "updated": 0, "done": 0}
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
    return {**counts, "courses": [course_out(db, user, c, links.get(c["id"])) for c in courses if c.get("id")]}
