"""Plan a whole project from an idea, the way a tech lead and a PM would together.

1. The model designs the project: goal, scope, deliverables, architecture, milestones,
   risks, open questions, and a breakdown into tasks with honest hour estimates,
   tracks (backend, frontend, ...) and real dependencies. It does not pick dates.
2. Code does the scheduling: owners balanced by track and current load, each person's
   hours per day respected, dependencies honored, everything finished before the
   deadline with a buffer. Models are bad at calendar maths; code isn't.
3. The result becomes one approval card (a project with all its tasks) plus a brief
   saved on the project, so the reasoning stays next to the plan.
"""

import json
import math
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from . import services as S
from .models import Project, Task, User, utcnow

EVERYONE = {"all", "everyone", "everybody", "team", "the team", "kolo", "kollo", "kolena", "kollena", "كلنا", "الكل"}
DUE_HOUR = 21     # tasks are due at 9 pm local on their last day
START_HOUR = 17   # and start around 5 pm, after classes

DESIGN_TOOL = {"type": "function", "function": {
    "name": "submit_project_design",
    "description": "Submit the full project design and task breakdown.",
    "parameters": {"type": "object", "required": ["name", "goal", "deliverables", "tasks"], "properties": {
        "name": {"type": "string", "description": "short project name"},
        "goal": {"type": "string", "description": "one or two sentences: what success looks like"},
        "deliverables": {"type": "array", "items": {"type": "string"}},
        "in_scope": {"type": "array", "items": {"type": "string"}, "description": "the must-have features for this deadline"},
        "out_of_scope": {"type": "array", "items": {"type": "string"}, "description": "nice-to-haves to leave out or do only if time allows"},
        "architecture": {"type": "string", "description": "stack and main components, a few lines"},
        "milestones": {"type": "array", "items": {"type": "string"}},
        "risks": {"type": "array", "items": {"type": "string"}, "description": "risk and how to reduce it"},
        "questions": {"type": "array", "items": {"type": "string"}, "description": "at most 3 open questions that would change the plan"},
        "tasks": {"type": "array", "items": {"type": "object", "required": ["ref", "title", "estimate_hours", "track"], "properties": {
            "ref": {"type": "string"},
            "title": {"type": "string", "description": "starts with a verb, names a concrete result"},
            "track": {"type": "string", "description": "e.g. design, backend, frontend, ml, data, testing, docs, devops"},
            "estimate_hours": {"type": "number", "description": "focused hours, 2 to 8"},
            "depends_on_refs": {"type": "array", "items": {"type": "string"}},
            "checklist": {"type": "array", "items": {"type": "string"}, "description": "2 to 5 concrete steps"},
            "priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]},
            "owner": {"type": "string", "description": "first name, only if the user said who does it"},
            "together": {"type": "boolean", "description": "true only for work the whole team does at the same time, like rehearsing the demo or a final review"},
        }}},
    }}}}

DESIGN_PROMPT = """You are a senior tech lead and project manager for a small team of computer engineering students in Egypt.
Design the project the user described and break it into tasks. Think it through properly first: what must be built,
what is hard, what depends on what, what can run in parallel, and what to cut if time is short.

Rules for the breakdown:
- 6 to 14 tasks. Each is 2 to 8 focused hours with one clear result. Titles start with a verb ("Build the booking API",
  "Write the SRS use cases"), never "Work on X". Put the small steps in the checklist.
- Real engineering order: requirements and design first, then parallel build tracks (backend, frontend, ML, ...), then
  integration, testing, and a final "Prepare submission and demo" task. Add a dependency only when a task truly
  can't start before another one ends. Independent tracks should not depend on each other.
- Estimate honestly for students. Include setup, integration and bug fixing; they always take longer than expected.
- Use the deadline and team size to set the scope: if the time is short, keep the must-haves small and move extras
  to out_of_scope. If something important is unknown (the deliverable, the grading, a required tech), make the most
  reasonable assumption, say it in architecture or risks, and list it in questions.
- Don't set dates or owners unless the user said who does what. Scheduling is done after you.
- Mark a task together=true only when the whole team really does it at the same time (rehearse the presentation,
  final review before submitting). At most 1 or 2 of these; everything else has one owner.
- Write everything in short, clear English, even if the user spoke Arabic.
Call submit_project_design once."""


