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

STYLE = """You write short roasts in Egyptian Arabic written in Franko (Arabic in Latin letters with numbers:
3 = ع, 7 = ح, 2 = ء, 5 = خ, 8 = غ), mixed with English tech words, the way Egyptian university friends text
each other on WhatsApp. Add 2 or 3 fitting emojis.

The roast is about their work only: the task they're ignoring, how long they've been quiet, the deadline.
Never mention looks, body, family, religion, money, grades, or anything personal. Funny, not cruel.
Mild = teasing. Spicy = savage but still friends.
One or two lines, under 200 characters. Mention the task by name. Output only the roast text.

Examples of the voice:
- "ya {name} el task 'Build the API' ba2alha 2 days mestaneyak w enta ekhtafeet 👻 howa enta el bug? 🐛"
- "{name} enta 3amel el project fe DND mode wala eh 😴 el deadline ba3d bokra ya basha ⏰🔥"
- "el ERD bey2ollak 'ana zehe2t' 😩 la7a2o ya {name} abl ma ye3mel resign 💀\""""

FALLBACK = {
    "mild": [
        "ya {name} 👀 '{task}' mestaneyak men {idle} w enta fe 3alam tany 🌙 yalla shewaya shoghl 💪",
        "{name} ba2alak {idle} sakt 🤐 '{task}' bey2ollak fakerny? 🥺",
        "el team bey2ollak ezayak ya {name} 😅 w '{task}' bey2ollak eh el akhbar? 📌",
    ],
    "spicy": [
        "ya {name} enta 3amel '{task}' fe DND mode wala eh 😴 ba2alak {idle} ma7adsh shafak 👻",
        "{name}, '{task}' 3ayez yeshteki 3aleek fe el na2aba 💀 {idle} men 8eir update ya basha 🔥",
        "el deadline gayy w '{task}' lessa zay ma howa ya {name} 🗿 enta el bug el 7a2i2i fe el project 🐛",
        "{name} howa enta bet3mel el task fe 7elmak? 😂 3ashan '{task}' ma3andohash 5abar {idle} ⏰",
    ],
}


def _idle_text(hours: float) -> str:
    days = int(hours // 24)
    if days >= 2:
        return f"{days} ayam"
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
                    "model": s.ai_roast_model, "temperature": 1.0, "max_completion_tokens": 600,
                    **({"reasoning_effort": "low"} if s.ai_roast_model.startswith("openai/gpt-oss") else {}),
                    "messages": [{"role": "system", "content": STYLE.replace("{name}", first)},
                                 {"role": "user", "content": situation}]})
            if r.status_code < 400:
                text = (r.json()["choices"][0]["message"].get("content") or "").strip().strip('"')
                if 10 < len(text) <= 260:
                    return text
        except (httpx.HTTPError, KeyError, ValueError):
            log.info("roast model unavailable, using a stock roast")
    line = random.choice(FALLBACK["spicy" if level == "spicy" else "mild"])
    return line.format(name=first, task=task, idle=_idle_text(idle_hours))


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
        notify(db, u.id, "roast", "Khotta has notes 🔥", text, f"/projects/{task.project_id}?task={task.id}")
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
    title = "You roasted yourself 🔥" if sender.id == target.id else f"{sender.name.split()[0]} roasted you 🔥"
    notify(db, target.id, "roast", title, text, f"/projects/{task.project_id}?task={task.id}")
    return text
