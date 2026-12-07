"""Scheduling maths: timeline bars, the critical path, and a sanity check for AI plans.

A student puts in about HOURS_PER_DAY focused hours a day, so a 6 hour task takes
two calendar days. All datetimes are naive UTC, like the rest of the database.
"""

import math
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import services as S
from .models import Project, Task, TaskDependency, User, utcnow

HOURS_PER_DAY = 4
WEEK_HOURS_LIMIT = 24  # more than this due in 7 days for one person is a red flag
VAGUE_STARTS = {"work", "do", "handle", "stuff", "misc", "continue", "etc", "task", "things"}


def work_time(t_estimate: float | None) -> timedelta:
    """Calendar time to finish: HOURS_PER_DAY of work fit in about 16 waking hours."""
    return timedelta(hours=(t_estimate or HOURS_PER_DAY) * 16 / HOURS_PER_DAY)


def duration(t_estimate: float | None) -> timedelta:
    days = max(1, math.ceil((t_estimate or HOURS_PER_DAY) / HOURS_PER_DAY))
    return timedelta(days=days)


def _deps(db: Session, task_ids: list[int]) -> dict[int, list[int]]:
    out: dict[int, list[int]] = {i: [] for i in task_ids}
    if not task_ids:
        return out
    for row in db.execute(select(TaskDependency.task_id, TaskDependency.depends_on_id)
                          .where(TaskDependency.task_id.in_(task_ids))):
        out.setdefault(row[0], []).append(row[1])
    return out


def _topo(ids: list[int], deps: dict[int, list[int]]) -> list[int]:
    seen, order = set(), []

    def visit(i, path=()):
        if i in seen or i in path:
            return
        for d in deps.get(i, []):
            if d in deps:
                visit(d, path + (i,))
        seen.add(i)
        order.append(i)
    for i in ids:
        visit(i)
    return order


def _fmt(dt: datetime | None, tz: str) -> str:
    if not dt:
        return "no date"
    local = dt.replace(tzinfo=ZoneInfo("UTC")).astimezone(ZoneInfo(tz))
    return f"{local.strftime('%a')} {local.day} {local.strftime('%b')}"


def _days_word(delta: timedelta) -> str:
    days = abs(delta.total_seconds()) / 86400
    if days < 1:
        hours = max(1, round(days * 24))
        return f"{hours} hour{'s' if hours != 1 else ''}"
    d = round(days)
    return f"{d} day{'s' if d != 1 else ''}"


