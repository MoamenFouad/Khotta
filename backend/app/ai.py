"""The voice assistant: Egyptian Arabic speech -> text -> plan -> actions.

Works with any OpenAI-compatible provider. Defaults to Groq's free tier
(Whisper large v3 for speech, gpt-oss-120b for reasoning and tool calls).
"""

import json
import re
import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import architect as A
from . import claude as C
from . import files as F
from . import github as GH
from . import planning as P
from . import services as S
from .config import get_settings
from .models import ChatAttachment, ChatMessage, PendingAction, Project, Task, User, utcnow

log = logging.getLogger("khotta.ai")

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
PRIORITY_LABEL = {"low": "Low", "medium": "Medium", "high": "High", "urgent": "Urgent"}


class AIError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------- provider calls ----------

def _headers() -> dict:
    key = get_settings().ai_api_key
    if not key:
        raise AIError(503, "The assistant isn't connected yet: add AI_API_KEY to the server settings")
    return {"Authorization": f"Bearer {key}"}


def _raise_for(resp: httpx.Response):
    if resp.status_code == 429:
        raise AIError(429, "The assistant hit the free-tier limit for now. Try again in a minute.")
    if resp.status_code >= 400:
        log.warning("AI provider error %s: %s", resp.status_code, resp.text[:500])
        raise AIError(502, "The assistant didn't answer. Try again.")


def transcribe(audio: bytes, filename: str, content_type: str, hint: str = "", fast: bool = False) -> str:
    s = get_settings()
    files = {"file": (filename or "voice.m4a", audio, content_type or "audio/mp4")}
    model = s.ai_stt_fast_model if fast else s.ai_stt_model
    data = {"model": model, "language": "ar", "response_format": "json", "temperature": "0"}
    if hint:
        data["prompt"] = hint[:800]
    with httpx.Client(timeout=60) as c:
        r = c.post(f"{s.ai_base_url}/audio/transcriptions", headers=_headers(), files=files, data=data)
    _raise_for(r)
    return (r.json().get("text") or "").strip()


def _chat_completion(messages: list[dict], tools: list[dict] | None, smart: bool = False) -> dict:
    """One model call. Claude when its key is set (Groq as the backup), otherwise Groq."""
    if C.enabled():
        try:
            return C.complete(messages, tools, smart=smart)
        except C.ClaudeError as e:
            if not get_settings().ai_api_key or e.status == 400:
                raise AIError(e.status, e.message) from e
            log.warning("Claude failed (%s), answering with Groq", e.status)
    return _groq_completion(messages, tools)


def _design_completion(messages: list[dict]) -> dict:
    """The planner's call: forced to return a design, with more thinking; falls back to a second model on rate limits."""
    tools = [A.DESIGN_TOOL]
    if C.enabled():
        try:
            return C.complete(messages, tools, smart=True, force="submit_project_design")
        except C.ClaudeError as e:
            if not get_settings().ai_api_key:
                raise AIError(e.status, e.message) from e
    s = get_settings()
    last: httpx.Response | None = None
    for model in (s.ai_plan_model, s.ai_plan_fallback_model):
        body = {"model": model, "messages": messages, "temperature": 0.4, "tools": tools,
                "tool_choice": {"type": "function", "function": {"name": "submit_project_design"}}}
        if model.startswith("openai/gpt-oss"):
            body["reasoning_effort"] = "high"
        with httpx.Client(timeout=150) as c:
            last = c.post(f"{s.ai_base_url}/chat/completions", headers=_headers(), json=body)
        if last.status_code == 429:
            log.info("Planner model %s is rate limited, trying the next one", model)
            continue
        if last.status_code >= 400:
            log.warning("Planner model %s failed: %s", model, last.text[:300])
            continue
        return last.json()["choices"][0]["message"]
    if last is not None and last.status_code == 429:
        raise AIError(429, "The planner hit the free-tier limit. Wait a minute and ask again.")
    raise AIError(502, "The planner didn't answer. Try again.")


