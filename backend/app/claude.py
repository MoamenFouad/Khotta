"""Claude as the assistant's brain, behind the same interface as the Groq call.

The rest of the code speaks the OpenAI chat format (messages with tool_calls, role "tool"
results). This module translates that to Anthropic's Messages API and back, so switching
brains is one setting: when ANTHROPIC_API_KEY is set, Claude answers; otherwise Groq does.

Haiku handles quick chat; Sonnet handles planning (files, repos, "plan this project").
"""

import json
import logging

import httpx

from .config import get_settings

log = logging.getLogger("khotta.claude")

API = "https://api.anthropic.com/v1/messages"
VERSION = "2023-06-01"


class ClaudeError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def enabled() -> bool:
    return bool(get_settings().anthropic_api_key)


def to_anthropic(messages: list[dict], tools: list[dict] | None) -> dict:
    """OpenAI-style messages and tools -> Anthropic system, messages and tools."""
    system_parts: list[str] = []
    out: list[dict] = []

    def push(role: str, blocks: list[dict]):
        if not blocks:
            return
        if out and out[-1]["role"] == role:  # Claude needs user and assistant turns to alternate
            out[-1]["content"].extend(blocks)
        else:
            out.append({"role": role, "content": list(blocks)})

    for m in messages:
        role = m.get("role")
        if role == "system":
            if m.get("content"):
                system_parts.append(m["content"])
        elif role == "user":
            push("user", [{"type": "text", "text": m.get("content") or "(empty)"}])
        elif role == "assistant":
            blocks = []
            if (m.get("content") or "").strip():
                blocks.append({"type": "text", "text": m["content"]})
            for call in m.get("tool_calls") or []:
                fn = call["function"]
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except ValueError:
                    args = {}
                blocks.append({"type": "tool_use", "id": call["id"], "name": fn["name"], "input": args if isinstance(args, dict) else {}})
            push("assistant", blocks)
        elif role == "tool":
            push("user", [{"type": "tool_result", "tool_use_id": m["tool_call_id"], "content": m.get("content") or ""}])

    while out and out[0]["role"] != "user":  # the conversation must start with the user
        out.pop(0)
    if not out:
        out = [{"role": "user", "content": [{"type": "text", "text": "Hi"}]}]

    body: dict = {"system": "\n\n".join(system_parts), "messages": out}
    if tools:
        body["tools"] = [{"name": t["function"]["name"], "description": t["function"].get("description", ""),
                          "input_schema": t["function"]["parameters"]} for t in tools]
    return body


def from_anthropic(data: dict) -> dict:
    """Anthropic response -> OpenAI-style assistant message."""
    text = "\n".join(b["text"] for b in data.get("content", []) if b.get("type") == "text").strip()
    calls = [{"id": b["id"], "type": "function",
              "function": {"name": b["name"], "arguments": json.dumps(b.get("input") or {}, ensure_ascii=False)}}
             for b in data.get("content", []) if b.get("type") == "tool_use"]
    msg: dict = {"role": "assistant", "content": text or None}
    if calls:
        msg["tool_calls"] = calls
    return msg


def complete(messages: list[dict], tools: list[dict] | None, smart: bool = False, force: str | None = None) -> dict:
    s = get_settings()
    body = to_anthropic(messages, tools)
    body.update({"model": s.anthropic_smart_model if smart else s.anthropic_fast_model,
                 "max_tokens": 8192 if force else (4096 if smart else 2048), "temperature": 0.3})
    if force:
        body["tool_choice"] = {"type": "tool", "name": force}
    headers = {"x-api-key": s.anthropic_api_key, "anthropic-version": VERSION, "content-type": "application/json"}
    try:
        with httpx.Client(timeout=120) as c:
            r = c.post(API, headers=headers, json=body)
    except httpx.HTTPError as e:
        raise ClaudeError(503, "Couldn't reach Claude right now.") from e
    if r.status_code >= 400:
        try:
            detail = r.json().get("error", {}).get("message", "")
        except ValueError:
            detail = r.text[:200]
        log.warning("Claude %s: %s", r.status_code, detail)
        if r.status_code in (401, 403):
            raise ClaudeError(503, "The Claude key was rejected. Check ANTHROPIC_API_KEY on the server.")
        if r.status_code == 429:
            raise ClaudeError(429, "The assistant is busy. Try again in a minute.")
        if r.status_code == 400 and "credit" in detail.lower():
            raise ClaudeError(503, "The Claude account is out of credit.")
        raise ClaudeError(r.status_code if r.status_code < 500 else 503, "Claude couldn't answer right now.")
    return from_anthropic(r.json())


def read_image(data_url: str, prompt: str) -> str:
    """Text from an image, using the fast model's vision."""
    s = get_settings()
    media, b64 = data_url.split(";base64,", 1)
    body = {"model": s.anthropic_fast_model, "max_tokens": 2000, "messages": [{"role": "user", "content": [
        {"type": "image", "source": {"type": "base64", "media_type": media.removeprefix("data:"), "data": b64}},
        {"type": "text", "text": prompt}]}]}
    headers = {"x-api-key": s.anthropic_api_key, "anthropic-version": VERSION, "content-type": "application/json"}
    with httpx.Client(timeout=60) as c:
        r = c.post(API, headers=headers, json=body)
    if r.status_code >= 400:
        raise ClaudeError(r.status_code, "Claude couldn't read the image.")
    return (from_anthropic(r.json()).get("content") or "").strip()
