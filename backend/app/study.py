"""Course material and exam prep: the squad adds slides once, Khotta answers and quizzes from them.

How it stays accurate with a free model:
1. Search first, answer second. Slides are split by page or slide, and a keyword search (BM25)
   finds the few that matter. The model only sees those, numbered, and must cite them like [2].
2. Questions in Arabic or Franko are rewritten into English search words when the plain search
   finds little, because most slides are in English.
3. If the slides don't cover it, Khotta says so, and anything extra is labeled as not from the
   slides.
4. Quizzes are written, then checked by a second strict pass against the same sources; a
   question whose answer the sources don't support is dropped.
When ANTHROPIC_API_KEY is set, these calls use the smart Claude model; otherwise Groq.
"""

import logging
import math
import random
import re
import unicodedata
from collections import Counter

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import ai
from . import claude as C
from . import files as F
from . import services as S
from .config import get_settings
from .models import GroupMessage, Material, MaterialChunk, ChatMedia, Project, User

log = logging.getLogger("khotta.study")

MAX_PAGES = 400          # a full semester of slides in one PDF
CHUNK_CHARS = 1400       # a page or slide, split further only when it's long
TOP_K = 6
SOURCE_BUDGET = 9000     # characters of slides sent with a question
MIN_SCORE = 1.2          # below this the search found nothing useful

STOP = set("""a an the and or of to in on for with by at from is are was were be been being it its this that these
those as into about over under than then so such can could should would will may might do does did have has had
not no yes what which who whom whose why how when where there here i you he she we they me my your our their
el w fi f 3la 3n eh ezay leh mn men ya ana enta enty e7na homa da di dol kda bs ma3a lel""".split())

_AR_DIACRITICS = re.compile(r"[ً-ْـ]")
_WORD = re.compile(r"[\w؀-ۿ]+", re.U)


class StudyError(S.ServiceError):
    pass


# ---------- search ----------

def _norm(word: str) -> str:
    w = unicodedata.normalize("NFKC", word.lower())
    w = _AR_DIACRITICS.sub("", w)
    w = w.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ى", "ي").replace("ة", "ه")
    if w.isascii() and len(w) > 4:
        for suf in ("ies", "ing", "ed", "es", "s"):
            if w.endswith(suf) and len(w) - len(suf) >= 3:
                w = w[: -len(suf)] + ("y" if suf == "ies" else "")
                break
    return w


def tokens(text: str) -> list[str]:
    return [t for t in (_norm(w) for w in _WORD.findall(text or "")) if len(t) > 1 and t not in STOP]


_index_cache: dict[int, tuple[tuple, list]] = {}


def _index(db: Session, pid: int) -> list[tuple[MaterialChunk, Counter, int]]:
    """Tokenized chunks for a project, cached until its material changes."""
    stamp = tuple(db.execute(select(func.count(MaterialChunk.id), func.max(MaterialChunk.id))
                             .where(MaterialChunk.project_id == pid)).one())
    hit = _index_cache.get(pid)
    if hit and hit[0] == stamp:
        return hit[1]
    rows = db.scalars(select(MaterialChunk).where(MaterialChunk.project_id == pid).order_by(MaterialChunk.id)).all()
    idx = []
    for r in rows:
        tk = tokens(r.text)
        idx.append((r, Counter(tk), len(tk)))
    _index_cache[pid] = (stamp, idx)
    return idx


def search(db: Session, pid: int, query: str, k: int = TOP_K) -> list[tuple[float, MaterialChunk]]:
    """BM25 over the project's pages and slides."""
    idx = _index(db, pid)
    q = list(dict.fromkeys(tokens(query)))
    if not idx or not q:
        return []
    n = len(idx)
    avg = sum(L for _, _, L in idx) / n or 1
    df = {t: sum(1 for _, c, _ in idx if t in c) for t in q}
    k1, b = 1.4, 0.75
    scored = []
    for chunk, counts, length in idx:
        score = 0.0
        for t in q:
            f = counts.get(t)
            if not f:
                continue
            idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
            score += idf * f * (k1 + 1) / (f + k1 * (1 - b + b * length / avg))
        if score > 0:
            scored.append((score, chunk))
    scored.sort(key=lambda x: -x[0])
    return scored[:k]


