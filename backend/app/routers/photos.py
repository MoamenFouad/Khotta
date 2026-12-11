"""Profile photos (your own) and project photos (anyone in the project)."""

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import photos as P
from .. import services as S
from ..auth import current_user
from ..db import get_db
from ..models import Photo, Project, User
from .auth_routes import me_out

router = APIRouter(prefix="/api", tags=["photos"])


def _read(file: UploadFile) -> bytes:
    data = file.file.read(P.MAX_BYTES + 1)
    if len(data) > P.MAX_BYTES:
        raise HTTPException(413, "That photo is too big, the limit is 12 MB")
    return data


def _put(db: Session, kind: str, owner_id: int, data: bytes) -> None:
    row = db.scalar(select(Photo).where(Photo.kind == kind, Photo.owner_id == owner_id))
    if row is None:
        db.add(Photo(kind=kind, owner_id=owner_id, data=data))
    else:
        row.data = data


def drop_project_photos(db: Session, project_id: int) -> None:
    db.execute(delete(Photo).where(Photo.kind.in_(("project", "project_thumb")), Photo.owner_id == project_id))


@router.put("/auth/me/photo")
def set_my_photo(file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_db)):
    try:
        webp = P.user_photo(_read(file))
    except P.PhotoError as e:
        raise HTTPException(400, str(e)) from e
    _put(db, "user", user.id, webp)
    user.photo_version = (user.photo_version or 0) + 1
    db.commit()
    return me_out(user)


@router.delete("/auth/me/photo")
def remove_my_photo(user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.execute(delete(Photo).where(Photo.kind == "user", Photo.owner_id == user.id))
    user.photo_version = 0
    db.commit()
    return me_out(user)


@router.put("/projects/{project_id}/photo")
def set_project_photo(project_id: int, file: UploadFile = File(...), user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    p = S.get_project(db, project_id, user)  # anyone in the project
    try:
        cover, thumb = P.project_photos(_read(file))
    except P.PhotoError as e:
        raise HTTPException(400, str(e)) from e
    _put(db, "project", p.id, cover)
    _put(db, "project_thumb", p.id, thumb)
    p.photo_version = (p.photo_version or 0) + 1
    S.log_activity(db, p.id, user, "project_photo")
    db.commit()
    return S.project_out(db, p, user)


@router.delete("/projects/{project_id}/photo")
def remove_project_photo(project_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    p = S.get_project(db, project_id, user)
    drop_project_photos(db, p.id)
    p.photo_version = 0
    S.log_activity(db, p.id, user, "project_photo_removed")
    db.commit()
    return S.project_out(db, p, user)


@router.get("/photos/{kind}/{owner_id}/{version}")
def get_photo(kind: str, owner_id: int, version: int, s: str = Query(""), db: Session = Depends(get_db)):
    """Signed link, no sign-in header, so <img> tags work. Each upload gets a new version, so cache it forever."""
    if not P.valid(kind, owner_id, version, s):
        raise HTTPException(404, "Photo not found")
    current = db.get(User, owner_id) if kind == "user" else db.get(Project, owner_id)
    if current is None or (current.photo_version or 0) != version:
        raise HTTPException(404, "Photo not found")
    row = db.scalar(select(Photo).where(Photo.kind == kind, Photo.owner_id == owner_id))
    if row is None:
        raise HTTPException(404, "Photo not found")
    return Response(row.data, media_type=row.mime,
                    headers={"Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"})