class PlanError(Exception):
    pass


# ---------- scheduling ----------

def _topo(tasks: list[dict]) -> list[dict]:
    refs = {t["ref"]: t for t in tasks}
    seen, out = set(), []

    def visit(t, path=()):
        if t["ref"] in seen or t["ref"] in path:
            return
        for d in t.get("depends_on_refs") or []:
            if d in refs:
                visit(refs[d], path + (t["ref"],))
        seen.add(t["ref"])
        out.append(t)
    for t in tasks:
        visit(t)
    return out


def _clean(tasks: list[dict]) -> list[dict]:
    out, used = [], set()
    for i, t in enumerate(tasks[:16]):
        ref = str(t.get("ref") or f"t{i + 1}").strip() or f"t{i + 1}"
        while ref in used:
            ref += "x"
        used.add(ref)
        try:
            est = float(t.get("estimate_hours") or 4)
        except (TypeError, ValueError):
            est = 4.0
        out.append({**t, "ref": ref, "title": str(t.get("title") or "Untitled task").strip()[:200],
                    "estimate_hours": max(1.0, min(12.0, round(est * 2) / 2)),
                    "track": str(t.get("track") or "general").strip().lower() or "general"})
    known = {t["ref"] for t in out}
    for t in out:
        t["depends_on_refs"] = [str(d) for d in (t.get("depends_on_refs") or []) if str(d) in known and str(d) != t["ref"]]
    return out


def schedule(tasks: list[dict], members: dict[int, str], existing_hours: dict[int, float], tz: str,
             deadline: datetime | None, hours_per_day: float, now: datetime | None = None) -> dict:
    """Assign owners and dates. Times are naive UTC like the rest of the database."""
    zone = ZoneInfo(tz)
    now_local = (now or utcnow()).replace(tzinfo=ZoneInfo("UTC")).astimezone(zone)
    day0 = now_local.date() if now_local.hour < 18 else now_local.date() + timedelta(days=1)
    tasks = _topo(_clean(tasks))
    member_ids = list(members) or []
    first_names = {uid: n.split()[0].lower() for uid, n in members.items()}

    def run(hpd: float) -> dict:
        free = {uid: min(existing_hours.get(uid, 0) * 0.5, 3 * hpd) for uid in member_ids}
        assigned_hours = {uid: 0.0 for uid in member_ids}
        track_owner: dict[str, int] = {}
        finish: dict[str, float] = {}
        rows = []
        for t in tasks:
            ready = max([finish[d] for d in t["depends_on_refs"] if d in finish] or [0.0])
            hint = (t.get("owner") or "").strip().lower()
            if member_ids and (t.get("together") is True or hint in EVERYONE):
                owners = list(member_ids)
                start = max([ready] + [free[u] for u in owners])
                end = start + t["estimate_hours"]
                for u in owners:  # everyone is busy for that time; the hours count as shared
                    free[u] = end
                    assigned_hours[u] += t["estimate_hours"] / len(owners)
                finish[t["ref"]] = end
                rows.append((t, owners, start, end))
                continue
            owner = next((uid for uid, n in first_names.items() if hint and (hint == n or hint.startswith(n) or n.startswith(hint))), None)
            if owner is None and member_ids:
                owner = track_owner.get(t["track"])
                best = min(member_ids, key=lambda u: (max(free[u], ready), assigned_hours[u]))
                # Keep a person on their track, unless someone else could finish it 2 days sooner.
                if owner is None or max(free[owner], ready) > max(free[best], ready) + 2 * hpd:
                    owner = best
                track_owner.setdefault(t["track"], owner)
            start = max(ready, free.get(owner, 0.0)) if owner is not None else ready
            end = start + t["estimate_hours"]
            if owner is not None:
                free[owner] = end
                assigned_hours[owner] += t["estimate_hours"]
            finish[t["ref"]] = end
            rows.append((t, [owner] if owner is not None else [], start, end))
        return {"rows": rows, "end": max(finish.values() or [0.0])}

    def to_dt(hour_index: float, is_end: bool, hpd: float) -> datetime:
        day = math.floor((hour_index - 1e-6) / hpd) if is_end else math.floor(hour_index / hpd)
        d = day0 + timedelta(days=max(0, day))
        local = datetime(d.year, d.month, d.day, DUE_HOUR if is_end else START_HOUR, tzinfo=zone)
        return local.astimezone(ZoneInfo("UTC")).replace(tzinfo=None)

    # Fit the deadline: try normal hours first, then a crunch, and report honestly if it still doesn't fit.
    options = [hours_per_day] + [h for h in (5.0, 6.0, 8.0) if h > hours_per_day]
    chosen, result, fits = options[0], run(options[0]), True
    if deadline:
        span_days = max(1, (deadline.replace(tzinfo=ZoneInfo("UTC")).astimezone(zone).date() - day0).days)
        buffer_days = 1 if span_days >= 5 else 0
        limit = deadline - timedelta(days=buffer_days)
        fits = False
        for hpd in options:
            r = run(hpd)
            if to_dt(r["end"], True, hpd) <= limit:
                chosen, result, fits = hpd, r, True
                break
        if not fits:
            chosen, result = options[0], run(options[0])

    out_tasks = []
    for t, owners, start, end in result["rows"]:
        out_tasks.append({
            "ref": t["ref"], "title": t["title"], "assignee_id": owners[0] if owners else None, "assignee_ids": owners,
            "start_at": to_dt(start, False, chosen), "due_at": to_dt(end, True, chosen),
            "estimate_hours": t["estimate_hours"], "priority": t.get("priority") or "medium",
            "depends_on_refs": t["depends_on_refs"], "checklist": [str(x) for x in (t.get("checklist") or [])][:6],
            "track": t["track"],
        })
    finish_at = max((x["due_at"] for x in out_tasks), default=None)
    hours = {uid: 0.0 for uid in member_ids}
    for x in out_tasks:
        for uid in x["assignee_ids"]:
            hours[uid] += x["estimate_hours"] / len(x["assignee_ids"])
    return {"tasks": out_tasks, "hours_per_day": chosen, "fits": fits, "finish_at": finish_at, "hours": hours}


