"""Instant updates over a WebSocket: new chat messages, reactions and "typing".

The app opens one socket at /api/ws and sends its sign-in token as the first message. The
server only says "something changed in chat N" (and who is typing); the app then loads the
chat as usual, so permissions stay in one place. If the socket drops, the app falls back to
polling. One process holds the connections, which fits Khotta's single Render instance; more
instances would need a shared broker (Redis pub/sub or Postgres LISTEN/NOTIFY).
"""

import asyncio
import json
import logging

import jwt
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from .config import get_settings
from .db import SessionLocal
from .models import ProjectMember, User

log = logging.getLogger("khotta.realtime")
router = APIRouter()

AUTH_TIMEOUT = 10  # seconds to send the token after connecting


class Hub:
    def __init__(self):
        self.conns: dict[int, set[WebSocket]] = {}
        self.loop: asyncio.AbstractEventLoop | None = None

    def add(self, uid: int, ws: WebSocket):
        self.loop = asyncio.get_running_loop()
        self.conns.setdefault(uid, set()).add(ws)

    def remove(self, uid: int, ws: WebSocket):
        s = self.conns.get(uid)
        if s:
            s.discard(ws)
            if not s:
                self.conns.pop(uid, None)

    def online(self, uid: int) -> bool:
        return bool(self.conns.get(uid))

    async def _send(self, ws: WebSocket, event: dict):
        try:
            await ws.send_text(json.dumps(event))
        except Exception:  # a dead socket; its own loop removes it
            pass

    def publish(self, user_ids, event: dict):
        """Safe from request threads and from the event loop itself."""
        loop = self.loop
        if loop is None or loop.is_closed():
            return
        targets = [ws for uid in set(user_ids) for ws in list(self.conns.get(uid, ()))]
        if not targets:
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        for ws in targets:
            if running is loop:
                loop.create_task(self._send(ws, event))
            else:
                asyncio.run_coroutine_threadsafe(self._send(ws, event), loop)


hub = Hub()


def project_member_ids(db, pid: int) -> list[int]:
    return list(db.scalars(select(ProjectMember.user_id).where(ProjectMember.project_id == pid)).all())


def chat_changed(db, pid: int, reason: str = "message"):
    """Tell everyone in the project that its chat changed."""
    hub.publish(project_member_ids(db, pid), {"type": "chat", "project_id": pid, "reason": reason})


def _user_from(token: str) -> int | None:
    try:
        payload = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
        uid = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        return None
    with SessionLocal() as db:
        return uid if db.get(User, uid) else None


@router.websocket("/api/ws")
async def socket(ws: WebSocket):
    await ws.accept()
    try:
        first = await asyncio.wait_for(ws.receive_text(), AUTH_TIMEOUT)
        uid = _user_from((json.loads(first) or {}).get("token", ""))
    except (asyncio.TimeoutError, ValueError, AttributeError, WebSocketDisconnect):
        uid = None
    if uid is None:
        await ws.close(code=4401)
        return
    hub.add(uid, ws)
    await ws.send_text(json.dumps({"type": "ready"}))
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if msg.get("type") == "ping":
                await ws.send_text('{"type":"pong"}')
            elif msg.get("type") == "typing":
                pid = int(msg.get("project_id") or 0)
                with SessionLocal() as db:
                    members = project_member_ids(db, pid)
                if uid in members:
                    hub.publish([m for m in members if m != uid],
                                {"type": "typing", "project_id": pid, "user_id": uid})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        hub.remove(uid, ws)
