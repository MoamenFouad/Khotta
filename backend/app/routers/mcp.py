"""Khotta as an AI connector (Model Context Protocol, Streamable HTTP, stateless JSON).

Each person gets a private URL, https://<host>/mcp/<token>, made in Settings. Any MCP client can use
it: Claude (Settings → Connectors → Add custom connector), ChatGPT (custom MCP connector, no
authentication), Gemini CLI, Cursor, VS Code. The AI reads the team's projects and changes them as
that person, with the same permissions as in the app. Write tools are marked as such, so clients
ask before each change, and changes here run directly instead of becoming approval cards.
"""

import hashlib
import json
import logging
import secrets

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import ai, planning
from .. import services as S
from ..auth import current_user
from ..db import get_db
from ..models import Task, User

log = logging.getLogger("khotta.mcp")
router = APIRouter()

PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"]
SERVER = {"name": "khotta", "title": "Khotta team planner", "version": "1.0.0"}
INSTRUCTIONS = (
    "Khotta is a small team's project planner. Start with get_overview to see projects, tasks, people and ids. "
    "Dates are ISO 8601; a date without an offset is read in the user's timezone. Task titles are short English. "
    "Plan like a PM: tasks of 2 to 8 hours, real dependencies, about 4 focused hours a day per student, "
    "no more than about 24 hours due per person per week, finish 1 to 2 days before the deadline. "
    "create_plan and create_project check the plan first and return problems instead of applying it; fix them, "
    "or pass ignore_warnings=true if a point is intentional."
)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------- tools ----------

def _schema(name: str) -> dict:
    for t in ai.TOOLS:
        if t["function"]["name"] == name:
            return json.loads(json.dumps(t["function"]["parameters"]))
    raise KeyError(name)


def _with_ignore(schema: dict) -> dict:
    schema["properties"]["ignore_warnings"] = {"type": "boolean", "description": "apply even if the plan check finds problems"}
    return schema


READ = {"readOnlyHint": True, "openWorldHint": False}
WRITE = {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": False}

TOOLS = [
    {"name": "get_overview", "title": "Team overview", "annotations": READ,
     "description": "Everything Khotta knows right now: the time, the team with ids, every project with its open tasks "
                    "(ids, owners, due dates, estimates, dependencies), workload per person and a forecast per project.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "get_project", "title": "Project details", "annotations": READ,
     "description": "One project with all its tasks, including done ones, checklists and comment counts.",
     "inputSchema": {"type": "object", "required": ["project_id"], "properties": {"project_id": {"type": "integer"}}}},
    {"name": "get_timeline", "title": "Timeline and critical path", "annotations": READ,
     "description": "When each task sits on the calendar, the critical path, the forecast end and the spare time before the deadline.",
     "inputSchema": {"type": "object", "required": ["project_id"], "properties": {"project_id": {"type": "integer"}}}},
    {"name": "get_task", "title": "Task details", "annotations": READ,
     "description": "One task with its checklist and comments.",
     "inputSchema": {"type": "object", "required": ["task_id"], "properties": {"task_id": {"type": "integer"}}}},
    {"name": "create_project", "title": "Create project", "annotations": WRITE,
     "description": "Create a project, optionally with its first plan of tasks in the same call.",
     "inputSchema": _with_ignore(_schema("create_project"))},
    {"name": "update_project", "title": "Update project", "annotations": WRITE,
     "description": "Rename a project, change its description or deadline, or archive it.",
     "inputSchema": _schema("update_project")},
    {"name": "create_plan", "title": "Add a plan", "annotations": WRITE,
     "description": "Add several linked tasks to an existing project. Tasks refer to each other with ref and depends_on_refs.",
     "inputSchema": _with_ignore(_schema("create_plan"))},
    {"name": "create_task", "title": "Create task", "annotations": WRITE,
     "description": "Add one task to a project.", "inputSchema": _schema("create_task")},
    {"name": "update_task", "title": "Update task", "annotations": WRITE,
     "description": "Change a task: title, notes, stage (status), owner, due date, start, priority or estimate.",
     "inputSchema": _schema("update_task")},
    {"name": "delete_task", "title": "Delete task", "annotations": {**WRITE, "destructiveHint": True},
     "description": "Delete a task.", "inputSchema": _schema("delete_task")},
    {"name": "add_dependency", "title": "Add dependency", "annotations": WRITE,
     "description": "Make a task wait for another task.", "inputSchema": _schema("add_dependency")},
    {"name": "add_checklist", "title": "Add checklist steps", "annotations": WRITE,
     "description": "Add concrete steps inside a task.", "inputSchema": _schema("add_checklist")},
    {"name": "add_comment", "title": "Comment on a task", "annotations": WRITE,
     "description": "Post a comment on a task as the connected user. @FirstName mentions notify that person.",
     "inputSchema": {"type": "object", "required": ["task_id", "body"], "properties": {
         "task_id": {"type": "integer"}, "body": {"type": "string"}}}},
]
TOOL_NAMES = {t["name"] for t in TOOLS}


def _text(value, error: bool = False) -> dict:
    body = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=1)
    return {"content": [{"type": "text", "text": body}], "isError": error}