def _pack(db: Session, hits: list[tuple[float, MaterialChunk]]) -> list[dict]:
    names = {m.id: m.filename for m in db.scalars(select(Material).where(Material.id.in_({c.material_id for _, c in hits})))}
    out, used = [], 0
    for _, c in hits:
        text = c.text.strip()
        if used + len(text) > SOURCE_BUDGET and out:
            break
        used += len(text)
        out.append({"n": len(out) + 1, "material_id": c.material_id, "filename": names.get(c.material_id, "slides"),
                    "page": c.page, "text": text})
    return out


def sources_for(db: Session, pid: int, question: str, k: int = 4) -> list[dict]:
    """Slides that clearly match a chat question, without any model call. Empty when nothing fits."""
    hits = [h for h in search(db, pid, question, k) if h[0] >= MIN_SCORE * 2]
    return _pack(db, hits)


def where(src: dict) -> str:
    label = "slide" if re.search(r"\.(pptx?|key)$", src["filename"], re.I) else "page"
    return f"{src['filename']}, {label} {src['page']}" if src["page"] else src["filename"]


def sources_block(sources: list[dict]) -> str:
    return "COURSE MATERIAL the squad added (numbered sources):\n" + "\n\n".join(
        f"[{s['n']}] ({where(s)})\n{s['text']}" for s in sources)


CITE_RULE = ("When you use the course material, cite it like [1] or [2] right after the sentence. "
             "Never cite a number that isn't listed. If the material doesn't answer it, say the slides don't cover it.")


def _search_words(question: str) -> str:
    """English search words for a question asked in Arabic or Franko (one quick model call)."""
    messages = [
        {"role": "system", "content": "You turn a student's question into search keywords for English lecture slides. "
                                       "The question may be Egyptian Arabic, Franko (Arabic in Latin letters) or English. "
                                       "Reply with 4 to 10 English keywords and technical terms, comma separated, nothing else."},
        {"role": "user", "content": question[:600]},
    ]
    try:
        return (ai._chat_completion(messages, None, smart=False).get("content") or "")[:300]
    except ai.AIError:
        return ""


def retrieve(db: Session, pid: int, question: str) -> list[dict]:
    hits = search(db, pid, question)
    weak = not hits or hits[0][0] < MIN_SCORE * 2 or re.search(r"[؀-ۿ]", question)
    if weak:
        words = _search_words(question)
        if words:
            more = search(db, pid, question + " " + words)
            seen = {c.id for _, c in hits}
            hits = sorted(hits + [h for h in more if h[1].id not in seen], key=lambda x: -x[0])[:TOP_K]
    return _pack(db, [h for h in hits if h[0] >= MIN_SCORE])


# ---------- material ----------

def _chunks(text: str) -> list[tuple[int, str]]:
    """Split extracted text at its [page N] / [slide N] markers, then by size."""
    parts = re.split(r"^\[(?:page|slide) (\d+)\]\s*$", text, flags=re.M)
    pieces: list[tuple[int, str]] = []
    if len(parts) > 1:
        if parts[0].strip():
            pieces.append((0, parts[0]))
        for i in range(1, len(parts), 2):
            pieces.append((int(parts[i]), parts[i + 1]))
    else:
        pieces = [(0, text)]
    out = []
    for page, body in pieces:
        body = body.strip()
        while body:
            if len(body) <= CHUNK_CHARS:
                out.append((page, body))
                break
            cut = body.rfind("\n", 0, CHUNK_CHARS)
            cut = cut if cut > CHUNK_CHARS // 2 else CHUNK_CHARS
            out.append((page, body[:cut].strip()))
            body = body[cut:].strip()
    return [(p, b) for p, b in out if len(b) > 20]


