"""Profile and project photos: resize, strip metadata, store as WebP, and make signed links.

Photos are served from a signed link (an HMAC of kind, id and version with JWT_SECRET) so an
<img> tag can load them without the sign-in header, and a new upload gets a new link, so phones
can cache them forever.
"""

import hashlib
import hmac
import io

from PIL import Image, ImageOps, UnidentifiedImageError

from .config import get_settings

MAX_BYTES = 12 * 1024 * 1024        # a big phone photo is about 5 MB
MAX_PIXELS = 50_000_000             # refuse decompression bombs before decoding
USER_SIZE = 384                     # square, sharp at 3x for avatars up to 128 points
COVER_SIZE = (1200, 600)            # project cover, 2:1
THUMB_SIZE = 256                    # project circle in lists
KINDS = ("user", "project", "project_thumb")


class PhotoError(ValueError):
    pass


def _open(data: bytes) -> Image.Image:
    if not data:
        raise PhotoError("That file is empty")
    if len(data) > MAX_BYTES:
        raise PhotoError("That photo is too big, the limit is 12 MB")
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        img = Image.open(io.BytesIO(data))
        if img.width * img.height > MAX_PIXELS:
            raise PhotoError("That photo is too big")
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError) as e:
        raise PhotoError("That doesn't look like a photo. Try a JPEG, PNG or WebP") from e
    img = ImageOps.exif_transpose(img)  # phones store rotation in EXIF; apply it, then EXIF is dropped
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (251, 245, 236))  # cream behind transparent parts
        bg.paste(rgba, mask=rgba.split()[-1])
        return bg
    return img.convert("RGB")


def _webp(img: Image.Image) -> bytes:
    out = io.BytesIO()
    img.save(out, "WEBP", quality=82, method=4)  # no exif or icc passed, so no metadata is kept
    return out.getvalue()


def user_photo(data: bytes) -> bytes:
    img = _open(data)
    return _webp(ImageOps.fit(img, (USER_SIZE, USER_SIZE), Image.LANCZOS))


def project_photos(data: bytes) -> tuple[bytes, bytes]:
    """The cover for the project page and a square thumbnail for lists."""
    img = _open(data)
    cover = ImageOps.fit(img, COVER_SIZE, Image.LANCZOS)
    thumb = ImageOps.fit(img, (THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
    return _webp(cover), _webp(thumb)


def sign(kind: str, owner_id: int, version: int) -> str:
    msg = f"{kind}:{owner_id}:{version}".encode()
    return hmac.new(get_settings().jwt_secret.encode(), msg, hashlib.sha256).hexdigest()[:32]


def url(kind: str, owner_id: int, version: int | None) -> str | None:
    if not version:
        return None
    return f"/api/photos/{kind}/{owner_id}/{version}?s={sign(kind, owner_id, version)}"


def valid(kind: str, owner_id: int, version: int, s: str) -> bool:
    return kind in KINDS and hmac.compare_digest(sign(kind, owner_id, version), s or "")
