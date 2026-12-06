"""Roasts: a funny nudge in Egyptian Franko when someone goes quiet on their tasks.

Opt-in only: a person is roasted only if they turned "Roast me when I slack" on.
- Automatic: once a day at most, between 10 am and 10 pm their time, if they have open tasks
  due soon (or overdue) and haven't touched anything for 2 days (1 day if a task is overdue).
- Manual: a teammate taps 🔥 on the Team page, at most once every 6 hours per pair.
Roasts are about the work only: never looks, family, religion, money or anything personal.
"""

import logging
import random
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Activity, ReminderLog, Task, TaskComment, User, utcnow
from .push import notify

log = logging.getLogger("khotta.roast")

IDLE_HOURS = 48
IDLE_HOURS_OVERDUE = 24

STYLE = """You text like an Egyptian university student on WhatsApp: Egyptian Arabic in Franko, all lowercase.
Write ONE short roast to a friend who's ignoring a task. Dry and deadpan, like a real friend, not a comedian.

How this person's friends write Franko (copy this spelling exactly):
- numbers for sounds: 3 = ع, 7 = ح, 2 = ء or ق, 5 = خ. Example words: 3ayz, ba2a, 7aga, 2olly, 5alas, sa7y, ma3ana
- short forms, few vowels: nta (not enta), msh, bs, lw, w, keda, eh, fen, ya3ny, delwa2ty, lessa, 5alas, yalla
- verbs like they're said: bt3ml, hat5ls, mstneek, nset, faker, 3amel
- English task names and tech words stay in English

Rules:
- Max 90 characters. One line. 1 or 2 emojis at most, at the end.
- Mention the task name. Say how long it's been if it's long.
- No forced jokes, puns or metaphors. No "ya basha", no "DND mode", no "bug" jokes, no "deadline is coming".
- About the work only. Never looks, body, family, religion, money or grades.
- Mild: a light nudge. Spicy: blunter, a bit savage.
- Output only the text. No quotes, no Arabic letters.

Examples (spicy):
{name} 'Build the API' ba2alo yomen mstneek. nta 3ayesh? 💀
{name} lw nset 'Write the SRS' fa ana bfakrak a hoh 🗿
3 ayam mfeesh 7aga mnk ya {name}. 'ERD' msh hy5ls nafso 😐
Examples (mild):
{name} eh el akhbar m3 'Login UI'? 👀
ya {name} 'Unit tests' mstneek, 7etta soghayara tkfy 🙏"""

BANNED = ("ya basha", "dnd", "na2aba", "bug", "resign", "deadline gayy", "\"")

FALLBACK = {
    "mild": [
        "{name} eh el akhbar m3 '{task}'? 👀",
        "ya {name} '{task}' mstneek, 7etta soghayara tkfy 🙏",
        "{name} faker '{task}'? 3ayzeen update bs 👀",
    ],
    "spicy": [
        "{name} '{task}' ba2alo {idle} mstneek. nta 3ayesh? 💀",
        "{idle} mfeesh 7aga mnk ya {name}. '{task}' msh hy5ls nafso 😐",
        "{name} lw nset '{task}' fa ana bfakrak a hoh 🗿",
        "ya {name} '{task}' lessa zy ma howa. yalla ba2a ⏰",
    ],
}


