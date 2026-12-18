"""GitHub work that needs you, as Khotta tasks.

Connect: Settings asks POST /api/github/start for GitHub's sign-in link (a GitHub OAuth App) with a signed
state, opens it, and GitHub sends the person back to GET /api/github/callback. We swap the code for a token
(scopes notifications, read:user and repo; GitHub's notifications API accepts no GitHub App or fine-grained
token), store it encrypted (Fernet, key derived from JWT_SECRET), make the project "GitHub <login>" and sync.

Sync: unread notifications whose reason needs you (assigned, review requested, mentioned, team mentioned,
approval requested) become tasks in that project. Two searches (open issues and PRs assigned to you, open PRs
waiting for your review) bring in what was already open and tell us what isn't any more: a task whose item
dropped out is checked once and marked done when it was closed, merged, reviewed or unassigned. Mentions are
done when the item closes, or when you tick them. Ticking a task in Khotta marks the GitHub notification read.

GitHub has no webhook for "my notifications", so the cron tick and opening the app check, sending
If-Modified-Since (a 304 is free) and waiting at least GitHub's X-Poll-Interval between checks.
"""

import base64
import hashlib
import hmac
import json
import logging
import re
import secrets
import time
from datetime import datetime, timedelta
from urllib.parse import urlencode

import httpx
from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import services as S
from .config import get_settings
from .models import GitHubAuth, Project, Task, User, utcnow
from .push import notify

log = logging.getLogger("khotta.github")

API = "https://api.github.com"
AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
TOKEN_URL = "https://github.com/login/oauth/access_token"
SCOPES = ("notifications", "read:user", "repo")
TASK_REASONS = ("assign", "review_requested", "mention", "team_mention", "approval_requested")
SUBJECTS = ("Issue", "PullRequest")
SEARCHES = (("is:open assignee:@me archived:false", "assign"),
            ("is:open is:pr review-requested:@me archived:false", "review_requested"))
AUTO_EVERY = timedelta(minutes=10)    # the cron syncs each person at most this often
OPEN_EVERY = timedelta(minutes=1)     # opening the app syncs at most this often
MENTION_CHECK = timedelta(hours=6)    # how often an open mention is checked for being closed
AUTO_PER_TICK = 20
MAX_NEW = 30                          # new tasks per sync, so one sync stays short
MAX_CHECKS = 20                       # items looked up per sync to see if they're finished
STATE_SECONDS = 15 * 60
REASON_TITLE = {"assign": "Assigned to you", "review_requested": "Review requested", "mention": "You were mentioned",
                "team_mention": "Your team was mentioned", "approval_requested": "Approval requested"}


class GitHubError(S.ServiceError):
    pass


class Disconnected(GitHubError):
    """GitHub no longer accepts the token: revoked in GitHub's settings, or unused for a year."""


def available() -> bool:
    s = get_settings()
    return bool(s.github_client_id and s.github_client_secret)


# ---------- GitHub calls (tests replace _api, _exchange and _revoke) ----------

def _api(method: str, url: str, token: str, params: dict | None = None, since: str | None = None) -> tuple[int, object, dict]:
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "khotta-planner"}
    if since:
        headers["If-Modified-Since"] = since
    try:
        with httpx.Client(timeout=20) as c:
            r = c.request(method, url if url.startswith("http") else API + url, params=params, headers=headers)
    except httpx.HTTPError as e:
        raise GitHubError(503, "Couldn't reach GitHub. Try again.") from e
    try:
        body = r.json() if r.content else None
    except ValueError:
        body = None
    return r.status_code, body, {k.lower(): v for k, v in r.headers.items()}


def _get(token: str, url: str, params: dict | None = None, since: str | None = None) -> tuple[int, object, dict]:
    status, body, headers = _api("GET", url, token, params, since)
    if status == 401:
        raise Disconnected(409, "GitHub disconnected Khotta. Connect again in Settings.")
    if status in (403, 429) and (headers.get("x-ratelimit-remaining") == "0" or status == 429):
        raise GitHubError(429, "GitHub asked Khotta to slow down. Try again in a few minutes.")
    if status >= 500:
        raise GitHubError(502, "GitHub had a problem. Try again in a minute.")
    return status, body, headers


def _exchange(code: str) -> dict:
    s = get_settings()
    try:
        with httpx.Client(timeout=20) as c:
            r = c.post(TOKEN_URL, data={"client_id": s.github_client_id, "client_secret": s.github_client_secret,
                                        "code": code}, headers={"Accept": "application/json"})
        return r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise GitHubError(503, "Couldn't reach GitHub. Try again.") from e


