"""Turn an attached file into text the assistant can plan from.

Supports PDF, Word, PowerPoint, plain text formats, and images (read by a vision model).
The free AI tier has a small tokens-per-minute budget, so long files are condensed:
the start of the document plus every line that looks like a requirement, date or deliverable.
"""

import base64
import io
import re

import httpx

from .config import get_settings

MAX_BYTES = 15 * 1024 * 1024
BUDGET = 12000          # characters of file text sent with the first message
FOLLOWUP_BUDGET = 6000  # characters re-sent on later messages about the same file

TEXT_EXT = {".txt", ".md", ".csv", ".json", ".py", ".js", ".ts", ".java", ".c", ".cpp", ".h", ".sql", ".yaml", ".yml", ".html"}
IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".heic", ".gif"}

KEY_LINE = re.compile(
    r"(deadline|due|submit|submission|deliverable|requirement|must|should|shall|grade|marks?|points|%|"
    r"week|phase|milestone|demo|presentation|report|team|group|section|part|task|objective|"
    r"\b\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?\b|"
    r"\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|"
    r"\b(sat|sun|mon|tue|wed|thu|fri)[a-z]*\b|"
    r"^\s*(\d+[.)]|[-*•▪●]|[a-z][.)])\s)",
    re.I,
)


class FileError(Exception):
    pass


def _ext(name: str) -> str:
    m = re.search(r"\.[A-Za-z0-9]+$", name or "")
    return m.group(0).lower() if m else ""


def _pdf(data: bytes, max_pages: int = 60) -> tuple[str, str]:
    from pypdf import PdfReader
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            reader.decrypt("")
        pages = [p.extract_text() or "" for p in reader.pages[:max_pages]]
    except Exception as e:  # pypdf raises many kinds of errors on broken files
        raise FileError("That PDF couldn't be read. Try exporting it again.") from e
    text = "\n\n".join(f"[page {i + 1}]\n{t.strip()}" for i, t in enumerate(pages) if t.strip())
    if not text.strip():
        raise FileError("That PDF has no text layer (it's probably a scan). Send a photo of the pages instead.")
    return text, f"PDF, {len(reader.pages)} page{'s' if len(reader.pages) != 1 else ''}"


def _docx(data: bytes) -> tuple[str, str]:
    import docx
    try:
        d = docx.Document(io.BytesIO(data))
    except Exception as e:
        raise FileError("That Word file couldn't be read.") from e
    lines = []
    for p in d.paragraphs:
        t = p.text.strip()
        if not t:
            continue
        style = (p.style.name or "").lower() if p.style is not None else ""
        lines.append(("# " if style.startswith("heading") or style == "title" else "") + t)
    for table in d.tables:
        for row in table.rows:
            cells = [c.text.strip() for c in row.cells]
            if any(cells):
                lines.append(" | ".join(cells))
    return "\n".join(lines), "Word document"


def _pptx(data: bytes) -> tuple[str, str]:
    from pptx import Presentation
    try:
        prs = Presentation(io.BytesIO(data))
    except Exception as e:
        raise FileError("That PowerPoint file couldn't be read.") from e
    out = []
    for i, slide in enumerate(prs.slides, 1):
        bits = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                t = "\n".join(p.text for p in shape.text_frame.paragraphs if p.text.strip())
                if t.strip():
                    bits.append(t.strip())
        if bits:
            out.append(f"[slide {i}]\n" + "\n".join(bits))
    return "\n\n".join(out), f"slides, {len(prs.slides)}"


IMAGE_PROMPT = ("Copy all the text in this image exactly, keeping lists, tables and dates. "
                "If it's a diagram or a whiteboard, describe its parts and how they connect. No commentary.")


def _image(data: bytes, content_type: str) -> tuple[str, str]:
    from . import claude as C
    s = get_settings()
    mime = content_type if content_type.startswith("image/") else "image/jpeg"
    url = f"data:{mime};base64,{base64.b64encode(data).decode()}"
    if C.enabled() and mime in ("image/jpeg", "image/png", "image/gif", "image/webp"):
        try:
            text = C.read_image(url, IMAGE_PROMPT)
            if text:
                return text, "image"
        except (C.ClaudeError, httpx.HTTPError):
            pass  # fall back to Groq below
    if not s.ai_api_key:
        raise FileError("Reading images needs the AI key.")
    body = {
        "model": s.ai_vision_model,
        "temperature": 0,
        "max_completion_tokens": 2000,
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": IMAGE_PROMPT},
            {"type": "image_url", "image_url": {"url": url}},
        ]}],
    }
    try:
        with httpx.Client(timeout=60) as c:
            r = c.post(f"{s.ai_base_url}/chat/completions", json=body,
                       headers={"Authorization": f"Bearer {s.ai_api_key}"})
    except httpx.HTTPError as e:
        raise FileError("Couldn't reach the AI service to read the image.") from e
    if r.status_code == 413:
        raise FileError("That image is too large. Send a smaller screenshot.")
    if r.status_code >= 400:
        raise FileError("Photos can't be read right now. Send the brief as a PDF, Word file or text instead.")
    text = (r.json()["choices"][0]["message"].get("content") or "").strip()
    if not text:
        raise FileError("No text was found in that image.")
    return text, "image"


def extract(filename: str, data: bytes, content_type: str = "", max_pages: int = 60) -> tuple[str, str]:
    """Returns (text, kind)."""
    if not data:
        raise FileError("That file is empty.")
    if len(data) > MAX_BYTES:
        raise FileError("That file is over 15 MB. Send a smaller one.")
    ext = _ext(filename)
    ct = (content_type or "").lower()
    if ext == ".pdf" or ct == "application/pdf":
        text, kind = _pdf(data, max_pages)
    elif ext == ".docx":
        text, kind = _docx(data)
    elif ext == ".pptx":
        text, kind = _pptx(data)
    elif ext in IMAGE_EXT or ct.startswith("image/"):
        if len(data) > 4 * 1024 * 1024:
            raise FileError("Images must be under 4 MB. Send a screenshot instead of the full photo.")
        text, kind = _image(data, ct)
    elif ext in TEXT_EXT or ct.startswith("text/"):
        text, kind = data.decode("utf-8", errors="replace"), "text file"
    elif ext in (".doc", ".ppt", ".xls", ".xlsx", ".pages", ".key"):
        raise FileError("Save it as PDF first, then attach it. Khotta reads PDF, Word (.docx), PowerPoint (.pptx), text and images.")
    else:
        raise FileError("Khotta reads PDF, Word (.docx), PowerPoint (.pptx), text files and images.")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        raise FileError("No text was found in that file.")
    return text, kind


def condense(text: str, budget: int = BUDGET) -> tuple[str, bool]:
    """Fit text into the budget. Returns (text, was_condensed)."""
    if len(text) <= budget:
        return text, False
    head_size = budget // 3
    head = text[:head_size]
    rest_lines = text[head_size:].splitlines()
    picked, used = [], 0
    room = budget - head_size - 200
    for line in rest_lines:
        line = line.strip()
        if not line:
            continue
        if line.startswith(("[page", "[slide", "#")) or KEY_LINE.search(line):
            if used + len(line) + 1 > room:
                break
            picked.append(line)
            used += len(line) + 1
    body = head + "\n\n[... the rest is condensed to the headings, requirements, dates and lists ...]\n" + "\n".join(picked)
    return body, True
