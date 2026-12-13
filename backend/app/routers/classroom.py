"""Google Classroom: link your classes to projects and pull their deadlines in as tasks."""

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import classroom as CR
from ..auth import current_user
from ..db import get_db
from ..models import User

router = APIRouter(prefix="/api/classroom", tags=["classroom"])


class SyncIn(BaseModel):
    access_token: str | None = Field(default=None, max_length=4096)  # none: use the saved connection


class ConnectIn(BaseModel):
    code: str = Field(min_length=1, max_length=2048)


class LinkIn(BaseModel):
    course_id: str = Field(min_length=1, max_length=64)
    course_name: str = Field(default="", max_length=200)
    project_id: int | None = None
    new_project: bool = False


class LinksIn(BaseModel):
    links: list[LinkIn] = Field(max_length=CR.MAX_COURSES)


@router.get("")
def status(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return CR.status(db, user)


@router.post("/sync")
def sync(body: SyncIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """With a Google token: uses it for this one sync and never stores it. Without: uses the saved connection."""
    try:
        out = CR.sync(db, user, body.access_token) if body.access_token else CR.sync_saved(db, user)
    except CR.Disconnected:
        db.commit()  # the dead connection is gone
        raise
    db.commit()
    return out


@router.post("/connect")
def connect(body: ConnectIn, user: User = Depends(current_user), db: Session = Depends(get_db),
            origin: str | None = Header(default=None), x_requested_with: str | None = Header(default=None)):
    """Automatic sync: swaps Google's one-time code for a refresh token (stored encrypted) and syncs."""
    if x_requested_with != "XmlHttpRequest":  # Google's recommended check for popup codes
        raise HTTPException(400, "Bad request")
    out = CR.connect(db, user, body.code, origin or "")
    db.commit()
    return out


@router.delete("/connect")
def disconnect(user: User = Depends(current_user), db: Session = Depends(get_db)):
    CR.disconnect(db, user)
    db.commit()
    return CR.status(db, user)


@router.put("/links")
def links(body: LinksIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    CR.save_links(db, user, [link.model_dump() for link in body.links])
    db.commit()
    return CR.status(db, user)