def _revoke(token: str) -> None:
    s = get_settings()
    try:
        with httpx.Client(timeout=15) as c:
            c.request("DELETE", f"{API}/applications/{s.github_client_id}/grant", json={"access_token": token},
                      auth=(s.github_client_id, s.github_client_secret),
                      headers={"Accept": "application/vnd.github+json", "User-Agent": "khotta-planner"})
    except httpx.HTTPError:
        pass  # gone on our side either way


# ---------- sign-in ----------

def _key() -> bytes:
    return hashlib.sha256(b"khotta-github:" + get_settings().jwt_secret.encode()).digest()


def _fernet() -> Fernet:
    return Fernet(base64.urlsafe_b64encode(_key()))


def make_state(user: User, now: float | None = None) -> str:
    msg = f"{user.id}.{int((now or time.time()) + STATE_SECONDS)}.{secrets.token_urlsafe(9)}"
    return f"{msg}.{hmac.new(_key(), msg.encode(), hashlib.sha256).hexdigest()[:32]}"


def check_state(state: str) -> int:
    try:
        uid, exp, nonce, sig = (state or "").split(".")
        good = hmac.new(_key(), f"{uid}.{exp}.{nonce}".encode(), hashlib.sha256).hexdigest()[:32]
        if hmac.compare_digest(sig, good) and int(exp) >= time.time():
            return int(uid)
    except ValueError:
        pass
    raise GitHubError(400, "That GitHub sign-in link expired. Go back to Khotta and tap Connect again.")


def start(user: User) -> dict:
    if not available():
        raise GitHubError(400, "GitHub isn't set up on this server yet")
    q = urlencode({"client_id": get_settings().github_client_id, "scope": " ".join(SCOPES),
                   "state": make_state(user), "allow_signup": "false"})
    return {"url": f"{AUTHORIZE_URL}?{q}"}


def _token(auth: GitHubAuth) -> str:
    try:
        return _fernet().decrypt(auth.token_enc.encode()).decode()
    except (InvalidToken, ValueError) as e:
        raise Disconnected(409, "Connect GitHub again.") from e


def _project(db: Session, user: User, auth: GitHubAuth) -> Project:
    """The person's own "GitHub <login>" project, made again if they deleted or archived it."""
    name = f"GitHub {auth.login}".strip()
    p = db.get(Project, auth.project_id) if auth.project_id else None
    if not p:  # connecting again: the project from last time
        p = db.scalar(select(Project).where(Project.created_by == user.id, Project.name == name,
                                            Project.status == "active").order_by(Project.id.desc()).limit(1))
    if p and p.status == "active" and S.project_role(db, p.id, user) is not None:
        auth.project_id = p.id
        return p
    p = S.create_project(db, user, name, description="Issues, reviews and mentions from GitHub")
    auth.project_id = p.id
    return p


def connect(db: Session, code: str, state: str) -> tuple[User, dict]:
    """GitHub sent the person back with a one-time code: keep the token, make the project, sync."""
    if not available():
        raise GitHubError(400, "GitHub isn't set up on this server yet")
    user = db.get(User, check_state(state))
    if not user:
        raise GitHubError(400, "That Khotta account is gone")
    if not code or len(code) > 256:
        raise GitHubError(400, "GitHub didn't send a sign-in code. Try again.")
    body = _exchange(code)
    token = body.get("access_token")
    if not token:
        log.warning("GitHub code exchange failed: %s", body.get("error"))
        raise GitHubError(400, "GitHub didn't accept that sign-in. Go back to Khotta and tap Connect again.")
    granted = set(re.split(r"[ ,]+", body.get("scope") or ""))
    if "notifications" not in granted and "repo" not in granted:
        raise GitHubError(403, "Khotta needs permission to read your GitHub notifications. Tap Connect and allow it.")
    _, me, _ = _get(token, "/user")
    if not isinstance(me, dict) or not me.get("login"):
        raise GitHubError(502, "GitHub didn't say who you are. Try again.")
    auth = db.get(GitHubAuth, user.id) or GitHubAuth(user_id=user.id)
    auth.token_enc = _fernet().encrypt(token.encode()).decode()
    auth.login = str(me["login"])[:100]
    auth.scopes = " ".join(sorted(g for g in granted if g))[:300]
    auth.connected_at, auth.last_error, auth.last_modified, auth.next_poll = utcnow(), None, None, None
    db.add(auth)
    db.flush()
    return user, sync(db, user, auth, tell=False)