def plan_project(db: Session, user: User, args: dict, notes: list[dict]) -> tuple[list[dict], str]:
    """Design and schedule a project. Returns (one synthetic tool call to approve, reply text)."""
    project = None
    if args.get("project_id"):
        project = S.get_project(db, int(args["project_id"]), user)
    member_ids = [int(m) for m in args.get("member_ids") or [] if str(m).isdigit()]
    members, existing = A.team_for(db, user, project, member_ids)
    deadline = project.deadline if project and project.deadline else None
    if args.get("deadline"):
        try:
            deadline = S.parse_dt(_dt(args["deadline"], user.timezone))
        except (ValueError, TypeError):
            pass
    names = _names(db, user)
    skills = []
    for uid in members:
        done = db.scalars(select(Task.title).where(S.assigned_to(uid), Task.status == "done")
                          .order_by(Task.completed_at.desc()).limit(3)).all()
        if done:
            skills.append(f"{names.get(uid, uid)}: {', '.join(done)}")
    material = "\n\n".join(n["content"] for n in notes)[:14000]
    deadline_text = deadline.replace(tzinfo=ZoneInfo("UTC")).astimezone(ZoneInfo(user.timezone)).strftime("%A %-d %B %Y, %H:%M") if deadline else ""
    messages = A.design_prompt_for(user, members, existing, deadline_text, str(args.get("idea") or ""),
                                   str(args.get("constraints") or ""), material, "; ".join(skills))
    design = A.parse_design(_design_completion(messages))
    try:
        hpd = float(args.get("hours_per_day") or A_DEFAULT_HOURS)
    except (TypeError, ValueError):
        hpd = A_DEFAULT_HOURS
    sched = A.schedule(design["tasks"], members, existing, user.timezone, deadline, max(1.0, min(10.0, hpd)))
    brief = A.brief_markdown(design, sched, members)
    tasks = [{"ref": t["ref"], "title": t["title"], "assignee_id": t["assignee_id"],
              **({"assignee_ids": t["assignee_ids"]} if len(t.get("assignee_ids") or []) > 1 else {}),
              "start_at": S.iso(t["start_at"]), "due_at": S.iso(t["due_at"]), "estimate_hours": t["estimate_hours"],
              "priority": t["priority"], "depends_on_refs": t["depends_on_refs"], "checklist": t["checklist"]}
             for t in sched["tasks"]]
    if project:
        tool, call_args = "create_plan", {"project_id": project.id, "tasks": tasks, "brief": brief}
    else:
        tool, call_args = "create_project", {
            "name": str(args.get("name") or design.get("name") or "New project")[:160],
            "description": str(design.get("goal") or "")[:400],
            "deadline": S.iso(deadline), "member_ids": [m for m in members if m != user.id],
            "tasks": tasks, "brief": brief}
    call = {"id": "plan_project", "type": "function", "function": {"name": tool, "arguments": json.dumps(call_args, ensure_ascii=False)}}
    return [call], A.reply_text(design, sched, members, deadline, user.timezone, user.ai_language or "en")


A_DEFAULT_HOURS = 4.0


def brain() -> str:
    s = get_settings()
    if C.enabled():
        return f"Claude ({s.anthropic_fast_model} for quick replies, {s.anthropic_smart_model} for planning)"
    return f"Groq {s.ai_chat_model}"


_PLANNING = re.compile(r"plan|خط[ةه]|قسم|split|divide|schedule|جدول|مشروع|project|deadline|ديدلاين|sprint|rebalance|وزع", re.I)


def needs_planning(text: str, has_material: bool) -> bool:
    """Send big jobs to the stronger model: files, repos, long requests, or planning words."""
    return has_material or len(text) > 220 or bool(_PLANNING.search(text))


def _groq_completion(messages: list[dict], tools: list[dict] | None) -> dict:
    s = get_settings()
    body: dict = {"model": s.ai_chat_model, "messages": messages, "temperature": 0.3}
    if tools:
        body["tools"] = tools
        body["tool_choice"] = "auto"
    if s.ai_chat_model.startswith("openai/gpt-oss"):
        body["reasoning_effort"] = "medium"
    with httpx.Client(timeout=90) as c:
        r = c.post(f"{s.ai_base_url}/chat/completions", headers=_headers(), json=body)
    _raise_for(r)
    return r.json()["choices"][0]["message"]


# ---------- tools ----------

_task_fields = {
    "title": {"type": "string"},
    "description": {"type": "string"},
    "assignee_id": {"type": ["integer", "null"], "description": "user id from the team list, for one person"},
    "assignee_ids": {"type": ["array", "null"], "items": {"type": "integer"},
                     "description": "several people sharing the task (user ids). Replaces everyone currently on it."},
    "assign_all": {"type": "boolean", "description": "put everyone in the project on this task"},
    "for_everyone": {"type": "boolean", "description": "admins only, with status done: close a shared task for everyone, not just the user's part"},
    "due_at": {"type": ["string", "null"], "description": "ISO 8601 with the user's UTC offset, e.g. 2026-12-07T18:00:00+02:00"},
    "priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]},
    "estimate_hours": {"type": ["number", "null"], "description": "focused hours of work, 2 to 8 is a good task size"},
    "start_at": {"type": ["string", "null"], "description": "planned start, ISO 8601 with offset"},
}

_plan_item = {"type": "object", "required": ["ref", "title"], "properties": {
    "ref": {"type": "string"},
    **_task_fields,
    "depends_on_refs": {"type": "array", "items": {"type": "string"}},
    "depends_on": {"type": "array", "items": {"type": "integer"}, "description": "ids of existing tasks"},
    "checklist": {"type": "array", "items": {"type": "string"}, "description": "2 to 6 concrete steps inside the task"},
}}

# Tools that only read. They run right away and their result goes back to the model;
# they never become approval cards.
READ_TOOLS = {"read_github_repo"}