# ---------- brief ----------

def brief_markdown(design: dict, sched: dict, members: dict[int, str]) -> str:
    def section(title, items):
        items = [str(i).strip() for i in (items or []) if str(i).strip()]
        return [f"## {title}", *[f"- {i}" for i in items], ""] if items else []

    lines = [f"# {design.get('name', 'Project')}", "", design.get("goal", "").strip(), ""]
    lines += section("Deliverables", design.get("deliverables"))
    lines += section("Must-haves", design.get("in_scope"))
    lines += section("Left out for now", design.get("out_of_scope"))
    if (design.get("architecture") or "").strip():
        lines += ["## Architecture", design["architecture"].strip(), ""]
    lines += section("Milestones", design.get("milestones"))
    lines += section("Risks", design.get("risks"))
    lines += section("Open questions", design.get("questions"))
    tracks: dict[int, set[str]] = {}
    for t in sched["tasks"]:
        for uid in t.get("assignee_ids") or []:
            tracks.setdefault(uid, set()).add("together" if len(t["assignee_ids"]) > 1 else t["track"])
    if tracks:
        lines += ["## Who does what"]
        lines += [f"- {members[uid].split()[0]}: {', '.join(sorted(tr))} ({sched['hours'].get(uid, 0):g}h)"
                  for uid, tr in tracks.items() if uid in members]
        lines.append("")
    return "\n".join(lines).strip()


