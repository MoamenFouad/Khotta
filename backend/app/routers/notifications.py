from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..auth import current_user
from ..config import get_settings
from ..db import get_db
from ..models import Notification, PushSubscription, User, utcnow
from ..push import notify, push_enabled, send_push
from ..services import iso

router = APIRouter(prefix="/api", tags=["notifications"])


class SubKeys(BaseModel):
    p256dh: str
    auth: str


class SubscriptionIn(BaseModel):
    endpoint: str
    keys: SubKeys


class EndpointIn(BaseModel):
    endpoint: str


@router.get("/notifications")
def inbox(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Notification).where(Notification.user_id == user.id)
                      .order_by(Notification.created_at.desc()).limit(60)).all()
    unread = db.scalar(select(func.count()).select_from(Notification)
                       .where(Notification.user_id == user.id, Notification.read_at.is_(None))) or 0
    return {
        "unread": unread,  # all of them, not just the 60 shown
        "items": [{"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "url": n.url,
                   "read": n.read_at is not None, "created_at": iso(n.created_at)} for n in rows],
    }


@router.post("/notifications/{notification_id}/read")
def read_one(notification_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Opening one notification marks just that one read; "Mark all read" is read-all."""
    n = db.get(Notification, notification_id)
    if n is None or n.user_id != user.id:
        raise HTTPException(404, "Notification not found")
    if n.read_at is None:
        n.read_at = utcnow()
        db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def read_all(user: User = Depends(current_user), db: Session = Depends(get_db)):
    db.execute(update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))
               .values(read_at=utcnow()))
    db.commit()
    return {"ok": True}


@router.get("/push/public-key")
def public_key():
    return {"enabled": push_enabled(), "key": get_settings().vapid_public_key}


@router.post("/push/subscribe")
def subscribe(body: SubscriptionIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sub = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))
    if sub:
        sub.user_id, sub.p256dh, sub.auth = user.id, body.keys.p256dh, body.keys.auth
    else:
        db.add(PushSubscription(user_id=user.id, endpoint=body.endpoint, p256dh=body.keys.p256dh, auth=body.keys.auth))
    db.commit()
    return {"ok": True}


@router.post("/push/unsubscribe")
def unsubscribe(body: EndpointIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    sub = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint,
                                                   PushSubscription.user_id == user.id))
    if sub:
        db.delete(sub)
        db.commit()
    return {"ok": True}


@router.post("/push/test")
def test_push(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not push_enabled():
        raise HTTPException(400, "Push is not set up on the server (VAPID keys missing)")
    n = send_push(db, user.id, "Khotta is working 👌", "Notifications reach this device.", "/settings", tag="test")
    db.commit()
    if n == 0:
        raise HTTPException(400, "No device is subscribed yet. Turn on notifications from this phone first.")
    return {"sent": n}


@router.post("/reminders/preview")
def reminder_preview(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Send the regular reminder now, so people can see what it looks like."""
    from ..scheduler import build_nudge

    msg = build_nudge(db, user, utcnow())
    if not msg:
        return {"sent": False, "message": "Nothing to remind you about right now. Reminders only come when you have tasks overdue, due in the next 2 days, or in progress."}
    notify(db, user.id, "nudge", msg[0], msg[1], "/")
    db.commit()
    return {"sent": True, "title": msg[0], "body": msg[1]}