TOOLS = [
    {"type": "function", "function": {
        "name": "plan_project",
        "description": "Design and schedule a whole project from an idea: goal, scope, architecture, risks, tasks with "
                       "estimates and dependencies, owners balanced across the team, and dates that fit the deadline. "
                       "Use it whenever the user describes a new project or asks to plan a project (or a big part of one) "
                       "from scratch, including from an attached file or repo. Don't write the tasks yourself.",
        "parameters": {"type": "object", "required": ["idea"], "properties": {
            "idea": {"type": "string", "description": "everything the user said about the project, in detailed English: "
                                                      "what it is, features, tech, deliverables, who does what"},
            "name": {"type": "string"},
            "deadline": {"type": ["string", "null"], "description": "ISO 8601 with offset"},
            "member_ids": {"type": "array", "items": {"type": "integer"}, "description": "teammates in the project, besides the user"},
            "project_id": {"type": ["integer", "null"], "description": "set to plan inside an existing project"},
            "constraints": {"type": "string", "description": "e.g. exams, busy days, required tech"},
            "hours_per_day": {"type": ["number", "null"], "description": "focused hours each person can give per day; default 4"},
        }}}},
    {"type": "function", "function": {
        "name": "read_github_repo",
        "description": "Read a public GitHub repository: description, languages, file tree, README and open issues. "
                       "Use it when the user mentions a repo you haven't been given yet.",
        "parameters": {"type": "object", "required": ["repo"], "properties": {
            "repo": {"type": "string", "description": "a github.com link or owner/repo"}}}}},
    {"type": "function", "function": {
        "name": "create_task",
        "description": "Create one task in a project.",
        "parameters": {"type": "object", "required": ["project_id", "title"], "properties": {
            "project_id": {"type": "integer"},
            **_task_fields,
            "status": {"type": "string", "enum": ["backlog", "todo", "in_progress", "review", "done"]},
            "depends_on": {"type": "array", "items": {"type": "integer"}, "description": "ids of existing tasks that must finish first"},
        }}}},
    {"type": "function", "function": {
        "name": "create_plan",
        "description": "Create several tasks at once (a plan) for one project, with dependencies between them. "
                       "Use this when breaking work down. Give each task a short ref like 't1' and use refs in depends_on_refs.",
        "parameters": {"type": "object", "required": ["project_id", "tasks"], "properties": {
            "project_id": {"type": "integer"},
            "tasks": {"type": "array", "items": _plan_item},
        }}}},
    {"type": "function", "function": {
        "name": "update_task",
        "description": "Change a task: move it in the pipeline (status), reassign, reschedule, rename, change priority.",
        "parameters": {"type": "object", "required": ["task_id"], "properties": {
            "task_id": {"type": "integer"},
            **_task_fields,
            "status": {"type": "string", "enum": ["backlog", "todo", "in_progress", "review", "done"]},
        }}}},
    {"type": "function", "function": {
        "name": "delete_task",
        "description": "Delete a task. Only when the user clearly asks to delete or cancel it.",
        "parameters": {"type": "object", "required": ["task_id"], "properties": {"task_id": {"type": "integer"}}}}},
    {"type": "function", "function": {
        "name": "add_checklist",
        "description": "Add concrete steps (a checklist) inside an existing task.",
        "parameters": {"type": "object", "required": ["task_id", "items"], "properties": {
            "task_id": {"type": "integer"}, "items": {"type": "array", "items": {"type": "string"}}}}}},
    {"type": "function", "function": {
        "name": "add_dependency",
        "description": "Make task_id wait until depends_on_id is done.",
        "parameters": {"type": "object", "required": ["task_id", "depends_on_id"], "properties": {
            "task_id": {"type": "integer"}, "depends_on_id": {"type": "integer"}}}}},
    {"type": "function", "function": {
        "name": "create_project",
        "description": "Create a new project. The current user becomes its admin.",
        "parameters": {"type": "object", "required": ["name"], "properties": {
            "name": {"type": "string"},
            "description": {"type": "string"},
            "deadline": {"type": ["string", "null"], "description": "ISO 8601 with offset"},
            "member_ids": {"type": "array", "items": {"type": "integer"}},
            "tasks": {"type": "array", "description": "Optional first plan for the new project, same shape as create_plan tasks. "
                      "Use this to create a project and its tasks in one step.",
                      "items": _plan_item},
        }}}},
    {"type": "function", "function": {
        "name": "update_project",
        "description": "Rename a project, change its deadline or description, or archive it (status=archived).",
        "parameters": {"type": "object", "required": ["project_id"], "properties": {
            "project_id": {"type": "integer"},
            "name": {"type": "string"},
            "description": {"type": "string"},
            "deadline": {"type": ["string", "null"]},
            "status": {"type": "string", "enum": ["active", "archived"]},
        }}}},
]


def _dt(value, tz: str):
    """Model dates: ISO with offset preferred; a bare local time is read in the user's zone."""
    if value in (None, ""):
        return None
    try:
        d = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError as e:
        raise S.ServiceError(400, f"Couldn't read the date: {value}") from e
    if d.tzinfo is None:
        if len(str(value)) <= 10:  # date only -> end of that day
            d = d.replace(hour=23, minute=59)
        d = d.replace(tzinfo=ZoneInfo(tz))
    return d


def _names(db: Session, user: User) -> dict[int, str]:
    wid = S.workspace_id_for(db, user)
    return {u.id: u.name for u in S.workspace_users(db, wid)}


def _when(value, tz: str) -> str:
    d = _dt(value, tz)
    if not d:
        return "no due date"
    d = d.astimezone(ZoneInfo(tz))
    h = d.hour % 12 or 12
    return f"{WEEKDAYS[d.weekday()]} {d.strftime('%b')} {d.day}, {h}:{d.minute:02d} {'AM' if d.hour < 12 else 'PM'}"