def add_material(db: Session, user: User, pid: int, filename: str, data: bytes, mime: str = "") -> Material:
    S.get_project(db, pid, user)
    try:
        text, kind = F.extract(filename, data, mime, max_pages=MAX_PAGES)
    except F.FileError as e:
        raise StudyError(400, str(e))
    chunks = _chunks(text)
    if not chunks:
        raise StudyError(400, "No text was found in that file.")
    m = Material(project_id=pid, user_id=user.id, filename=filename[-200:], kind=kind[:60],
                 pages=max((p for p, _ in chunks), default=0))
    db.add(m)
    db.flush()
    for page, body in chunks:
        db.add(MaterialChunk(material_id=m.id, project_id=pid, page=page, text=body))
    db.commit()
    return m


def add_from_chat(db: Session, user: User, pid: int, message_id: int) -> Material:
    msg = db.get(GroupMessage, message_id)
    if msg is None or msg.project_id != pid or not msg.media_id or msg.kind != "file":
        raise StudyError(404, "That file isn't in this chat anymore")
    md = db.get(ChatMedia, msg.media_id)
    if md is None:
        raise StudyError(404, "That file isn't in this chat anymore")
    return add_material(db, user, pid, md.filename, md.data, md.mime)


def material_out(db: Session, m: Material) -> dict:
    who = db.get(User, m.user_id) if m.user_id else None
    kind = re.sub(r"^slides, (\d+)$", lambda x: f"{x.group(1)} slides", m.kind or "")
    return {"id": m.id, "filename": m.filename, "kind": kind, "pages": m.pages,
            "added_by": who.name.split()[0] if who else None, "user_id": m.user_id, "created_at": S.iso(m.created_at)}


def materials(db: Session, user: User, pid: int) -> list[dict]:
    S.get_project(db, pid, user)
    rows = db.scalars(select(Material).where(Material.project_id == pid).order_by(Material.id.desc())).all()
    return [material_out(db, m) for m in rows]


def remove_material(db: Session, user: User, pid: int, material_id: int):
    S.get_project(db, pid, user)
    m = db.get(Material, material_id)
    if m is None or m.project_id != pid:
        raise StudyError(404, "Not found")
    if m.user_id != user.id and S.project_role(db, pid, user) != "admin":
        raise StudyError(403, "Only the person who added it or a project admin can remove it")
    for c in db.scalars(select(MaterialChunk).where(MaterialChunk.material_id == m.id)):
        db.delete(c)
    db.delete(m)
    db.commit()


def _need_material(db: Session, pid: int):
    if not db.scalar(select(func.count(Material.id)).where(Material.project_id == pid)):
        raise StudyError(400, "Add the course slides first, then ask.")


# ---------- asking ----------

ASK_SYSTEM = """You are Khotta, a patient, sharp teaching assistant for the course «{name}».
A student asks about the course. Answer like the best TA they've had:

1. Start with the direct answer in one or two sentences.
2. Then explain why, in plain words, building from what the slides say. Use a small example, analogy or
   step by step working when it helps. For maths or code, show the steps.
3. Every fact from the course material gets a citation like [2] right after it. Only cite numbers listed below.
4. Use only the sources for course facts. If they don't answer the question, say "Your slides don't cover this"
   and say which nearby topic they do cover. You may then add a short general explanation, starting with
   "Not from your slides:".
5. If the question is ambiguous, answer the most likely reading and say which one you picked.
6. If the sources disagree with each other, point it out.
7. Keep it short: under 180 words unless the student asks for more. No headers, no tables.
Technical terms stay in English even when you reply in Arabic.

{language_rule}

{sources}"""


