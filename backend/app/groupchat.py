"""Project group chats: messages, unread counts, mute, and Khotta when someone summons it.

Khotta speaks in a group only when the project has it on and someone types @Khotta (or, in
"ideas" mode, when a planning question goes unanswered by it for a while). It sees only this
project. Changes it proposes become cards that anyone in the project can approve; they never
apply on their own in a group.
"""

import io
import logging
import re
from datetime import timedelta

from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session, load_only

from . import ai
from . import photos as PH
from . import services as S
from .models import (ChatMedia, GroupMessage, GroupReaction, GroupRead, PendingAction, Project, ProjectMember, Task,
                     User, utcnow)
from .photos import url as photo_url
from .push import notify, send_push
from .realtime import chat_changed

log = logging.getLogger("khotta.groupchat")

MAX_BODY = 4000
HISTORY = 30
SUMMON = re.compile(r"(^|\s)@(khotta|خطة|خطه)\b", re.I)
QUESTION = re.compile(r"[?؟]")
GROUP_TOOLS = {"create_task", "create_plan", "update_task", "add_checklist", "add_dependency"}
JUMP_IN_GAP = timedelta(minutes=10)
REACTIONS = ("👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "✅")
MAX_VOICE = 15 * 1024 * 1024   # about 15 minutes of phone audio
MAX_FILE = 15 * 1024 * 1024
PHOTO_EDGE = 1600              # longest side of a chat photo
# Shown inline in the app; everything else downloads, so an uploaded page can never run on our site.
INLINE_MIME = ("image/webp", "image/jpeg", "image/png", "image/gif", "application/pdf")


# ---------- read state ----------

def _read_row(db: Session, pid: int, uid: int) -> GroupRead:
    row = db.get(GroupRead, (pid, uid))
    if row is None:
        row = GroupRead(project_id=pid, user_id=uid, last_read_id=0, muted=False)
        db.add(row)
        db.flush()
    return row


def mark_read(db: Session, pid: int, uid: int) -> int:
    """Marks everything read and returns where the person was before (for "new messages" and catch-up)."""
    row = _read_row(db, pid, uid)
    before = row.last_read_id or 0
    last = db.scalar(select(func.max(GroupMessage.id)).where(GroupMessage.project_id == pid)) or 0
    row.last_read_id = max(before, last)
    return before


def set_muted(db: Session, pid: int, uid: int, muted: bool):
    _read_row(db, pid, uid).muted = muted


def unread_count(db: Session, pid: int, uid: int, last_read: int) -> int:
    return db.scalar(select(func.count()).select_from(GroupMessage).where(
        GroupMessage.project_id == pid, GroupMessage.id > last_read,
        (GroupMessage.user_id.is_(None)) | (GroupMessage.user_id != uid))) or 0


# ---------- output ----------

def settings_out(p: Project) -> dict:
    return {"khotta": p.chat_khotta is not False, "mode": p.chat_mode or "mention",
            "ideas": p.chat_ideas is not False, "tasks": p.chat_tasks is not False, "catchup": p.chat_catchup is not False}


def media_url(media_id: int) -> str:
    return f"/api/chat-media/{media_id}?s={PH.sign('media', media_id, 1)}"


def preview(m: GroupMessage) -> str:
    """One line for lists, pushes and Khotta's view of the chat."""
    if m.deleted:
        return "Message deleted"
    if m.kind == "voice":
        return "Voice note" + (f": {m.transcript}" if m.transcript else "")
    if m.kind == "photo":
        return "Photo" + (f": {m.body}" if m.body else "")
    if m.kind == "file":
        return f"File: {m.body}" if m.body else "File"
    return m.body


def messages_out(db: Session, rows: list[GroupMessage]) -> list[dict]:
    """Many messages at once, with a handful of queries instead of several per message."""
    if not rows:
        return []
    ids = [m.id for m in rows]
    actions: dict[int, list[PendingAction]] = {}
    k_ids = [m.id for m in rows if m.user_id is None]
    if k_ids:
        for a in db.scalars(select(PendingAction).where(PendingAction.group_message_id.in_(k_ids)).order_by(PendingAction.id)):
            actions.setdefault(a.group_message_id, []).append(a)
    reacts: dict[int, dict[str, list[int]]] = {}
    for r in db.scalars(select(GroupReaction).where(GroupReaction.message_id.in_(ids))):
        reacts.setdefault(r.message_id, {}).setdefault(r.emoji, []).append(r.user_id)
    media_ids = [m.media_id for m in rows if m.media_id]
    media = {x.id: x for x in db.scalars(select(ChatMedia).where(ChatMedia.id.in_(media_ids)).options(
        load_only(ChatMedia.id, ChatMedia.kind, ChatMedia.mime, ChatMedia.filename, ChatMedia.size,
                  ChatMedia.duration, ChatMedia.width, ChatMedia.height)))} if media_ids else {}
    by_id = {m.id: m for m in rows}
    missing = {m.reply_to_id for m in rows if m.reply_to_id and m.reply_to_id not in by_id}
    if missing:
        by_id.update({m.id: m for m in db.scalars(select(GroupMessage).where(GroupMessage.id.in_(missing)))})

    out = []
    for m in rows:
        md = media.get(m.media_id) if m.media_id and not m.deleted else None
        target = by_id.get(m.reply_to_id) if m.reply_to_id else None
        out.append({
            "id": m.id, "user_id": m.user_id, "khotta": m.user_id is None, "asked_by": m.asked_by,
            "kind": m.kind or "text", "body": "" if m.deleted else m.body, "deleted": bool(m.deleted),
            "transcript": None if m.deleted else m.transcript, "created_at": S.iso(m.created_at),
            "media": {"url": media_url(md.id), "kind": md.kind, "mime": md.mime, "filename": md.filename,
                      "size": md.size, "duration": md.duration, "width": md.width, "height": md.height} if md else None,
            "reply": {"id": target.id, "user_id": target.user_id, "kind": target.kind or "text",
                      "text": preview(target)[:140]} if target else None,
            "reactions": [{"emoji": e, "user_ids": u} for e, u in reacts.get(m.id, {}).items()],
            "actions": [{"id": a.id, "tool": a.tool, "summary": a.summary, "status": a.status, "result": a.result}
                        for a in actions.get(m.id, [])],
        })
    return out


def message_out(db: Session, m: GroupMessage) -> dict:
    return messages_out(db, [m])[0]


def chat_list(db: Session, user: User) -> list[dict]:
    out = []
    for p in S.user_projects(db, user):
        if p.status != "active":
            continue
        last = db.scalar(select(GroupMessage).where(GroupMessage.project_id == p.id).order_by(GroupMessage.id.desc()).limit(1))
        row = db.get(GroupRead, (p.id, user.id))
        last_read = row.last_read_id if row else 0
        who = None
        if last is not None:
            who = "Khotta" if last.user_id is None else ("You" if last.user_id == user.id else
                                                          (db.get(User, last.user_id).name.split()[0] if db.get(User, last.user_id) else "Someone"))
        out.append({
            "project_id": p.id, "name": p.name, "thumb_url": photo_url("project_thumb", p.id, p.photo_version),
            "last": {"body": preview(last), "who": who, "at": S.iso(last.created_at)} if last else None,
            "unread": unread_count(db, p.id, user.id, last_read) if last else 0,
            "muted": bool(row.muted) if row else False,
        })
    out.sort(key=lambda c: c["last"]["at"] if c["last"] else "", reverse=True)
    return out


def total_unread(db: Session, user: User) -> int:
    return sum(c["unread"] for c in chat_list(db, user) if not c["muted"])


# ---------- posting ----------

def _members(db: Session, pid: int) -> list[User]:
    ids = db.scalars(select(ProjectMember.user_id).where(ProjectMember.project_id == pid)).all()
    return [u for u in (db.get(User, i) for i in ids) if u is not None]


def _tell_others(db: Session, p: Project, author: User | None, body: str):
    """Push to everyone else who hasn't muted the chat. An @mention also lands in the inbox."""
    sender = author.name.split()[0] if author else "Khotta"
    url = f"/chats/{p.id}"
    for u in _members(db, p.id):
        if author and u.id == author.id:
            continue
        row = db.get(GroupRead, (p.id, u.id))
        first = u.name.split()[0]
        mentioned = author is not None and re.search(rf"(^|\s)@{re.escape(first)}\b", body, re.I)
        if mentioned:
            notify(db, u.id, "chat_mention", f"{sender} mentioned you in {p.name}", body[:140], url)
        elif not (row and row.muted):
            send_push(db, u.id, f"{sender} in {p.name}", body[:140], url, tag=f"chat-{p.id}")


def _reply_target(db: Session, pid: int, reply_to: int | None) -> int | None:
    if not reply_to:
        return None
    t = db.get(GroupMessage, int(reply_to))
    return t.id if t is not None and t.project_id == pid else None


def _store(db: Session, user: User, p: Project, m: GroupMessage) -> int:
    """Saves a new message, marks the chat read for its author, tells the others. Returns where the author was."""
    db.add(m)
    db.flush()
    before = _read_row(db, p.id, user.id).last_read_id or 0
    mark_read(db, p.id, user.id)
    _tell_others(db, p, user, preview(m))
    db.commit()
    chat_changed(db, p.id)
    return before


def post(db: Session, user: User, pid: int, body: str, reply_to: int | None = None) -> dict:
    p = S.get_project(db, pid, user)
    body = (body or "").strip()
    if not body:
        raise S.ServiceError(400, "Write something first")
    m = GroupMessage(project_id=p.id, user_id=user.id, body=body[:MAX_BODY], kind="text",
                     reply_to_id=_reply_target(db, p.id, reply_to))
    before = _store(db, user, p, m)

    out = {"message": message_out(db, m), "khotta": None, "khotta_error": None}
    if should_answer(db, p, m):
        try:
            k = khotta_reply(db, user, p, m, last_read=before)
            out["khotta"] = message_out(db, k)
        except ai.AIError as e:
            db.rollback()
            out["khotta_error"] = e.message
    return out


def _photo(data: bytes) -> tuple[bytes, int, int]:
    img = PH._open(data)
    img.thumbnail((PHOTO_EDGE, PHOTO_EDGE), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, "WEBP", quality=80, method=4)  # no exif passed, so location and camera data are dropped
    return out.getvalue(), img.width, img.height


def post_media(db: Session, user: User, pid: int, kind: str, data: bytes, filename: str, mime: str,
               caption: str = "", reply_to: int | None = None, duration: float | None = None) -> dict:
    """A voice note, photo or file. Voice notes are written out so they can be searched and turned into tasks."""
    p = S.get_project(db, pid, user)
    mime = (mime or "application/octet-stream").split(";")[0].strip().lower()
    filename = (filename or kind)[-200:]
    if not data:
        raise S.ServiceError(400, "That file is empty")
    if kind == "voice":
        if len(data) < 800:
            raise S.ServiceError(400, "That voice note is too short")
        if len(data) > MAX_VOICE:
            raise S.ServiceError(400, "That voice note is too long. Split it into a few shorter ones.")
        if not mime.startswith("audio/"):
            mime = "audio/mp4"
        width = height = None
        transcript = None
        try:
            transcript = ai.transcribe(data, filename, mime, hint=ai.voice_hint(db, user)) or None
        except Exception as e:  # a failed transcript never blocks the voice note
            log.info("Voice note not transcribed: %s", e)
    elif kind == "photo":
        try:
            data, width, height = _photo(data)
        except PH.PhotoError as e:
            raise S.ServiceError(400, str(e))
        mime, transcript, duration = "image/webp", None, None
        filename = re.sub(r"\.[A-Za-z0-9]+$", "", filename) + ".webp"
    elif kind == "file":
        if len(data) > MAX_FILE:
            raise S.ServiceError(400, "That file is over 15 MB. Send a smaller one.")
        width = height = None
        transcript, duration = None, None
    else:
        raise S.ServiceError(400, "Send a voice note, a photo or a file")

    media = ChatMedia(project_id=p.id, user_id=user.id, kind=kind, mime=mime[:100], filename=filename, size=len(data),
                      duration=round(duration, 1) if duration else None, width=width, height=height, data=data)
    db.add(media)
    db.flush()
    body = (caption or "").strip()[:MAX_BODY]
    if kind == "file" and not body:
        body = filename
    m = GroupMessage(project_id=p.id, user_id=user.id, kind=kind, media_id=media.id, body=body,
                     transcript=transcript, reply_to_id=_reply_target(db, p.id, reply_to))
    _store(db, user, p, m)
    return {"message": message_out(db, m), "khotta": None, "khotta_error": None}


def media_file(db: Session, media_id: int, sig: str) -> ChatMedia:
    if not PH.hmac.compare_digest(PH.sign("media", media_id, 1), sig or ""):
        raise S.ServiceError(404, "Not found")
    md = db.get(ChatMedia, media_id)
    if md is None:
        raise S.ServiceError(404, "Not found")
    return md


def _own_message(db: Session, user: User, pid: int, mid: int) -> GroupMessage:
    S.get_project(db, pid, user)
    m = db.get(GroupMessage, mid)
    if m is None or m.project_id != pid:
        raise S.ServiceError(404, "Message not found")
    return m


def react(db: Session, user: User, pid: int, mid: int, emoji: str | None) -> dict:
    m = _own_message(db, user, pid, mid)
    if m.deleted:
        raise S.ServiceError(400, "That message was deleted")
    row = db.get(GroupReaction, (m.id, user.id))
    if not emoji:
        if row is not None:
            db.delete(row)
    else:
        if emoji not in REACTIONS:
            raise S.ServiceError(400, "Pick one of the reactions")
        if row is None:
            db.add(GroupReaction(message_id=m.id, user_id=user.id, emoji=emoji))
            if m.user_id and m.user_id != user.id:
                send_push(db, m.user_id, f"{user.name.split()[0]} reacted {emoji}", preview(m)[:100],
                          f"/chats/{pid}", tag=f"react-{m.id}")
        else:
            row.emoji = emoji
    db.commit()
    chat_changed(db, pid, "reaction")
    return message_out(db, m)


def unsend(db: Session, user: User, pid: int, mid: int) -> dict:
    """Authors can delete their own messages for everyone, like WhatsApp's "Delete for everyone"."""
    m = _own_message(db, user, pid, mid)
    if m.user_id != user.id:
        raise S.ServiceError(403, "You can only delete your own messages")
    if not m.deleted:
        if m.media_id:
            md = db.get(ChatMedia, m.media_id)
            if md is not None:
                db.delete(md)
        for r in db.scalars(select(GroupReaction).where(GroupReaction.message_id == m.id)):
            db.delete(r)
        m.deleted, m.body, m.transcript, m.media_id = True, "", None, None
        db.commit()
        chat_changed(db, pid, "deleted")
    return message_out(db, m)


TASKS_ASK = ("Turn this {what} from {who} into tasks for this project. Use the tools: one task per clear piece of work, "
             "with owners and due dates only when the message says them (names map to the people in the context), and "
             "dependencies when one thing needs another. Short English titles. If it's only chatter with no work in it, "
             "say so in one line and call no tools.\n\n{what_cap}:\n{text}")


def tasks_from(db: Session, user: User, pid: int, mid: int) -> dict:
    """Voice note or long message to proposed tasks, as a card anyone can approve."""
    m = _own_message(db, user, pid, mid)
    p = db.get(Project, pid)
    s = settings_out(p)
    if not s["khotta"] or not s["tasks"]:
        raise S.ServiceError(400, "Khotta can't make tasks in this chat. Turn it on in Chat info.")
    text = (m.transcript if m.kind == "voice" else m.body) or ""
    if m.deleted or not text.strip():
        raise S.ServiceError(400, "There's nothing in that message to turn into tasks")
    what = "voice note" if m.kind == "voice" else "message"
    ask = TASKS_ASK.format(what=what, what_cap=what.capitalize(), who=_name_of(db, m.user_id), text=text[:6000])
    try:
        k = khotta_reply(db, user, p, m, ask=ask, force_tasks=True)
    except ai.AIError as e:
        db.rollback()
        raise S.ServiceError(e.status, e.message)
    return {"khotta": message_out(db, k)}


def should_answer(db: Session, p: Project, m: GroupMessage) -> bool:
    s = settings_out(p)
    if not s["khotta"]:
        return False
    if SUMMON.search(m.body):
        return True
    if m.reply_to_id:  # replying to one of Khotta's messages continues the conversation with it
        target = db.get(GroupMessage, m.reply_to_id)
        if target is not None and target.user_id is None:
            return True
    if s["mode"] == "ideas" and s["ideas"] and QUESTION.search(m.body) and ai._PLANNING.search(m.body):
        recent = db.scalar(select(GroupMessage).where(GroupMessage.project_id == p.id, GroupMessage.user_id.is_(None))
                           .order_by(GroupMessage.id.desc()).limit(1))
        return recent is None or utcnow() - recent.created_at > JUMP_IN_GAP
    return False


# ---------- Khotta ----------

GROUP_SYSTEM = """You are Khotta, a member of this squad's group chat for the project «{name}». You're the friend in
the group who happens to be great at planning and knows the course: warm, quick, a little funny, never robotic.
{asker} just talked to you. Everyone in the chat reads your reply.

How you talk:
- Like a person in a group chat, not a form. Match the vibe and the length of what they said: "thanks" gets a
  short, warm reply ("Anytime! Go get that scrape done Amr 💪"), a real question gets a real answer.
- Reply in the language and style the asker used: Egyptian Arabic, Franko or English, mixed if they mix.
- Answer anything they ask: the project, the course, code, a concept, advice, a quick joke. Use the context
  below when it helps (who's doing what, what's late, deadlines), and be specific with names and dates.
- Keep it short: one to three sentences for chat, up to about 120 words for explanations. A short list is fine
  when it really is a list. No tables, no headers.
- Never mention other projects or anything outside this chat and its context.
- Don't invent facts about the project. If you don't know, say so and suggest who might.

Changing tasks:
{abilities}
- Only propose task changes when someone asks for them now ("add a task", "e3mel task", "assign", "move the
  deadline", "make these tasks", or "yes" to your own offer). Thanks, reactions, questions and chatter never
  get tool calls.
- Never propose a task that's already in the task list below or already in one of your earlier cards.
- When you do call tools, say in one short line what you're proposing; the card shows the details.

{language_rule}

Context:
{context}"""


def _abilities(s: dict, missed: list[str]) -> str:
    lines = []
    lines.append("- You can suggest ideas and next steps when asked." if s["ideas"] else
                 "- Don't brainstorm ideas here; the team turned that off. You can still answer questions.")
    lines.append("- You can propose task changes with the tools (create_task, create_plan, update_task, add_checklist, "
                 "add_dependency). They show as a card anyone in the chat approves." if s["tasks"] else
                 "- You can't create or change tasks here; the team turned that off. Never call tools.")
    if s["catchup"] and missed:
        lines.append("- If the asker wants to catch up, sum up the messages they missed (listed below as NEW FOR THE ASKER) in 3 short lines.")
    elif not s["catchup"]:
        lines.append("- Don't sum up the chat for people; the team turned catch-ups off.")
    return "\n".join(lines)


# Someone is asking for a change to the task list (English, Franko, Arabic).
WANTS_CHANGES = re.compile(
    r"\b(add|create|make|assign|reassign|give|move|push|postpone|extend|change|rename|split|plan|schedule|set|"
    r"remind|deadline|due|task|tasks|todo|checklist|depend|after|before|"
    r"e3mel|a3mel|ea3mel|7ot|7ott|zawed|zawwed|khali|5ali|khalli|wazza3|wazaa|2assem|asem|"
    r"ta2gel|a2gel|2agel|ghayar|8ayar|ghayyar)\b"
    r"|اعمل|ضيف|زود|حط|خلي|وزع|قسم|اجل|أجل|غير|مهمة|مهمه|تاسك|ديدلاين|خطة|خطه", re.I)
YES = re.compile(r"^\W*(yes|yeah|yep|sure|ok|okay|go|do it|tamam|aywa|ah|yalla|اه|آه|ايوه|أيوه|تمام|ماشي|يلا)\b", re.I)


def wants_changes(question: str, last_khotta: "GroupMessage | None", last_had_offer: bool) -> bool:
    """Only offer the task tools when someone is actually asking for a change."""
    text = SUMMON.sub(" ", question or "")
    if WANTS_CHANGES.search(text):
        return True
    # "yes" right after Khotta offered something (a numbered list, or a question).
    return bool(last_had_offer and YES.search(text))


def _norm_title(t: str) -> str:
    return re.sub(r"[^a-z0-9\u0600-\u06ff]+", " ", (t or "").lower()).strip()


def _known_titles(db: Session, pid: int) -> set[str]:
    titles = {_norm_title(t) for t in db.scalars(select(Task.title).where(Task.project_id == pid))}
    k_ids = select(GroupMessage.id).where(GroupMessage.project_id == pid, GroupMessage.user_id.is_(None))
    for a in db.scalars(select(PendingAction).where(PendingAction.group_message_id.in_(k_ids),
                                                    PendingAction.status.in_(("pending", "done")))):
        args = a.args or {}
        if a.tool == "create_task":
            titles.add(_norm_title(args.get("title", "")))
        elif a.tool == "create_plan":
            titles.update(_norm_title(t.get("title", "")) for t in args.get("tasks") or [] if isinstance(t, dict))
    titles.discard("")
    return titles


def _name_of(db: Session, uid: int | None) -> str:
    if uid is None:
        return "Khotta"
    u = db.get(User, uid)
    return u.name.split()[0] if u else "Someone"


def _calls_for_project(db: Session, pid: int, calls: list[dict]) -> list[dict]:
    """Keep only allowed tools that touch this project. Anything else is dropped, not shown."""
    kept = []
    for c in calls:
        fn = c["function"]["name"]
        if fn not in GROUP_TOOLS:
            continue
        args = ai._parse_args(c["function"].get("arguments"))
        if fn in ("create_task", "create_plan"):
            if int(args.get("project_id") or 0) != pid:
                args["project_id"] = pid  # Khotta only knows this project; plans land here
                c = {**c, "function": {**c["function"], "arguments": args}}
        else:
            t = db.get(Task, int(args.get("task_id") or 0))
            if t is None or t.project_id != pid:
                continue
        kept.append(c)
    return kept


def khotta_reply(db: Session, asker: User, p: Project, trigger: GroupMessage, last_read: int = 0,
                 ask: str | None = None, force_tasks: bool = False) -> GroupMessage:
    from . import study
    s = settings_out(p)
    rows = db.scalars(select(GroupMessage).where(GroupMessage.project_id == p.id, GroupMessage.id < trigger.id)
                      .order_by(GroupMessage.id.desc()).limit(HISTORY)).all()
    rows = list(reversed(rows))
    rows = [r for r in rows if not r.deleted]
    missed = [f"{_name_of(db, r.user_id)}: {preview(r)}" for r in rows if r.id > last_read and r.user_id != asker.id]
    acts: dict[int, list[PendingAction]] = {}
    k_rows = [r.id for r in rows if r.user_id is None]
    if k_rows:
        for a in db.scalars(select(PendingAction).where(PendingAction.group_message_id.in_(k_rows)).order_by(PendingAction.id)):
            acts.setdefault(a.group_message_id, []).append(a)
    state = {"pending": "waiting for approval", "done": "added", "rejected": "skipped", "failed": "failed"}

    def said(r: GroupMessage) -> str:
        if r.user_id is not None:
            return f"{_name_of(db, r.user_id)}: {preview(r)}"
        cards = [f"[card: {a.summary.splitlines()[0]} ({state.get(a.status, a.status)})]" for a in acts.get(r.id, [])]
        return "\n".join([r.body, *cards])
    history = [{"role": "assistant" if r.user_id is None else "user", "content": said(r)} for r in rows]
    question = ask or preview(trigger)
    context = ai.build_context(db, asker, only_project=p.id)
    if missed and s["catchup"]:
        context += "\n\nNEW FOR THE ASKER (sent since they last read):\n" + "\n".join(missed[-20:])
    sources = [] if ask else study.sources_for(db, p.id, question)
    if sources:
        context += "\n\n" + study.sources_block(sources) + "\n" + study.CITE_RULE
    rule = ai.LANGUAGE_RULE.get(asker.ai_language or "en", ai.LANGUAGE_RULE["en"])
    system = (GROUP_SYSTEM.replace("{name}", p.name).replace("{asker}", asker.name.split()[0])
              .replace("{abilities}", _abilities(s, missed)).replace("{language_rule}", rule).replace("{context}", context))
    last_k = next((r for r in reversed(rows) if r.user_id is None), None)
    offered = bool(last_k and (re.search(r"^\s*1[.)]", last_k.body, re.M) or last_k.body.rstrip().endswith(("?", "؟"))))
    allow_tools = s["tasks"] and (force_tasks or wants_changes(question, last_k, offered))
    tools = [t for t in ai.TOOLS if t["function"]["name"] in GROUP_TOOLS] if allow_tools else None
    messages = [{"role": "system", "content": system}, *history,
                {"role": "user", "content": f"{asker.name.split()[0]}: {question}"}]
    reply = ai._chat_completion(messages, tools, smart=force_tasks or bool(sources) or ai.needs_planning(question, False))
    calls = _calls_for_project(db, p.id, reply.get("tool_calls") or []) if allow_tools else []
    # Never propose the same task twice: drop anything already in the project or in an earlier card.
    known, dupes, fresh = _known_titles(db, p.id), [], []
    for c in calls:
        args = ai._parse_args(c["function"].get("arguments"))
        fn = c["function"]["name"]
        names = [args.get("title", "")] if fn == "create_task" else \
            [t.get("title", "") for t in args.get("tasks") or [] if isinstance(t, dict)] if fn == "create_plan" else []
        if names and all(_norm_title(n) in known for n in names):
            dupes += names
            continue
        fresh.append(c)
    calls = fresh
    content = ai.tidy((reply.get("content") or "").strip())
    if dupes and not calls:
        content = (content + "\n\n" if content and not _sounds_like_offer(content) else "") + \
            f"“{dupes[0]}” is already on the list, so nothing new to add."
    if calls and not content:
        content = "Here you go, tap Add it if it looks right:" if len(calls) == 1 else "Here's the plan, tap Add all if it looks right:"
    content = content or "👍"

    k = GroupMessage(project_id=p.id, user_id=None, asked_by=asker.id, body=content[:MAX_BODY])
    db.add(k)
    db.flush()
    for c in calls:
        fn = c["function"]["name"]
        args = ai._parse_args(c["function"].get("arguments"))
        db.add(PendingAction(user_id=asker.id, group_message_id=k.id, tool=fn, args=args,
                             summary=ai._safe_describe(db, asker, fn, args)))
    _tell_others(db, p, None, content)
    mark_read(db, p.id, asker.id)
    db.commit()
    chat_changed(db, p.id)
    return k


def _sounds_like_offer(text: str) -> bool:
    return bool(re.search(r"(here'?s what|i'?d add|approve|add it|tap add)", text, re.I))


# ---------- approving Khotta's cards ----------

def _group_action(db: Session, user: User, action_id: int) -> tuple[PendingAction, int]:
    a = db.get(PendingAction, action_id)
    if a is None or a.group_message_id is None:
        raise S.ServiceError(404, "Action not found")
    m = db.get(GroupMessage, a.group_message_id)
    if m is None:
        raise S.ServiceError(404, "Action not found")
    S.get_project(db, m.project_id, user)  # anyone in the project; 403 otherwise
    return a, m.project_id


def approve(db: Session, user: User, action_id: int) -> PendingAction:
    a, pid = _group_action(db, user, action_id)
    if a.status == "pending":
        ai._run_action(db, user, a)  # runs with the approver's own permissions
        db.commit()
        chat_changed(db, pid, "action")
    return a


def reject(db: Session, user: User, action_id: int) -> PendingAction:
    a, pid = _group_action(db, user, action_id)
    if a.status == "pending":
        a.status = "rejected"
        db.commit()
        chat_changed(db, pid, "action")
    return a


def update_settings(db: Session, user: User, pid: int, body: dict) -> dict:
    p = S.get_project(db, pid, user)
    if "khotta" in body:
        p.chat_khotta = bool(body["khotta"])
    if body.get("mode") in ("mention", "ideas"):
        p.chat_mode = body["mode"]
    for key, col in (("ideas", "chat_ideas"), ("tasks", "chat_tasks"), ("catchup", "chat_catchup")):
        if key in body:
            setattr(p, col, bool(body[key]))
    db.commit()
    return settings_out(p)
