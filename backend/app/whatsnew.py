"""What's new: which release of the in-app updates screen each person has seen.

The words and pictures live in the app (frontend/src/whatsNew.ts). The server only needs the newest
release id, so people who sign up now skip the highlights and everyone else sees them once.
Release ids are dates (YYYY-MM-DD), so they sort as plain text.
"""

import re

LATEST = "2026-12-13"

_ID = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def valid(release: str) -> bool:
    """A release id the app may mark as seen: a date, and not newer than the newest release."""
    return bool(_ID.match(release or "")) and release <= LATEST


def unseen(seen: str | None) -> bool:
    return not seen or seen < LATEST