def ask(db: Session, user: User, pid: int, question: str) -> dict:
    p = S.get_project(db, pid, user)
    question = (question or "").strip()
    if not question:
        raise StudyError(400, "Ask something first")
    _need_material(db, pid)
    sources = retrieve(db, pid, question)
    if not sources:
        return {"answer": "Your slides don't seem to cover this. Try other words, or add the lecture that covers it.",
                "sources": []}
    rule = ai.LANGUAGE_RULE.get(user.ai_language or "en", ai.LANGUAGE_RULE["en"])
    system = ASK_SYSTEM.format(name=p.name, language_rule=rule, sources=sources_block(sources))
    try:
        reply = ai._chat_completion([{"role": "system", "content": system}, {"role": "user", "content": question[:2000]}],
                                    None, smart=True)
    except ai.AIError as e:
        raise StudyError(e.status, e.message)
    answer = ai.tidy((reply.get("content") or "").strip()) or "I couldn't answer that. Try asking another way."
    cited = {int(n) for n in re.findall(r"\[(\d+)\]", answer)}
    return {"answer": answer,
            "sources": [{**{k: s[k] for k in ("n", "material_id", "filename", "page")}, "where": where(s),
                         "cited": s["n"] in cited, "snippet": s["text"][:280]} for s in sources]}


# ---------- quizzes ----------

QUIZ_TOOL = {"type": "function", "function": {
    "name": "submit_quiz",
    "description": "The quiz questions.",
    "parameters": {"type": "object", "required": ["questions"], "properties": {"questions": {"type": "array", "items": {
        "type": "object", "required": ["question", "options", "answer", "explain", "source"],
        "properties": {
            "question": {"type": "string"},
            "options": {"type": "array", "items": {"type": "string"}, "description": "exactly 4 options"},
            "answer": {"type": "integer", "description": "index 0 to 3 of the correct option"},
            "explain": {"type": "string", "description": "one or two sentences on why, citing the source like [2]"},
            "source": {"type": "integer", "description": "the source number this question tests"},
        }}}}},
}}

CHECK_TOOL = {"type": "function", "function": {
    "name": "submit_checks",
    "description": "Your verdict on each question.",
    "parameters": {"type": "object", "required": ["checks"], "properties": {"checks": {"type": "array", "items": {
        "type": "object", "required": ["index", "ok", "answer"],
        "properties": {
            "index": {"type": "integer"},
            "ok": {"type": "boolean", "description": "true if the sources support exactly one option; false if they don't settle it or two could be right"},
            "answer": {"type": "integer", "description": "index of the option the sources support (may differ from the marked one)"},
            "note": {"type": "string"},
        }}}}},
}}

QUIZ_SYSTEM = """You write exam practice for university students from their own course material.
Write {count} multiple choice questions{topic}. Rules:
- Test understanding, not trivia: why things happen, how parts connect, applying an idea to a small case,
  spotting the wrong statement, reading a short code or formula. Mix easy, medium and hard.
- Every question comes from one numbered source below, and its answer must be supported by that source.
- 4 options, exactly one correct. Wrong options are believable mistakes a student would make, similar length,
  never "all of the above" or "none of the above".
- Put the correct answer in different positions across questions.
- Questions and options in English (the course language). The explanation cites the source like [2].
- Don't repeat a question.

{sources}"""

CHECK_SYSTEM = """You are a strict examiner checking a practice quiz against the course material.
For each question, using ONLY the numbered sources: do the sources support exactly one option? Then ok is true and
answer is that option's index, even when it isn't the marked one. If the sources don't settle it, or two options
could be right, ok is false.

{sources}"""


def _structured(messages: list[dict], tool: dict) -> dict:
    """A forced tool call, on Claude's smart model when set up, otherwise Groq with more thinking."""
    name = tool["function"]["name"]
    if C.enabled():
        try:
            reply = C.complete(messages, [tool], smart=True, force=name)
            return _args_of(reply, name)
        except C.ClaudeError as e:
            if not get_settings().ai_api_key:
                raise StudyError(e.status, e.message)
    s = get_settings()
    body = {"model": s.ai_chat_model, "messages": messages, "temperature": 0.4, "tools": [tool],
            "tool_choice": {"type": "function", "function": {"name": name}}}
    if s.ai_chat_model.startswith("openai/gpt-oss"):
        body["reasoning_effort"] = "high"
    try:
        with httpx.Client(timeout=150) as c:
            r = c.post(f"{s.ai_base_url}/chat/completions", headers=ai._headers(), json=body)
    except httpx.HTTPError as e:
        raise StudyError(503, "Couldn't reach the AI service. Try again.") from e
    if r.status_code == 429:
        raise StudyError(429, "Khotta hit the free-tier limit. Wait a minute and try again.")
    if r.status_code >= 400:
        raise StudyError(502, "Khotta couldn't write the quiz. Try again.")
    return _args_of(r.json()["choices"][0]["message"], name)


