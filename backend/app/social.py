"""Sign in with Google and Sign in with Apple.

The phone gets a signed ID token from Google or Apple and sends it here. We check its signature
against the provider's published keys, that it was issued for our client id, and that it hasn't
expired, then sign the person in (or link the provider to an account with the same email).

Each provider turns on when its client id is set: GOOGLE_CLIENT_ID (a Google OAuth web client)
and APPLE_CLIENT_ID (an Apple Services ID).
"""

import jwt

from .config import get_settings

PROVIDERS = {
    "google": {"jwks": "https://www.googleapis.com/oauth2/v3/certs",
               "issuers": ("accounts.google.com", "https://accounts.google.com")},
    "apple": {"jwks": "https://appleid.apple.com/auth/keys", "issuers": ("https://appleid.apple.com",)},
}
_clients: dict[str, jwt.PyJWKClient] = {}


class SocialError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def client_id(provider: str) -> str:
    s = get_settings()
    return {"google": s.google_client_id, "apple": s.apple_client_id}.get(provider, "")


def _key(provider: str, token: str):
    c = _clients.get(provider)
    if c is None:
        c = _clients[provider] = jwt.PyJWKClient(PROVIDERS[provider]["jwks"], cache_keys=True, lifespan=6 * 3600)
    return c.get_signing_key_from_jwt(token).key


def verify(provider: str, token: str) -> dict:
    """Returns {sub, email, email_verified, name} from a valid ID token, or raises SocialError."""
    if provider not in PROVIDERS:
        raise SocialError(400, "Unknown sign-in provider")
    aud = client_id(provider)
    if not aud:
        raise SocialError(400, f"Sign in with {provider.title()} isn't set up on this server yet")
    try:
        claims = jwt.decode(token, _key(provider, token), algorithms=["RS256"], audience=aud,
                            options={"require": ["exp", "iat", "iss", "sub", "aud"]}, leeway=60)
    except jwt.PyJWKClientError as e:
        raise SocialError(503, f"Couldn't reach {provider.title()} to check the sign-in. Try again.") from e
    except jwt.PyJWTError as e:
        raise SocialError(401, "That sign-in didn't check out. Try again.") from e
    if claims.get("iss") not in PROVIDERS[provider]["issuers"]:
        raise SocialError(401, "That sign-in didn't check out. Try again.")
    verified = claims.get("email_verified")
    return {"sub": str(claims["sub"]), "email": (claims.get("email") or "").strip().lower(),
            "email_verified": verified is True or str(verified).lower() == "true",
            "name": (claims.get("name") or "").strip()}