def schedule(db: Session, project: Project, tz: str = "Africa/Cairo") -> dict:
    """Bars for the timeline plus a forecast of when the project really ends."""
    tasks = db.scalars(select(Task).where(Task.project_id == project.id)).all()
    by_id = {t.id: t for t in tasks}
    deps = _deps(db, list(by_id))
    now = utcnow()

    # 1. Bars: where each task sits on the calendar.
    bars: dict[int, dict] = {}
    for tid in _topo(list(by_id), deps):
        t = by_id[tid]
        dur = duration(t.estimate_hours)
        estimated = False
        if t.status == "done" and t.completed_at:
            end = t.completed_at
            start = t.start_at or min(end - dur, t.created_at)
        elif t.due_at:
            end = t.due_at
            start = t.start_at or end - dur
        else:
            after = [bars[d]["end"] for d in deps.get(tid, []) if d in bars]
            start = t.start_at or max([now, *after])
            end = start + dur
            estimated = True
        dep_end = max((bars[d]["end"] for d in deps.get(tid, []) if d in bars and by_id[d].status != "done"), default=None)
        squeezed = bool(dep_end and t.status != "done" and dep_end + dur > end)
        bars[tid] = {"start": min(start, end), "end": end, "estimated": estimated, "squeezed": squeezed}

    # 2. Forecast: if every open task starts as soon as it can, when does each finish?
    open_ids = [i for i in _topo(list(by_id), deps) if by_id[i].status != "done"]
    finish: dict[int, datetime] = {}
    driver: dict[int, int | None] = {}
    for tid in open_ids:
        t = by_id[tid]
        remaining = work_time(t.estimate_hours)
        if t.status in ("in_progress", "review"):
            remaining = max(timedelta(hours=4), remaining / 2)
        start, drv = now, None
        for d in deps.get(tid, []):
            if d in finish and finish[d] > start:
                start, drv = finish[d], d
        finish[tid] = start + remaining
        driver[tid] = drv

    critical: list[int] = []
    end_forecast = None
    if finish:
        # The chain that ends last decides the project's end. Prefer chains of linked tasks.
        last = max(finish, key=lambda i: (finish[i], i))
        end_forecast = finish[last]
        node: int | None = last
        while node is not None:
            critical.append(node)
            node = driver.get(node)
        critical.reverse()

    grace = timedelta(hours=3)
    at_risk = [i for i in open_ids if by_id[i].due_at and by_id[i].due_at >= now and finish[i] > by_id[i].due_at + grace]
    late = [i for i in open_ids if by_id[i].due_at and by_id[i].due_at < now]

    slack_hours = None
    if project.deadline and end_forecast:
        slack_hours = round((project.deadline - end_forecast).total_seconds() / 3600, 1)

    # 3. One plain-English paragraph for the "Critical path" card.
    if not tasks:
        summary = "No tasks yet. Add some, or ask the assistant to plan the project."
    elif not open_ids:
        summary = "Everything is done."
    else:
        chain = " → ".join(by_id[i].title for i in critical)
        if len(critical) > 1:
            text = f"{chain} is the longest chain."
        else:
            text = f"“{chain}” decides when you finish."
        text += f" If each step starts as soon as it can, the work ends {_fmt(end_forecast, tz)}"
        if project.deadline and slack_hours is not None:
            delta = project.deadline - end_forecast
            if slack_hours >= 0:
                text += f", {_days_word(delta)} before the deadline."
            else:
                text += f", {_days_word(delta)} after the deadline."
        else:
            text += "."
        late_on_path = [i for i in critical if i in late]
        if late_on_path:
            n = len(late_on_path)
            text += f" {n} task{'' if n == 1 else 's'} on it {'is' if n == 1 else 'are'} already late, so the margin is shrinking."
        elif at_risk:
            text += f" {len(at_risk)} task{' is' if len(at_risk) == 1 else 's are'} likely to miss {'its' if len(at_risk) == 1 else 'their'} due time."
        summary = text

    return {
        "tasks": [{
            "id": t.id, "title": t.title, "status": t.status, "assignee_id": t.assignee_id, "assignee_ids": t.assignee_ids,
            "start": S.iso(bars[t.id]["start"]), "end": S.iso(bars[t.id]["end"]),
            "due_at": S.iso(t.due_at), "depends_on": deps.get(t.id, []),
            "estimated": bars[t.id]["estimated"], "squeezed": bars[t.id]["squeezed"],
            "critical": t.id in critical, "late": t.id in late, "at_risk": t.id in at_risk,
            "forecast_end": S.iso(finish.get(t.id)),
        } for t in sorted(tasks, key=lambda x: (bars[x.id]["start"], x.id))],
        "critical_path": critical,
        "forecast_end": S.iso(end_forecast),
        "deadline": S.iso(project.deadline),
        "slack_hours": slack_hours,
        "summary": summary,
    }


def chain_summary(db: Session, project: Project, tz: str) -> str:
    """One short line for the AI context."""
    s = schedule(db, project, tz)
    if not s["critical_path"]:
        return ""
    slack = s["slack_hours"]
    margin = "" if slack is None else (f", {slack:+.0f}h vs deadline")
    return f"critical path {s['critical_path']} forecast end {s['forecast_end']}{margin}"


# ---------- plan check for the assistant ----------