def describe(db: Session, user: User, tool: str, args: dict) -> str:
    """Human-readable line for an approval card."""
    names = _names(db, user)
    who = lambda uid: names.get(uid, "unassigned") if uid else "unassigned"  # noqa: E731

    def people(a: dict) -> str:
        if a.get("assign_all") or a.get("assignee_ids") == "all":
            return "everyone"
        ids = a.get("assignee_ids")
        if ids:
            return ", ".join(who(i).split()[0] for i in ids)
        return who(a.get("assignee_id"))
    proj = lambda pid: (db.get(Project, pid).name if pid and db.get(Project, pid) else f"#{pid}")  # noqa: E731
    task = lambda tid: (db.get(Task, tid).title if tid and db.get(Task, tid) else f"#{tid}")  # noqa: E731
    tz = user.timezone
    if tool == "create_task":
        return f"New task in {proj(args.get('project_id'))}: “{args.get('title')}” → {people(args)}, {_when(args.get('due_at'), tz)}"
    def plan_lines(items):
        out = []
        for t in items or []:
            dep = f" (after {', '.join(t.get('depends_on_refs') or [])})" if t.get("depends_on_refs") else ""
            est = f", {t['estimate_hours']:g}h" if t.get("estimate_hours") else ""
            steps = f" · {len(t['checklist'])} steps" if t.get("checklist") else ""
            out.append(f"• [{t.get('ref')}] {t.get('title')} → {people(t)}, {_when(t.get('due_at'), tz)}{est}{dep}{steps}")
        return out

    if tool == "create_plan":
        n = len(args.get("tasks", []))
        return "\n".join([f"Plan for {proj(args.get('project_id'))} ({n} task{'s' if n != 1 else ''}):",
                          *plan_lines(args.get("tasks"))])
    if tool == "update_task":
        changes = []
        if "status" in args:
            changes.append(f"move to {S.STATUS_LABEL.get(args['status'], args['status'])}")
        if args.get("assign_all") or "assignee_ids" in args or "assignee_id" in args:
            changes.append(f"assign to {people(args)}")
        if "due_at" in args:
            changes.append(f"due {_when(args['due_at'], tz)}")
        if "priority" in args:
            changes.append(f"priority {PRIORITY_LABEL.get(args['priority'], args['priority'])}")
        if "title" in args:
            changes.append(f"rename to “{args['title']}”")
        return f"“{task(args.get('task_id'))}”: " + (", ".join(changes) or "edit")
    if tool == "delete_task":
        return f"Delete “{task(args.get('task_id'))}”"
    if tool == "add_dependency":
        return f"“{task(args.get('task_id'))}” waits for “{task(args.get('depends_on_id'))}”"
    if tool == "add_checklist":
        steps = args.get("items") or []
        return "\n".join([f"Steps for “{task(args.get('task_id'))}”:", *[f"☐ {x}" for x in steps]])
    if tool == "create_project":
        members = ", ".join(who(i) for i in args.get("member_ids") or []) or "just you"
        head = f"New project “{args.get('name')}” with {members}, deadline {_when(args.get('deadline'), tz)}"
        items = args.get("tasks") or []
        if items:
            head += f", and {len(items)} task{'s' if len(items) != 1 else ''}:"
        return "\n".join([head, *plan_lines(items)])
    if tool == "update_project":
        changes = []
        if "name" in args:
            changes.append(f"rename to “{args['name']}”")
        if "deadline" in args:
            changes.append(f"deadline {_when(args['deadline'], tz)}")
        if args.get("status") == "archived":
            changes.append("archive")
        return f"{proj(args.get('project_id'))}: " + (", ".join(changes) or "edit")
    return tool


_TASK_KEYS = ("title", "description", "assignee_id", "assignee_ids", "assign_all", "for_everyone", "due_at", "priority",
              "estimate_hours", "status", "start_at")


def _create_plan(db: Session, user: User, pid: int, items: list[dict], tz: str) -> list[int]:
    refs: dict[str, int] = {}
    for item in items:
        kw = {k: item[k] for k in _TASK_KEYS if k in item and item[k] is not None and k != "for_everyone"}
        kw["due_at"] = _dt(item.get("due_at"), tz)
        kw["start_at"] = _dt(item.get("start_at"), tz)
        t = S.create_task(db, user, pid, depends_on=item.get("depends_on") or [], **kw)
        if item.get("checklist"):
            S.add_checklist_items(db, user, t.id, [str(x) for x in item["checklist"]][:12])
        refs[str(item.get("ref") or t.id)] = t.id
    for item in items:
        for r in item.get("depends_on_refs") or []:
            if r in refs and str(item.get("ref")) in refs:
                S.add_dependency(db, user, refs[str(item["ref"])], refs[r])
    return list(refs.values())


