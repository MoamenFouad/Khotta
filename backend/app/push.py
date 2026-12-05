import json
import logging

from pywebpush import WebPushException, webpush
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Notification, PushSubscription

log = logging.getLogger("khotta.push")


def push_enabled() -> bool:
    s = get_settings()
    return bool(s.vapid_public_key and s.vapid_private_key)


def send_push(db: Session, user_id: int, title: str, body: str, url: str = "/", tag: str | None = None) -> int:
    """Send a Web Push to every device of a user. Returns how many devices accepted it."""
    if not push_enabled():
        return 0
    s = get_settings()
    payload = json.dumps({"title": title, "body": body, "url": url, "tag": tag})
    sent = 0
    subs = db.scalars(select(PushSubscription).where(PushSubscription.user_id == user_id)).all()
    for sub in subs:
        try:
            webpush(
                subscription_info={"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                data=payload,
                vapid_private_key=s.vapid_private_key,
                vapid_claims={"sub": s.vapid_subject},
                ttl=60 * 60 * 12,
                timeout=6,
            )
            sent += 1
        except WebPushException as e:
            code = getattr(e.response, "status_code", None)
            if code in (404, 410):  # device unsubscribed or app removed from home screen
                db.delete(sub)
            else:
                log.warning("push failed for user %s: %s", user_id, e)
        except Exception as e:  # network trouble must never break the request
            log.warning("push error for user %s: %s", user_id, e)
    return sent


def notify(db: Session, user_id: int, kind: str, title: str, body: str = "", url: str = "/", push: bool = True) -> Notification:
    """In-app inbox entry + push to the user's devices."""
    n = Notification(user_id=user_id, kind=kind, title=title, body=body, url=url)
    db.add(n)
    db.flush()
    if push:
        send_push(db, user_id, title, body, url, tag=f"{kind}-{n.id}")
    return n