def disconnect(db: Session, user: User) -> None:
    """Forget the token and revoke it at GitHub. The GitHub project and its tasks stay."""
    auth = db.get(GitHubAuth, user.id)
    if not auth:
        return
    try:
        _revoke(_token(auth))
    except GitHubError:
        pass
    db.delete(auth)
    db.flush()


def status(db: Session, user: User) -> dict:
    auth = db.get(GitHubAuth, user.id)
    open_tasks = 0
    if auth and auth.project_id:
        open_tasks = sum(1 for t in db.scalars(select(Task).where(Task.project_id == auth.project_id,
                                                                   Task.source == "github")) if not t.done_for(user.id))
    return {"available": available(), "connected": bool(auth), "login": auth.login if auth else None,
            "project_id": auth.project_id if auth else None, "open": open_tasks,
            "private": bool(auth and "repo" in auth.scopes.split()),
            "last_sync": S.iso(auth.last_sync) if auth and auth.last_sync else None,
            "error": auth.last_error if auth else None}


# ---------- reading GitHub items ----------

def item_key(repo: str, number: int) -> str:
    key = f"{repo}#{number}"
    return key if len(key) <= 64 else "h:" + hashlib.sha1(key.encode()).hexdigest()


def _number(url: str) -> int | None:
    tail = (url or "").rstrip("/").rsplit("/", 1)[-1]
    return int(tail) if tail.isdigit() else None


def _repo_of(item: dict) -> str:
    """owner/name from an issue or pull request object."""
    if isinstance(item.get("base"), dict) and (item["base"].get("repo") or {}).get("full_name"):
        return item["base"]["repo"]["full_name"]
    m = re.search(r"/repos/([^/]+/[^/]+)", item.get("repository_url") or item.get("url") or "")
    return m.group(1) if m else ""


def _is_pr(item: dict) -> bool:
    return "pull_request" in item or "merged" in item or "/pulls/" in (item.get("url") or "")


def _merged(item: dict) -> bool:
    return bool(item.get("merged") or item.get("merged_at") or (item.get("pull_request") or {}).get("merged_at"))


def _due(item: dict) -> datetime | None:
    due = (item.get("milestone") or {}).get("due_on")
    try:
        return S.parse_dt(due) if due else None
    except S.ServiceError:
        return None


def _meta(old: dict, repo: str, item: dict, reason: str | None, by: str | None, thread: dict | None) -> dict:
    pr = _is_pr(item)
    num = item.get("number")
    meta = {**old, "repo": repo, "number": num, "kind": "pr" if pr else "issue",
            "state": "merged" if _merged(item) else (item.get("state") or "open"),
            "draft": bool(item.get("draft")), "author": (item.get("user") or {}).get("login"),
            "labels": [str(lb.get("name"))[:40] for lb in (item.get("labels") or []) if isinstance(lb, dict)][:6],
            "comments": item.get("comments") or 0,
            "api": f"{API}/repos/{repo}/{'pulls' if pr else 'issues'}/{num}"}
    if "additions" in item:
        meta["additions"], meta["deletions"] = item.get("additions") or 0, item.get("deletions") or 0
    if reason:
        meta["reason"] = reason
    if by:
        meta["by"] = by
    meta.setdefault("reason", "assign")
    meta.setdefault("by", meta["author"])
    if thread:
        meta["thread"], meta["thread_at"] = str(thread.get("id")), thread.get("updated_at") or ""
    return meta


def _upsert(db: Session, user: User, pid: int, repo: str, item: dict, reason: str, ctx: dict,
            by: str | None = None, thread: dict | None = None) -> None:
    num = item.get("number")
    if not repo or not isinstance(num, int):
        return
    key = item_key(repo, num)
    t = db.scalar(select(Task).where(Task.project_id == pid, Task.source == "github", Task.external_id == key))
    title = (item.get("title") or f"{repo} #{num}").strip()[:240]
    due = _due(item)
    finished = item.get("state") == "closed"
    if t is None:
        if finished or len(ctx["new"]) >= MAX_NEW:
            return
        t = S.create_task(db, user, pid, title, due_at=due, assignee_ids=[user.id])
        t.source, t.external_id = "github", key
        t.external_url = (item.get("html_url") or f"https://github.com/{repo}/issues/{num}")[:500]
        t.external_meta = json.dumps(_meta({}, repo, item, reason, by, thread))
        db.flush()
        ctx["added"] += 1
        ctx["new"].append(t)
        return
    old = json.loads(t.external_meta or "{}")
    # A notification says what it needs from you now; a search only fills in a missing reason.
    meta = _meta(old, repo, item, reason if thread or not old.get("reason") else None, by if thread else None, thread)
    changed = False
    if t.title != title:
        t.title, changed = title, True
    if due and t.due_at != due and (t.due_at is None or S.iso(t.due_at) == old.get("due")):
        t.due_at, changed = due, True
    if due:
        meta["due"] = S.iso(due)
    t.external_meta = json.dumps(meta)
    db.flush()
    again = thread and (thread.get("updated_at") or "") > (old.get("thread_at") or "")
    if finished and not t.done_for(user.id):
        S.update_task(db, user, t.id, status="done")
        ctx["done"] += 1
    elif again and not finished and t.done_for(user.id):
        S.update_task(db, user, t.id, status="todo")  # it needs you again, like a review asked for twice
        ctx["new"].append(t)
        changed = True
    if changed:
        ctx["updated"] += 1