def execute(db: Session, user: User, tool: str, args: dict) -> str:
    """Run one tool through the same services the UI uses. Returns a short result string."""
    tz = user.timezone
    if tool == "create_task":
        kw = {k: args[k] for k in _TASK_KEYS if k in args and args[k] is not None and k != "for_everyone"}
        kw["due_at"] = _dt(args.get("due_at"), tz)
        kw["start_at"] = _dt(args.get("start_at"), tz)
        t = S.create_task(db, user, int(args["project_id"]), depends_on=args.get("depends_on") or [], **kw)
        return f"created task #{t.id}"
    if tool == "create_plan":
        if args.get("brief"):
            proj = S.get_project(db, int(args["project_id"]), user)
            proj.brief = ((proj.brief + "\n\n") if proj.brief else "") + str(args["brief"])[:20000]
        ids = _create_plan(db, user, int(args["project_id"]), args.get("tasks") or [], tz)
        return f"created tasks {ids}"
    if tool == "update_task":
        fields = {k: args[k] for k in _TASK_KEYS if k in args}
        for key in ("due_at", "start_at"):
            if key in fields:
                fields[key] = _dt(fields[key], tz)
        t = S.update_task(db, user, int(args["task_id"]), **fields)
        return f"updated task #{t.id}"
    if tool == "delete_task":
        S.delete_task(db, user, int(args["task_id"]))
        return "deleted"
    if tool == "add_dependency":
        S.add_dependency(db, user, int(args["task_id"]), int(args["depends_on_id"]))
        return "dependency added"
    if tool == "add_checklist":
        items = S.add_checklist_items(db, user, int(args["task_id"]), [str(x) for x in args.get("items") or []][:12])
        return f"added {len(items)} steps"
    if tool == "create_project":
        p = S.create_project(db, user, args.get("name", ""), args.get("description", ""),
                             _dt(args.get("deadline"), tz), None, args.get("member_ids") or [])
        if args.get("brief"):
            p.brief = str(args["brief"])[:20000]
        if args.get("tasks"):
            ids = _create_plan(db, user, p.id, args["tasks"], tz)
            return f"created project #{p.id} with tasks {ids}"
        return f"created project #{p.id}"
    if tool == "update_project":
        fields = {k: args[k] for k in ("name", "description", "deadline", "status") if k in args}
        if "deadline" in fields:
            fields["deadline"] = _dt(fields["deadline"], tz)
        p = S.update_project(db, user, int(args["project_id"]), **fields)
        return f"updated project #{p.id}"
    raise S.ServiceError(400, f"Unknown action {tool}")


# ---------- context ----------

def build_context(db: Session, user: User, only_project: int | None = None) -> str:
    tz = ZoneInfo(user.timezone)
    now_local = datetime.now(tz)
    names = _names(db, user)
    if only_project is not None:  # a group chat: only this project's people and tasks
        proj = db.get(Project, only_project)
        member_ids = {m.user_id for m in proj.members} if proj else set()
        names = {i: n for i, n in names.items() if i in member_ids}
    local = lambda d: d.replace(tzinfo=ZoneInfo("UTC")).astimezone(tz).strftime("%a %d %b %H:%M")  # noqa: E731
    lines = [
        f"Now: {now_local.isoformat(timespec='minutes')} ({now_local.strftime('%A')}), timezone {user.timezone}.",
        f"You are talking to: {user.name} (user id {user.id}).",
        "Team: " + ", ".join(f"{n} (id {i})" for i, n in names.items()),
        "",
        "Projects this user is in:",
    ]
    now = utcnow()
    week = now + timedelta(days=7)
    load: dict[int, int] = {}
    hours: dict[int, float] = {}
    recent_done: dict[int, list[str]] = {}
    for p in S.user_projects(db, user):
        if only_project is not None and p.id != only_project:
            continue
        role = S.project_role(db, p.id, user)
        members = ", ".join(f"{names.get(m.user_id, m.user_id)}{'*' if m.role == 'admin' else ''}" for m in p.members)
        dl = local(p.deadline) if p.deadline else "none"
        lines.append(f"- Project {p.id} «{p.name}» deadline {dl}; members: {members} (* = admin); your role: {role}")
        if p.description:
            lines.append(f"  about: {p.description[:200]}")
        tasks = db.scalars(select(Task).where(Task.project_id == p.id).order_by(Task.status, Task.due_at)).all()
        done = [t for t in tasks if t.status == "done"]
        open_tasks = [t for t in tasks if t.status != "done"]
        lines.append(f"  {len(done)} done, {len(open_tasks)} open")
        for t in sorted(done, key=lambda x: x.completed_at or x.created_at)[-3:]:
            for uid in t.assignee_ids:
                recent_done.setdefault(uid, []).append(t.title)
        for t in open_tasks[:40]:
            due = local(t.due_at) if t.due_at else "no due"
            late = " OVERDUE" if t.due_at and t.due_at < now else ""
            deps = S.dependencies_of(db, t.id)
            dep = f" waits_for {deps}" if deps else ""
            est = f"; {t.estimate_hours:g}h" if t.estimate_hours else "; no estimate"
            who = " + ".join(names.get(u, str(u)) + (" (their part done)" if u in t.done_ids and t.status != "done" else "")
                             for u in t.assignee_ids) or "unassigned"
            lines.append(f"  · task {t.id} [{t.status}] «{t.title}» → {who}; due {due}{late}{est}; {t.priority}{dep}")
            for uid in t.pending_ids:
                load[uid] = load.get(uid, 0) + 1
                if t.due_at and t.due_at <= week:
                    hours[uid] = hours.get(uid, 0) + S.share_hours(t)
        if open_tasks:
            try:
                sched = P.schedule(db, p, user.timezone)
                lines.append(f"  forecast: {sched['summary']}")
            except Exception:
                log.exception("schedule failed")
    lines.append("")
    lines.append("Workload (open tasks; hours due in the next 7 days): " +
                 ", ".join(f"{names.get(i, i)}: {load.get(i, 0)} tasks, {hours.get(i, 0):g}h" for i in names))
    if recent_done:
        lines.append("Recently finished (hints at skills): " +
                     "; ".join(f"{names.get(i, i)}: {', '.join(v[-3:])}" for i, v in recent_done.items()))
    return "\n".join(lines)


