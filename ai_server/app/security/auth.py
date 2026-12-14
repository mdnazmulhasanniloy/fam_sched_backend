"""Access control for the AI endpoint.

Only signed-in Anyday users may call it: the app sends the same access token
it uses for the main API (`Authorization: Bearer <token>`). The token is
checked with the main backend's JWT_ACCESS_SECRET (shared .env).
OTP / reset tokens (they carry a `purpose` claim) are refused.
"""
import os
import threading
import time
from collections import defaultdict, deque
from typing import Optional

import jwt
from fastapi import Header, HTTPException, status

_RATE_WINDOW_SECONDS = int(os.getenv("AI_RATE_WINDOW_SECONDS", "600"))
_RATE_MAX_REQUESTS = int(os.getenv("AI_RATE_MAX_REQUESTS", "20"))
_calls: dict[str, deque] = defaultdict(deque)
_lock = threading.Lock()


def _secret() -> str:
    secret = os.getenv("JWT_ACCESS_SECRET", "")
    if not secret:
        # Fail closed: without the secret nobody can be verified.
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "AI service is not configured")
    return secret


def _rate_limit(user_id: str) -> None:
    now = time.monotonic()
    with _lock:
        calls = _calls[user_id]
        while calls and now - calls[0] > _RATE_WINDOW_SECONDS:
            calls.popleft()
        if len(calls) >= _RATE_MAX_REQUESTS:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many AI requests. Please try again later.")
        calls.append(now)


def require_user(authorization: Optional[str] = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "You are not authorized")
    token = authorization[7:].strip()
    try:
        claims = jwt.decode(token, _secret(), algorithms=["HS256"], options={"require": ["exp"]})
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "You are not authorized")
    user_id = str(claims.get("userId") or "")
    if not user_id or claims.get("purpose"):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "You are not authorized")
    _rate_limit(user_id)
    return user_id