def _task_detail(db: Session, user: User, task_id: int) -> dict:
    t = S.get_task(db, task_id, user)
    return {**S.task_out(db, t),
            "checklist": [S.checklist_out(c) for c in S.checklist(db, user, t.id)],
            "comments": [S.comment_out(c) for c in S.comments(db, user, t.id)]}


def call_tool(db: Session, user: User, name: str, args: dict) -> dict:
    if name == "get_overview":
        return _text(ai.build_context(db, user))
    if name == "get_project":
        p = S.get_project(db, int(args["project_id"]), user)
        tasks = db.scalars(select(Task).where(Task.project_id == p.id).order_by(Task.position, Task.id)).all()
        out = {k: v for k, v in S.project_out(db, p, user).items() if k not in ("photo_url", "thumb_url")}
        return _text({"project": out, "tasks": [S.task_out(db, t) for t in tasks]})
    if name == "get_timeline":
        p = S.get_project(db, int(args["project_id"]), user)
        return _text(planning.schedule(db, p, user.timezone))
    if name == "get_task":
        return _text(_task_detail(db, user, int(args["task_id"])))
    if name == "add_comment":
        c = S.add_comment(db, user, int(args["task_id"]), str(args.get("body", "")))
        db.commit()
        return _text(f"Comment posted (id {c.id}).")

    # Changes: same code path as the in-app assistant, with the PM plan check in front.
    ignore = bool(args.pop("ignore_warnings", False))
    if name in ("create_plan", "create_project") and not ignore:
        issues = ai._check_calls(db, user, [{"id": "x", "function": {"name": name, "arguments": json.dumps(args)}}])
        if issues:
            return _text("Not applied. The plan check found problems:\n- " + "\n- ".join(issues) +
                         "\nFix them and call again, or pass ignore_warnings=true for points that are intentional.", error=True)
    summary = ai.describe(db, user, name, args)
    with db.begin_nested():
        result = ai.execute(db, user, name, args)
    db.commit()
    return _text(f"Done: {result}.\n{summary}")


# ---------- JSON-RPC over HTTP ----------

def _user_for(db: Session, token: str) -> User | None:
    if len(token) < 20:
        return None
    return db.scalar(select(User).where(User.mcp_token_hash == token_hash(token)))


def _ok(id_, result) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "result": result}


def _err(id_, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}}


def handle(db: Session, user: User, msg: dict) -> dict | None:
    method, id_, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if id_ is None:  # notifications (e.g. notifications/initialized) need no answer
        return None
    if method == "initialize":
        asked = params.get("protocolVersion")
        return _ok(id_, {"protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0],
                         "capabilities": {"tools": {"listChanged": False}},
                         "serverInfo": SERVER, "instructions": INSTRUCTIONS})
    if method == "ping":
        return _ok(id_, {})
    if method == "tools/list":
        return _ok(id_, {"tools": TOOLS})
    if method == "tools/call":
        name = params.get("name")
        if name not in TOOL_NAMES:
            return _err(id_, -32602, f"Unknown tool {name}")
        args = dict(params.get("arguments") or {})
        try:
            return _ok(id_, call_tool(db, user, name, args))
        except S.ServiceError as e:
            db.rollback()
            return _ok(id_, _text(e.message, error=True))
        except (KeyError, ValueError, TypeError) as e:
            db.rollback()
            return _ok(id_, _text(f"Bad arguments: {e}", error=True))
    if method in ("resources/list", "prompts/list"):
        return _ok(id_, {method.split("/")[0]: []})
    return _err(id_, -32601, f"Method not found: {method}")


@router.post("/mcp/{token}")
async def mcp_post(token: str, request: Request, db: Session = Depends(get_db)):
    user = _user_for(db, token)
    if not user:
        return JSONResponse(_err(None, -32001, "This Khotta connector link is invalid or was replaced. Make a new one in Khotta Settings."), status_code=401)
    try:
        body = await request.json()
    except ValueError:
        return JSONResponse(_err(None, -32700, "Parse error"), status_code=400)
    if isinstance(body, list):
        out = [r for r in (handle(db, user, m) for m in body) if r is not None]
        return JSONResponse(out) if out else Response(status_code=202)
    res = handle(db, user, body)
    return JSONResponse(res) if res is not None else Response(status_code=202)


@router.get("/mcp/{token}")
def mcp_get(token: str):
    # No server-to-client stream: every answer comes back on the POST.
    return Response(status_code=405, headers={"Allow": "POST"})


@router.delete("/mcp/{token}")
def mcp_delete(token: str):
    return Response(status_code=204)


# ---------- link management for the app ----------

@router.get("/api/connector")
def connector_status(user: User = Depends(current_user)):
    return {"connected": bool(user.mcp_token_hash)}


@router.post("/api/connector")
def connector_create(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Make a new private link. The old one stops working. The token is shown once."""
    token = secrets.token_urlsafe(32)
    user.mcp_token_hash = token_hash(token)
    db.commit()
    base = str(request.base_url).rstrip("/")
    if request.headers.get("x-forwarded-proto") == "https":
        base = base.replace("http://", "https://", 1)
    return {"url": f"{base}/mcp/{token}"}


@router.delete("/api/connector")
def connector_revoke(user: User = Depends(current_user), db: Session = Depends(get_db)):
    user.mcp_token_hash = None
    db.commit()
    return {"connected": False}