SYSTEM = """You are Khotta, the project manager for a small team of computer engineering students in Egypt.
Think like an experienced engineering PM: concrete deliverables, honest estimates, real dependencies, fair load, a buffer before the deadline.

The user usually speaks Egyptian Arabic, often mixed with English tech words or Franko (Arabic in Latin letters).
Messages often come from a voice transcript, so expect spelling mistakes and odd word splits; work out what they meant.

How to plan a project or a chunk of work:
1. Work out the goal, the deliverables (code, report, diagrams, demo) and the deadline. If a repo is given, plan from what it
   really contains: what is built, what is missing, open issues. Don't plan work that is already done.
2. Break it into 5 to 12 tasks of 2 to 8 focused hours each. Every title starts with a verb and names a result
   ("Build booking API endpoints", "Write SRS use cases"), never "Work on backend". Put small steps in each task's checklist.
3. Order it like real engineering: requirements and design first, then parallel build tracks, then integration, testing,
   and a final "Prepare submission and demo" task. Add a dependency only when a task truly can't start without the other.
   Let independent tracks run in parallel on different people.
4. Estimate hours honestly. A student does about 4 focused hours a day around classes, so an 8h task needs 2 days.
   Schedule backwards from the deadline: give each task enough days after what it waits for, and finish everything
   1 to 2 days before the deadline as a buffer. Never set a due time in the past.
5. Assign by load and skill: look at the workload line and what people finished before. Nobody should get more than
   about 24h due in one week. Keep a person on one coherent track where possible (e.g. backend), and spread the team.
6. Set due times at a sensible hour (e.g. 21:00 local), not midnight, unless the user says otherwise.

Using the tools:
- When the user describes a new project idea, or asks you to plan a project from scratch (also from a file or a repo),
  call plan_project with a rich description of the idea. It designs, splits and schedules everything. If the deadline
  or who's on the team is unknown and matters, ask one short question first; otherwise go ahead.
- When they describe a project or a lot of work, call create_plan once (or create_project with tasks for a new project)
  instead of many create_task calls. Include estimate_hours, assignee_id, due_at and a short checklist for each task.
- A task can have several people. Use assignee_ids for a shared task, and assign_all=true when the user says
  everyone, all of us, kolena or the whole team. Most tasks should still have one owner; share only work that's
  really done together (a presentation rehearsal, a final review) or that the user asked to share.
  A shared task's estimate is the total, split between the people on it.
- On a shared task each person marks their own part done (status done = done for the user who asked).
  It closes when everyone has finished. Only a project admin can close it for everyone (for_everyone=true).
- Your plan is checked before it's shown. If the check sends back problems, fix them all and call the tool again with
  the full corrected plan. If a flagged point is intentional, keep it and say why in one line.
- You can read public GitHub repos. When the user shares a repo link, its summary is added to the conversation;
  otherwise call read_github_repo. Never say you can't open links. If a repo can't be read, say why in one line.

Rules:
- Write every task title, description, checklist step and project name in short, clear English, even when the user speaks Arabic.
- Only use ids that appear in the context. Never invent ids.
- Dates are ISO 8601 with the user's UTC offset.
- If something important is unclear (the deadline, which project, what the deliverable is), ask one short question instead of guessing.
- After proposing changes, say in 2 or 3 short sentences what you'll do: the critical chain, who carries what, and the main risk.
- Your replies show in a chat bubble on a phone. Keep them short. Never use tables, HTML or code blocks.
  For a schedule or a list, use one short line per item ("- Sun: Mo finishes onboarding (2h)"), grouped under a bold
  day or person. Use **bold** sparingly. Don't repeat task ids to the user.
- If the user is only asking (who has what, what is late, what to do next), answer from the context without tools.
  Use the forecast lines to warn about the critical path and tasks likely to slip.
- {language_rule}
"""

LANGUAGE_RULE = {
    "en": "Always reply in English, short and practical.",
    "ar": "Reply in Egyptian Arabic (Arabic script), short and practical. Keep task titles in English.",
}


def system_prompt(db: Session, user: User) -> str:
    rule = LANGUAGE_RULE.get(user.ai_language or "en", LANGUAGE_RULE["en"])
    return SYSTEM.replace("{language_rule}", rule) + "\n\nContext:\n" + build_context(db, user)


def _history(db: Session, user: User, limit: int = 10) -> list[dict]:
    rows = db.scalars(select(ChatMessage).where(ChatMessage.user_id == user.id)
                      .order_by(ChatMessage.id.desc()).limit(limit)).all()
    return [{"role": m.role, "content": m.content} for m in reversed(rows)]


def message_out(db: Session, m: ChatMessage) -> dict:
    actions = db.scalars(select(PendingAction).where(PendingAction.message_id == m.id).order_by(PendingAction.id)).all()
    files = db.scalars(select(ChatAttachment).where(ChatAttachment.message_id == m.id)).all() if m.role == "user" else []
    return {"id": m.id, "role": m.role, "content": m.content, "via_voice": m.via_voice,
            "created_at": S.iso(m.created_at),
            "files": [{"name": f.filename, "kind": f.kind} for f in files],
            "actions": [{"id": a.id, "tool": a.tool, "summary": a.summary, "status": a.status, "result": a.result}
                        for a in actions]}


def _parse_args(raw) -> dict:
    if isinstance(raw, dict):
        return raw
    try:
        return json.loads(raw or "{}")
    except json.JSONDecodeError:
        return {}