def reply_text(design: dict, sched: dict, members: dict[int, str], deadline: datetime | None, tz: str, lang: str) -> str:
    zone = ZoneInfo(tz)
    fmt = lambda d: d.replace(tzinfo=ZoneInfo("UTC")).astimezone(zone).strftime("%a %-d %b")  # noqa: E731
    n = len(sched["tasks"])
    split = ", ".join(f"{members[u].split()[0]} {h:g}h" for u, h in sched["hours"].items() if h)
    finish = fmt(sched["finish_at"]) if sched["finish_at"] else "?"
    qs = [q for q in (design.get("questions") or []) if str(q).strip()][:3]
    if lang == "ar":
        parts = [f"صممت «{design.get('name')}»: {n} مهام، والشغل متقسم كده: {split}.",
                 f"الخطة بتخلص {finish}" + (f" قبل الديدلاين {fmt(deadline)}." if deadline and sched["fits"] else ".")]
        if sched["hours_per_day"] > 4:
            parts.append(f"عشان تلحقوا، محتاجين حوالي {sched['hours_per_day']:g} ساعات في اليوم لكل واحد.")
        if not sched["fits"]:
            parts.append("الخطة مش هتلحق الديدلاين حتى مع ضغط الساعات. شيلوا حاجة من الـ must-haves أو أجلوا الديدلاين.")
        if qs:
            parts.append("أسئلة ممكن تغير الخطة: " + " / ".join(qs))
        parts.append("الملخص الكامل (الهدف، الـ scope، الـ architecture، المخاطر) هيتحفظ في المشروع. وافق على الكارت تحت.")
        return "\n".join(parts)
    parts = [f"I designed “{design.get('name')}”: {n} tasks, split {split}.",
             f"It finishes {finish}" + (f", before the {fmt(deadline)} deadline." if deadline and sched["fits"] else ".")]
    if sched["hours_per_day"] > 4:
        parts.append(f"To make it, each of you needs about {sched['hours_per_day']:g} hours a day.")
    if not sched["fits"]:
        parts.append("Even with longer days it doesn't fit the deadline. Cut a must-have or move the deadline.")
    if qs:
        parts.append("Questions that could change the plan: " + " / ".join(qs))
    parts.append("The full brief (goal, scope, architecture, risks) is saved on the project. Approve the card below.")
    return "\n".join(parts)


# ---------- the whole flow ----------

def team_for(db: Session, user: User, project: Project | None, member_ids: list[int]) -> tuple[dict[int, str], dict[int, float]]:
    names = {u.id: u.name for u in S.workspace_users(db, S.workspace_id_for(db, user))}
    ids = list(S.project_member_ids(db, project.id)) if project else [user.id, *[m for m in member_ids if m != user.id]]
    members = {i: names[i] for i in ids if i in names}
    week = utcnow() + timedelta(days=7)
    existing: dict[int, float] = {}
    mine = or_(*(S.assigned_to(u) for u in members)) if members else Task.id == -1
    for t in db.scalars(select(Task).where(Task.status != "done", Task.due_at.is_not(None), Task.due_at <= week, mine)):
        for uid in t.assignee_ids:
            if uid in members:
                existing[uid] = existing.get(uid, 0) + S.share_hours(t)
    return members, existing


def design_prompt_for(user: User, members: dict[int, str], existing: dict[int, float], deadline_text: str,
                      idea: str, constraints: str, material: str, recent_skills: str) -> list[dict]:
    now = datetime.now(ZoneInfo(user.timezone))
    team = ", ".join(f"{n} (about {existing.get(i, 0):g}h already due this week)" for i, n in members.items())
    user_msg = "\n".join(x for x in [
        f"Today is {now.strftime('%A %-d %B %Y')}.",
        f"Team: {team}.",
        f"Deadline: {deadline_text or 'not given'}.",
        f"What people finished before (hints at skills): {recent_skills}" if recent_skills else "",
        f"Constraints: {constraints}" if constraints else "",
        "", "The project idea, in the user's words and the assistant's notes:", idea,
        "", f"Material the user shared:\n{material}" if material else "",
    ] if x is not None)
    return [{"role": "system", "content": DESIGN_PROMPT}, {"role": "user", "content": user_msg}]


def parse_design(msg: dict) -> dict:
    for call in msg.get("tool_calls") or []:
        if call["function"]["name"] == "submit_project_design":
            try:
                d = json.loads(call["function"].get("arguments") or "{}")
            except ValueError:
                continue
            if isinstance(d, dict) and d.get("tasks"):
                return d
    raise PlanError("The planner didn't return a usable design. Try again, or add more detail about the project.")
