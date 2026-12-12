"""Course material and exam prep for a project: add slides, ask them questions, take checked quizzes."""

from fastapi import APIRouter, Depends, File, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import files as F
from .. import study as ST
from ..auth import current_user
from ..db import get_db
from ..models import User

router = APIRouter(prefix="/api/projects/{project_id}/study", tags=["study"])


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=2000)


class QuizIn(BaseModel):
    count: int = 5
    topic: str = ""
    material_id: int | None = None


@router.get("")
def overview(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ST.overview(db, user, project_id)


@router.post("/materials")
def add(project_id: int, file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    data = file.file.read(F.MAX_BYTES + 1)
    m = ST.add_material(db, user, project_id, (file.filename or "slides")[-200:], data, file.content_type or "")
    return ST.material_out(db, m)


@router.post("/materials/from-chat/{message_id}")
def add_from_chat(project_id: int, message_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A file someone sent in the project's chat, added to the study material."""
    return ST.material_out(db, ST.add_from_chat(db, user, project_id, message_id))


@router.delete("/materials/{material_id}")
def remove(project_id: int, material_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    ST.remove_material(db, user, project_id, material_id)
    return {"ok": True}


@router.post("/ask")
def ask(project_id: int, body: AskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ST.ask(db, user, project_id, body.question)


@router.post("/quiz")
def quiz(project_id: int, body: QuizIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    return ST.quiz(db, user, project_id, body.count, body.topic, body.material_id)