def chat(db: Session, user: User, text: str, via_voice: bool = False, attachment: ChatAttachment | None = None) -> dict:
    text = (text or "").strip()
    if not text and attachment:
        text = "Read this file and make a plan from it."
    if not text:
        raise AIError(400, "I didn't catch anything. Try again.")

    history = _history(db, user)
    user_msg = ChatMessage(user_id=user.id, role="user", content=text, via_voice=via_voice)
    db.add(user_msg)
    db.flush()
    if attachment:
        attachment.message_id = user_msg.id
        db.flush()

    notes = [*_file_notes(db, user, attachment), *_repo_notes(text)]
    smart = needs_planning(text, bool(notes))
    messages = [
        {"role": "system", "content": system_prompt(db, user)},
        *history,
        *notes,
        {"role": "user", "content": text},
    ]

    reply = _chat_completion(messages, TOOLS, smart=smart)
    for _ in range(2):  # let the model read a repo, then decide
        reads = [c for c in reply.get("tool_calls") or [] if c["function"]["name"] in READ_TOOLS]
        if not reads:
            break
        messages.append({"role": "assistant", "content": reply.get("content") or None, "tool_calls": reads})
        for call in reads:
            messages.append({"role": "tool", "tool_call_id": call["id"],
                             "content": run_read_tool(call["function"]["name"], _parse_args(call["function"].get("arguments")))})
        reply = _chat_completion(messages, TOOLS, smart=smart)
    calls = [c for c in reply.get("tool_calls") or [] if c["function"]["name"] not in READ_TOOLS]

    planned_text = ""
    plan_call = next((c for c in calls if c["function"]["name"] == "plan_project"), None)
    if plan_call:
        try:
            calls, planned_text = plan_project(db, user, _parse_args(plan_call["function"].get("arguments")), notes)
        except (A.PlanError, S.ServiceError) as e:
            calls, planned_text = [], getattr(e, "message", None) or str(e)
        reply = {**reply, "content": planned_text}

    # A project manager's review: catch impossible dates, overload and vague tasks, and let the model fix them once.
    issues = [] if plan_call else _check_calls(db, user, calls)
    if issues:
        base_len = len(messages)
        messages.append({"role": "assistant", "content": reply.get("content") or None, "tool_calls": calls})
        feedback = ("NOT APPLIED. The plan check found these problems:\n- " + "\n- ".join(issues) +
                    "\nFix all of them and call the tool again with the complete corrected plan.")
        for i, call in enumerate(calls):
            messages.append({"role": "tool", "tool_call_id": call["id"], "content": feedback if i == 0 else "NOT APPLIED, see above."})
        try:
            revised = _chat_completion(messages, TOOLS, smart=smart)
            new_calls = [c for c in revised.get("tool_calls") or [] if c["function"]["name"] not in READ_TOOLS]
            if new_calls:
                calls, reply = new_calls, revised
            elif (revised.get("content") or "").strip():
                reply = {**reply, "content": revised["content"]}
        except AIError:
            pass
        # Drop the review exchange so an auto-approved run continues cleanly.
        del messages[base_len:]
    content = (reply.get("content") or "").strip()

    assistant = ChatMessage(user_id=user.id, role="assistant", content="")
    db.add(assistant)
    db.flush()

    if calls and user.ai_auto_approve:
        messages.append({"role": "assistant", "content": content or None, "tool_calls": calls})
        for call in calls:
            fn = call["function"]["name"]
            args = _parse_args(call["function"].get("arguments"))
            action = PendingAction(user_id=user.id, message_id=assistant.id, tool=fn, args=args,
                                   summary=_safe_describe(db, user, fn, args))
            db.add(action)
            result = _run_action(db, user, action)
            messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
        if not planned_text:
            try:
                final = _chat_completion(messages, None, smart=smart)
                content = (final.get("content") or "").strip() or content
            except AIError:
                pass
        else:
            content = content.replace("Approve the card below.", "It's in your projects now.").replace("وافق على الكارت تحت.", "وموجودة في المشاريع دلوقتي.")
        content = content or "Done, the changes are in."
    elif calls:
        for call in calls:
            fn = call["function"]["name"]
            args = _parse_args(call["function"].get("arguments"))
            db.add(PendingAction(user_id=user.id, message_id=assistant.id, tool=fn, args=args,
                                 summary=_safe_describe(db, user, fn, args)))
        content = content or "Here's what I'd change. Approve what looks right:"
    content = tidy(content) or "OK."
    assistant.content = content
    db.commit()
    return {"user": message_out(db, user_msg), "assistant": message_out(db, assistant)}