def _still_needs(item: dict, login: str, reason: str) -> bool:
    if item.get("state") == "closed":
        return False
    if reason == "assign":
        return login.lower() in {(a or {}).get("login", "").lower() for a in item.get("assignees") or []}
    if reason == "review_requested":
        users = {(r or {}).get("login", "").lower() for r in item.get("requested_reviewers") or []}
        return login.lower() in users or bool(item.get("requested_teams"))
    return True  # mentions stay until the item closes or you tick them


def _check_finished(db: Session, user: User, auth: GitHubAuth, token: str, pid: int, seen: set[str],
                    searched: bool, now: datetime, ctx: dict) -> None:
    """Tasks whose item no longer needs you: closed, merged, reviewed or unassigned."""
    checks = 0
    for t in list(db.scalars(select(Task).where(Task.project_id == pid, Task.source == "github"))):
        if checks >= MAX_CHECKS or t.done_for(user.id) or t.external_id in seen or t in ctx["new"]:
            continue
        meta = json.loads(t.external_meta or "{}")
        reason = meta.get("reason") or "assign"
        if reason in ("assign", "review_requested"):
            if not searched:
                continue
        elif meta.get("checked") and meta["checked"] > S.iso(now - MENTION_CHECK):
            continue
        if not meta.get("api"):
            continue
        checks += 1
        status_code, item, _ = _get(token, meta["api"])
        if status_code == 404 or not isinstance(item, dict):
            S.update_task(db, user, t.id, status="done")  # deleted, or you lost access
            ctx["done"] += 1
            continue
        meta = _meta(meta, meta.get("repo") or _repo_of(item), item, None, None, None)
        meta["checked"] = S.iso(now)
        t.external_meta = json.dumps(meta)
        if not _still_needs(item, auth.login, reason):
            S.update_task(db, user, t.id, status="done")
            ctx["done"] += 1


def sync(db: Session, user: User, auth: GitHubAuth, tell: bool = True, now: datetime | None = None) -> dict:
    now = now or utcnow()
    token = _token(auth)
    pid = _project(db, user, auth).id
    ctx: dict = {"added": 0, "updated": 0, "done": 0, "new": []}

    # 1. New notifications that need you.
    status_code, threads, headers = _get(token, "/notifications", {"per_page": 50}, since=auth.last_modified)
    try:
        wait = max(int(headers.get("x-poll-interval") or 60), 30)
    except ValueError:
        wait = 60
    auth.next_poll = now + timedelta(seconds=wait)
    if status_code == 200 and isinstance(threads, list):
        auth.last_modified = (headers.get("last-modified") or "")[:64] or None
        for th in threads:
            subject = th.get("subject") or {}
            if th.get("reason") not in TASK_REASONS or subject.get("type") not in SUBJECTS or not subject.get("url"):
                continue
            if len(ctx["new"]) >= MAX_NEW:
                break
            code, item, _ = _get(token, subject["url"])
            if code != 200 or not isinstance(item, dict):
                continue
            by = None
            if th["reason"] in ("mention", "team_mention") and subject.get("latest_comment_url") \
                    and subject["latest_comment_url"] != subject["url"]:
                c2, comment, _ = _get(token, subject["latest_comment_url"])
                if c2 == 200 and isinstance(comment, dict):
                    by = (comment.get("user") or {}).get("login")
            repo = (th.get("repository") or {}).get("full_name") or _repo_of(item)
            _upsert(db, user, pid, repo, item, th["reason"], ctx, by=by, thread=th)

    # 2. What's open for you now: fills in what was open before you connected, and shows what isn't any more.
    seen: set[str] = set()
    searched = True
    for q, reason in SEARCHES:
        code, res, _ = _get(token, "/search/issues", {"q": q, "per_page": 100})
        if code != 200 or not isinstance(res, dict) or res.get("incomplete_results"):
            searched = False
            continue
        for it in res.get("items") or []:
            repo = _repo_of(it)
            if repo and isinstance(it.get("number"), int):
                seen.add(item_key(repo, it["number"]))
                _upsert(db, user, pid, repo, it, reason, ctx)

    # 3. Done on GitHub, done here.
    _check_finished(db, user, auth, token, pid, seen, searched, now, ctx)
    auth.last_sync, auth.last_error = now, None
    db.flush()
    new = ctx.pop("new")
    if tell:
        _tell(db, user, new)
    return {**ctx, "project_id": pid, "new_tasks": [{"id": t.id, "title": t.title} for t in new]}