def _args_of(message: dict, name: str) -> dict:
    for call in message.get("tool_calls") or []:
        if call["function"]["name"] == name:
            return ai._parse_args(call["function"].get("arguments"))
    return {}


def _quiz_sources(db: Session, pid: int, topic: str, material_id: int | None, want: int) -> list[dict]:
    if topic:
        return retrieve(db, pid, topic)
    idx = [(1.0, c) for c, _, L in _index(db, pid) if L >= 8 and (material_id is None or c.material_id == material_id)]
    if not idx:
        return []
    random.shuffle(idx)
    return _pack(db, idx[: max(4, min(8, want + 2))])


def quiz(db: Session, user: User, pid: int, count: int = 5, topic: str = "", material_id: int | None = None) -> dict:
    S.get_project(db, pid, user)
    _need_material(db, pid)
    count = max(3, min(10, int(count or 5)))
    sources = _quiz_sources(db, pid, (topic or "").strip(), material_id, count)
    if not sources:
        raise StudyError(400, "There isn't enough text in that material for a quiz.")
    block = sources_block(sources)
    topic_txt = f" about: {topic.strip()[:200]}" if topic and topic.strip() else ""
    draft = _structured([{"role": "system", "content": QUIZ_SYSTEM.format(count=count + 2, topic=topic_txt, sources=block)},
                         {"role": "user", "content": "Write the quiz."}], QUIZ_TOOL).get("questions") or []

    qs = []
    for q in draft:
        opts = [str(o).strip() for o in (q.get("options") or [])][:4]
        try:
            ans = int(q.get("answer"))
        except (TypeError, ValueError):
            continue
        if len(opts) != 4 or len({o.lower() for o in opts}) != 4 or not 0 <= ans < 4 or not str(q.get("question", "")).strip():
            continue
        qs.append({"question": str(q["question"]).strip(), "options": opts, "answer": ans,
                   "explain": str(q.get("explain") or "").strip(), "source": int(q.get("source") or 0)})
    if not qs:
        raise StudyError(502, "Khotta couldn't write good questions from that. Try a topic, or add more slides.")

    # Second pass: a strict check against the same sources. Unsupported questions are dropped.
    listing = "\n\n".join(f"Question {i}: {q['question']}\n" + "\n".join(f"  {j}. {o}" for j, o in enumerate(q["options"]))
                          + f"\nMarked answer: {q['answer']}" for i, q in enumerate(qs))
    try:
        checks = _structured([{"role": "system", "content": CHECK_SYSTEM.format(sources=block)},
                              {"role": "user", "content": listing}], CHECK_TOOL).get("checks") or []
    except StudyError:
        checks = []  # the check is a bonus; without it the quiz still goes out
    verdict = {int(c.get("index", -1)): c for c in checks if isinstance(c, dict)}
    kept = []
    for i, q in enumerate(qs):
        v = verdict.get(i)
        if v is not None:
            if not v.get("ok"):
                continue
            if isinstance(v.get("answer"), int) and 0 <= v["answer"] < 4 and v["answer"] != q["answer"]:
                q["answer"] = v["answer"]  # the checker found the supported option
                q["explain"] = (v.get("note") or q["explain"]).strip()
        src = next((s for s in sources if s["n"] == q["source"]), None)
        q["where"] = where(src) if src else None
        kept.append(q)
    if not kept:
        raise StudyError(502, "The questions didn't pass the check against your slides. Try again or pick a topic.")
    return {"questions": kept[:count], "checked": bool(checks),
            "sources": [{"n": s["n"], "where": where(s)} for s in sources]}


def overview(db: Session, user: User, pid: int) -> dict:
    p = S.get_project(db, pid, user)
    return {"project_id": p.id, "name": p.name, "exam_at": S.iso(p.deadline),
            "materials": materials(db, user, pid), "brain": ai.brain()}
