"""GitHub: connect your account and get what needs you (assigned, reviews, mentions) as tasks."""

import html

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from .. import github_sync as GH
from ..auth import current_user
from ..db import get_db
from ..models import User

router = APIRouter(prefix="/api/github", tags=["github"])


@router.get("")
def status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return GH.status(db, user)


@router.post("/start")
def start(user: User = Depends(current_user)):
    """GitHub's sign-in link for this person, with a signed state that's good for 15 minutes."""
    return GH.start(user)


def _page(title: str, text: str, ok: bool) -> HTMLResponse:
    """What GitHub's sign-in window shows when it comes back: tells the app and closes itself."""
    flag = "true" if ok else "false"
    body = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Khotta</title>
<style>body{{font-family:-apple-system,system-ui,sans-serif;background:#FBF5EC;color:#14213D;text-align:center;padding:72px 28px}}
h1{{font-size:22px;margin:0 0 8px}}p{{color:#4B556E;line-height:1.45}}a{{color:#2A3D6B;font-weight:600}}
@media(prefers-color-scheme:dark){{body{{background:#0C1222;color:#F7F0E5}}p{{color:#BCC0CC}}a{{color:#B6C3EA}}}}</style></head>
<body><h1>{html.escape(title)}</h1><p>{html.escape(text)}</p><p><a href="/settings">Back to Khotta</a></p>
<script>try{{if(window.opener)window.opener.postMessage({{khotta:"github",ok:{flag}}},location.origin)}}catch(e){{}}
if(window.opener)setTimeout(function(){{window.close()}},{'600' if ok else '4000'})</script></body></html>"""
    return HTMLResponse(body, status_code=200 if ok else 400, headers={"Cache-Control": "no-store"})


@router.get("/callback", response_class=HTMLResponse)
def callback(code: str = "", state: str = "", error: str = "", db: Session = Depends(get_db)):
    """GitHub sends the person here after they allow (or cancel) Khotta. No Khotta sign-in: the state says who."""
    if error:
        return _page("GitHub not connected", "You cancelled on GitHub. Nothing changed.", False)
    try:
        _, out = GH.connect(db, code, state)
    except GH.GitHubError as e:
        db.rollback()
        return _page("GitHub not connected", e.message, False)
    db.commit()
    n = out["added"]
    return _page("GitHub connected", f"{n} thing{'s' if n != 1 else ''} that need you came in as tasks. "
                 "You can close this and go back to Khotta." if n else
                 "Nothing needs you right now. New reviews, issues and mentions will show up as tasks.", True)


@router.post("/sync")
def sync(user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        out = GH.sync_now(db, user)
    except GH.Disconnected:
        db.commit()  # the dead connection is gone
        raise
    db.commit()
    return {**out, "status": GH.status(db, user)}


@router.post("/refresh")
def refresh(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Called when the app opens: checks GitHub if it's been a minute and GitHub allows it."""
    out = GH.refresh(db, user)
    db.commit()
    return out


@router.delete("/connect")
def disconnect(user: User = Depends(current_user), db: Session = Depends(get_db)):
    GH.disconnect(db, user)
    db.commit()
    return GH.status(db, user)