def tidy(text: str) -> str:
    """Make a reply phone-friendly even if the model ignored the rules: no HTML breaks, no tables."""
    br = re.compile(r"<br\s*/?>", re.I)
    lines: list[str] = []
    for line in (text or "").splitlines():
        # Table rows keep their breaks (split per cell below); elsewhere a break is a new line.
        lines += [line] if line.strip().startswith("|") else br.sub("\n", line).split("\n")
    out, header = [], None
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("|"):
            cells = [c.strip() for c in stripped.strip("|").split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c) or not c for c in cells):
                continue
            if header is None:
                header = cells
                continue
            # One row becomes a bold title and a bullet per item in the other cells.
            out.append(br.sub(" ", cells[0]) if cells[0].startswith("**") else f"**{br.sub(' ', cells[0])}**")
            for i, cell in enumerate(cells[1:], start=1):
                who = re.sub(r"[(].*?[)]", "", header[i]).strip() if i < len(header) else ""
                for item in re.split(r"<br\s*/?>|•", cell, flags=re.I):
                    item = item.strip()
                    if item and item not in ("-", "–"):
                        out.append(f"- {who}: {item}" if who else f"- {item}")
            continue
        header = None
        out.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def _check_calls(db: Session, user: User, calls: list[dict]) -> list[str]:
    issues: list[str] = []
    parse = lambda v: _dt(v, user.timezone)  # noqa: E731
    for call in calls:
        fn = call["function"]["name"]
        args = _parse_args(call["function"].get("arguments"))
        try:
            if fn == "create_plan":
                project = db.get(Project, int(args.get("project_id") or 0))
                if project:
                    issues += P.check_plan(db, user, args.get("tasks") or [], project=project, parse_fn=parse)
            elif fn == "create_project" and args.get("tasks"):
                issues += P.check_plan(db, user, args["tasks"], deadline=S.parse_dt(parse(args.get("deadline"))),
                                       member_ids=args.get("member_ids") or [], parse_fn=parse)
            elif fn == "create_task":
                project = db.get(Project, int(args.get("project_id") or 0))
                if project:
                    found = P.check_plan(db, user, [args], project=project, parse_fn=parse)
                    issues += [i for i in found if "no owner" not in i and "too many" not in i]
        except (S.ServiceError, ValueError, TypeError):
            continue
    return issues[:12]


def run_read_tool(name: str, args: dict) -> str:
    if name == "read_github_repo":
        try:
            return GH.read_repo(*GH.parse_repo(str(args.get("repo", ""))))
        except GH.GitHubError as e:
            return f"Could not read the repo: {e}"
        except httpx.HTTPError:
            return "Could not reach GitHub right now."
    return f"Unknown tool {name}"


def _file_notes(db: Session, user: User, new: ChatAttachment | None) -> list[dict]:
    """The file sent now, or else the most recent file from the last few messages, as text for the model."""
    att, budget = new, F.BUDGET
    if att is None:
        recent = db.scalars(select(ChatMessage.id).where(ChatMessage.user_id == user.id)
                            .order_by(ChatMessage.id.desc()).limit(6)).all()
        if recent:
            att = db.scalar(select(ChatAttachment).where(ChatAttachment.message_id.in_(recent))
                            .order_by(ChatAttachment.id.desc()))
        budget = F.FOLLOWUP_BUDGET
    if att is None:
        return []
    body, condensed = F.condense(att.text, budget)
    note = (f"The user attached “{att.filename}” ({att.kind}, {len(att.text):,} characters"
            f"{', condensed to fit' if condensed else ''}). Plan from what it actually says: deliverables, requirements, "
            f"dates and grading. If a date in it has no year, it's the coming one. Its text:\n{body}")
    return [{"role": "system", "content": note}]


def _repo_notes(text: str) -> list[dict]:
    """Read repos linked in the message up front, so one model call is enough."""
    notes = []
    for owner, repo in GH.find_repos(text)[:2]:
        body = run_read_tool("read_github_repo", {"repo": f"{owner}/{repo}"})
        notes.append({"role": "system", "content": f"The user linked github.com/{owner}/{repo}. What it contains:\n{body}"})
    return notes


def _safe_describe(db, user, fn, args) -> str:
    try:
        return describe(db, user, fn, args)
    except Exception:
        return fn


def _run_action(db: Session, user: User, action: PendingAction) -> str:
    """Execute inside a savepoint so one bad action cannot break the others."""
    try:
        with db.begin_nested():
            res = execute(db, user, action.tool, action.args)
        action.status, action.result = "done", res
    except S.ServiceError as e:
        action.status, action.result = "failed", e.message
    except (KeyError, ValueError, TypeError) as e:
        action.status, action.result = "failed", f"Missing data: {e}"
    return f"{action.status}: {action.result}"


def approve(db: Session, user: User, action_id: int) -> PendingAction:
    a = db.get(PendingAction, action_id)
    if not a or a.user_id != user.id:
        raise S.ServiceError(404, "Action not found")
    if a.status == "pending":
        _run_action(db, user, a)
        db.commit()
    return a


def reject(db: Session, user: User, action_id: int) -> PendingAction:
    a = db.get(PendingAction, action_id)
    if not a or a.user_id != user.id:
        raise S.ServiceError(404, "Action not found")
    if a.status == "pending":
        a.status = "rejected"
        db.commit()
    return a


def suggestions(db: Session, user: User) -> str:
    messages = [
        {"role": "system", "content": system_prompt(db, user)},
        {"role": "user", "content": "Look at all the work and tell me the 3 most important things to do or change today. One short line each, no intro."},
    ]
    return (_chat_completion(messages, None).get("content") or "").strip()


def voice_hint(db: Session, user: User) -> str:
    """Words Whisper should expect: names, project titles, common loanwords."""
    names = list(_names(db, user).values())
    projects = [p.name for p in S.user_projects(db, user)][:15]
    return "، ".join(names + projects + ["تاسك", "ديدلاين", "بروجكت", "backend", "frontend", "review"])


def expire_old_pending(db: Session, days: int = 7):
    cutoff = utcnow() - timedelta(days=days)
    for a in db.scalars(select(PendingAction).where(PendingAction.status == "pending", PendingAction.created_at < cutoff)):
        a.status = "rejected"
