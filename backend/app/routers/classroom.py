"""Google Classroom: link your classes to projects and pull their deadlines in as tasks."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import classroom as CR
from ..auth import current_user
from ..db import get_db
from ..models import User

router = APIRouter(prefix="/api/classroom", tags=["classroom"])


class SyncIn(BaseModel):
    access_token: str = Field(min_length=1, max_length=4096)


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
    """Uses the Google token for this one sync and never stores it."""
    out = CR.sync(db, user, body.access_token)
    db.commit()
    return out


@router.put("/links")
def links(body: LinksIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    CR.save_links(db, user, [link.model_dump() for link in body.links])
    db.commit()
    return CR.status(db, user)