def check_plan(db: Session, user: User, items: list[dict], project: Project | None = None,
               deadline: datetime | None = None, member_ids: list[int] | None = None,
               parse_fn=None) -> list[str]:
    """Problems a project manager would catch before accepting a plan."""
    issues: list[str] = []
    now = utcnow()
    tz = user.timezone
    deadline = deadline or (project.deadline if project else None)
    if project:
        members = set(S.project_member_ids(db, project.id))
    else:
        members = {user.id, *(member_ids or [])}
    names = {u.id: u.name for u in S.workspace_users(db, S.workspace_id_for(db, user))}

    def parse(v):
        try:
            return S.parse_dt(parse_fn(v) if parse_fn else v)
        except Exception:
            return None

    refs = {str(i.get("ref")): i for i in items if i.get("ref")}
    if len(items) > 15:
        issues.append(f"{len(items)} tasks is too many to track. Merge small steps into tasks of 2 to 8 hours; use checklists for the small steps.")

    hours_this_week: dict[int, float] = {}
    if project:
        for t in db.scalars(select(Task).where(Task.project_id == project.id, Task.status != "done")):
            if t.due_at and t.due_at <= now + timedelta(days=7):
                for uid in t.assignee_ids:
                    hours_this_week[uid] = hours_this_week.get(uid, 0) + S.share_hours(t)

    def owners_of(i: dict) -> list:
        if i.get("assign_all") or i.get("assignee_ids") == "all" or "all" in (i.get("assignee_ids") or []):
            return sorted(members)
        if i.get("assignee_ids"):
            return list(dict.fromkeys(i["assignee_ids"]))
        return [i["assignee_id"]] if i.get("assignee_id") is not None else []

    for i in items:
        title = (i.get("title") or "").strip()
        label = f"“{title or i.get('ref')}”"
        first = title.split()[0].lower() if title else ""
        if len(title) < 6 or first in VAGUE_STARTS:
            issues.append(f"{label} is vague. Name the concrete result, like “Build the booking API” or “Write the ERD”.")
        due = parse(i.get("due_at"))
        if not due:
            issues.append(f"{label} has no due date.")
        elif due < now:
            issues.append(f"{label} is due in the past ({_fmt(due, tz)}).")
        elif deadline and due > deadline:
            issues.append(f"{label} is due {_fmt(due, tz)}, after the project deadline {_fmt(deadline, tz)}.")
        if i.get("estimate_hours") in (None, 0):
            issues.append(f"{label} has no hour estimate.")
        elif float(i["estimate_hours"]) > 12:
            issues.append(f"{label} is {i['estimate_hours']}h. Split anything over 8 to 12 hours into smaller tasks.")
        owners = owners_of(i)
        if not owners and len(members) > 1:
            issues.append(f"{label} has no owner.")
        for aid in owners:
            if aid not in members:
                issues.append(f"{label} is assigned to {names.get(aid, aid)}, who isn't in this project.")
        if owners and due and due <= now + timedelta(days=7):
            for aid in owners:
                hours_this_week[aid] = hours_this_week.get(aid, 0) + float(i.get("estimate_hours") or 2) / len(owners)

        # Each task needs room after the things it waits for.
        need = duration(i.get("estimate_hours"))
        for r in i.get("depends_on_refs") or []:
            dep = refs.get(str(r))
            if not dep:
                issues.append(f"{label} waits for “{r}”, which isn't in the plan.")
                continue
            ddue = parse(dep.get("due_at"))
            if due and ddue:
                if ddue >= due:
                    issues.append(f"{label} is due before “{dep.get('title')}”, which it waits for.")
                elif due - ddue < need:
                    issues.append(f"{label} gets {_days_word(due - ddue)} after “{dep.get('title')}” but needs about "
                                  f"{_days_word(need)} ({i.get('estimate_hours') or HOURS_PER_DAY}h at {HOURS_PER_DAY}h a day).")
        for did in i.get("depends_on") or []:
            dt = db.get(Task, did)
            if dt and due and dt.due_at and dt.status != "done" and dt.due_at >= due:
                issues.append(f"{label} is due before “{dt.title}”, which it waits for.")

    for uid, h in hours_this_week.items():
        if h > WEEK_HOURS_LIMIT:
            issues.append(f"{names.get(uid, uid)} would have about {round(h)}h due in the next 7 days. "
                          f"Over {WEEK_HOURS_LIMIT}h is too much for a student; move work to someone else or later.")
    if len(members) > 1 and items:
        owners = {o for i in items for o in owners_of(i)}
        if len(owners) == 1 and len(items) >= 4:
            issues.append(f"All {len(items)} tasks go to {names.get(next(iter(owners)), 'one person')}. Spread them across the team.")
    # Keep the list short so the model can act on it.
    return issues[:12]