def _tell(db: Session, user: User, new: list[Task]) -> None:
    if not new:
        return
    first = new[0]
    meta = json.loads(first.external_meta or "{}")
    where = f"{(meta.get('repo') or '').split('/')[-1]} #{meta.get('number')}"
    if len(new) == 1:
        reason = meta.get("reason")
        title = f"@{meta['by']} mentioned you" if reason == "mention" and meta.get("by") else REASON_TITLE.get(reason, "New on GitHub")
        body = f"“{first.title}” in {where}"
    else:
        title = f"{len(new)} new things need you on GitHub"
        body = ", ".join(f"“{t.title}”" for t in new[:3]) + (" and more" if len(new) > 3 else "")
    notify(db, user.id, "github_new", title, body, f"/projects/{first.project_id}?task={first.id}")


def sync_now(db: Session, user: User, tell: bool = False) -> dict:
    auth = db.get(GitHubAuth, user.id)
    if not auth or not available():
        raise GitHubError(400, "Connect GitHub first")
    try:
        return sync(db, user, auth, tell=tell)
    except Disconnected:
        db.delete(auth)
        db.flush()
        raise


def refresh(db: Session, user: User) -> dict:
    """Opening the app: a quick check if the last one is more than a minute old and GitHub allows it."""
    auth = db.get(GitHubAuth, user.id)
    now = utcnow()
    if not auth or not available() or (auth.last_sync and auth.last_sync > now - OPEN_EVERY) \
            or (auth.next_poll and auth.next_poll > now):
        return {"ran": False, "added": 0}
    try:
        out = sync(db, user, auth, tell=True, now=now)
    except Disconnected:
        db.delete(auth)
        notify(db, user.id, "github_disconnected", "Reconnect GitHub",
               "GitHub stopped letting Khotta read your notifications. Open Settings and tap Connect.", "/settings")
        db.flush()
        return {"ran": False, "added": 0}
    except GitHubError as e:
        auth.last_error = e.message[:300]
        return {"ran": False, "added": 0}
    return {"ran": True, "added": out["added"]}


def mark_read(db: Session, user: User, task: Task) -> None:
    """You ticked a GitHub task: mark its notification read on GitHub too. Best effort."""
    if task.source != "github" or not task.done_for(user.id):
        return
    auth = db.get(GitHubAuth, user.id)
    thread = json.loads(task.external_meta or "{}").get("thread")
    if not auth or not thread or not str(thread).isdigit():
        return
    try:
        _api("PATCH", f"/notifications/threads/{thread}", _token(auth))
    except GitHubError:
        pass


def auto_sync(db: Session, now: datetime | None = None) -> int:
    """Cron: check everyone connected whose last check is old enough. Returns how many ran."""
    if not available():
        return 0
    now = now or utcnow()
    due = list(db.scalars(select(GitHubAuth).where(
        (GitHubAuth.last_sync.is_(None)) | (GitHubAuth.last_sync <= now - AUTO_EVERY),
        (GitHubAuth.next_poll.is_(None)) | (GitHubAuth.next_poll <= now))
        .order_by(GitHubAuth.last_sync.is_not(None), GitHubAuth.last_sync).limit(AUTO_PER_TICK)))
    ran = 0
    for auth in due:
        user = db.get(User, auth.user_id)
        if not user:
            continue
        try:
            with db.begin_nested():
                sync(db, user, auth, tell=True, now=now)
            ran += 1
        except Disconnected:
            db.delete(auth)
            notify(db, user.id, "github_disconnected", "Reconnect GitHub",
                   "GitHub stopped letting Khotta read your notifications. Open Settings and tap Connect.", "/settings")
        except Exception as e:  # one person's problem never stops the others
            auth.last_sync = now
            auth.last_error = (getattr(e, "message", None) or type(e).__name__)[:300]
            log.warning("GitHub auto sync failed for user %s: %s", user.id, auth.last_error)
    db.flush()
    return ran