def _idle_text(hours: float) -> str:
    days = int(hours // 24)
    if days >= 3:
        return f"{days} ayam"
    if days == 2:
        return "yomen"
    if days == 1:
        return "yom"
    return "sa3a" if hours < 2 else f"{int(hours)} sa3at"


def last_active(db: Session, user_id: int) -> datetime | None:
    times = [
        db.scalar(select(func.max(Activity.created_at)).where(Activity.user_id == user_id)),
        db.scalar(select(func.max(TaskComment.created_at)).where(TaskComment.user_id == user_id)),
        db.scalar(select(func.max(Task.completed_at)).where(Task.assignee_id == user_id)),
    ]
    times = [t for t in times if t]
    return max(times) if times else None


def worst_task(db: Session, user_id: int, now: datetime) -> Task | None:
    """The task to roast them about: overdue first, then the one due soonest."""
    tasks = db.scalars(select(Task).where(Task.assignee_id == user_id, Task.status != "done", Task.due_at.is_not(None),
                                          Task.due_at <= now + timedelta(days=7))).all()
    if not tasks:
        return None
    return sorted(tasks, key=lambda t: t.due_at)[0]


def write_roast(name: str, task: str, idle_hours: float, overdue: bool, level: str, by: str | None = None) -> str:
    first = name.split()[0]
    s = get_settings()
    if s.ai_api_key:
        situation = (f"Name: {first}. Ignored task: '{task}'. Quiet for {_idle_text(idle_hours)}. "
                     f"{'The task is already overdue.' if overdue else 'The deadline is close.'} Level: {level}."
                     + (f" Their teammate {by.split()[0]} asked for this roast." if by else ""))
        try:
            with httpx.Client(timeout=20) as c:
                r = c.post(f"{s.ai_base_url}/chat/completions", headers={"Authorization": f"Bearer {s.ai_api_key}"}, json={
                    "model": s.ai_roast_model, "temperature": 0.8, "max_completion_tokens": 600,
                    **({"reasoning_effort": "low"} if s.ai_roast_model.startswith("openai/gpt-oss") else {}),
                    "messages": [{"role": "system", "content": STYLE.replace("{name}", first)},
                                 {"role": "user", "content": situation}]})
            if r.status_code < 400:
                text = (r.json()["choices"][0]["message"].get("content") or "").strip().strip('"').strip("'").splitlines()[0].strip()
                arabic = any("\u0600" <= ch <= "\u06ff" for ch in text)
                if 10 < len(text) <= 110 and not arabic and not any(b in text.lower() for b in BANNED):
                    return text
        except (httpx.HTTPError, KeyError, ValueError):
            log.info("roast model unavailable, using a stock roast")
    line = random.choice(FALLBACK["spicy" if level == "spicy" else "mild"])
    short = task if len(task) <= 32 else task[:30].rstrip() + "…"
    return line.format(name=first, task=short, idle=_idle_text(idle_hours))


def _local_hour(now: datetime, tz: str) -> int:
    return now.replace(tzinfo=ZoneInfo("UTC")).astimezone(ZoneInfo(tz)).hour


def auto_roasts(db: Session, now: datetime) -> int:
    sent = 0
    for u in db.scalars(select(User).where(User.roast_ok.is_(True))):
        if not 10 <= _local_hour(now, u.timezone) < 22:
            continue
        task = worst_task(db, u.id, now)
        if not task:
            continue
        overdue = task.due_at < now
        seen = last_active(db, u.id) or task.created_at
        idle = (now - seen).total_seconds() / 3600
        if idle < (IDLE_HOURS_OVERDUE if overdue else IDLE_HOURS):
            continue
        day = now.replace(tzinfo=ZoneInfo("UTC")).astimezone(ZoneInfo(u.timezone)).date().isoformat()
        key = f"roast:auto:{u.id}:{day}"
        if db.scalar(select(ReminderLog.id).where(ReminderLog.key == key)):
            continue
        db.add(ReminderLog(key=key))
        text = write_roast(u.name, task.title, idle, overdue, u.roast_level or "spicy")
        notify(db, u.id, "roast", "🔥", text, f"/projects/{task.project_id}?task={task.id}")
        sent += 1
    return sent


def manual_roast(db: Session, sender: User, target: User, now: datetime | None = None) -> str:
    from .services import ServiceError
    now = now or utcnow()
    if not target.roast_ok:
        raise ServiceError(403, f"{target.name.split()[0]} hasn't turned roasts on. They can do it in Settings.")
    window = now.replace(minute=0, second=0, microsecond=0)
    window = window - timedelta(hours=window.hour % 6)
    key = f"roast:manual:{sender.id}:{target.id}:{window.isoformat()}"
    if db.scalar(select(ReminderLog.id).where(ReminderLog.key == key)):
        raise ServiceError(429, f"You already roasted {target.name.split()[0]} recently. Give them a few hours 😅")
    task = worst_task(db, target.id, now)
    if not task:
        raise ServiceError(400, f"{target.name.split()[0]} has nothing due this week. Nothing to roast them about.")
    seen = last_active(db, target.id) or task.created_at
    idle = max(1.0, (now - seen).total_seconds() / 3600)
    db.add(ReminderLog(key=key))
    text = write_roast(target.name, task.title, idle, task.due_at < now, target.roast_level or "spicy", by=sender.name)
    title = "🔥" if sender.id == target.id else f"🔥 {sender.name.split()[0]}"
    notify(db, target.id, "roast", title, text, f"/projects/{task.project_id}?task={task.id}")
    return text
