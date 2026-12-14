import os
import time

import jwt
from fastapi.testclient import TestClient

os.environ["JWT_ACCESS_SECRET"] = "test-secret-0123456789abcdef0123456789"
os.environ["AI_RATE_MAX_REQUESTS"] = "3"

import app.routes.api_service as api  # noqa: E402
from main import app  # noqa: E402

api.parse_events_from_description = lambda text: [{"title": "ok"}]
client = TestClient(app)


def token(**claims):
    payload = {"userId": claims.pop("userId", "u1"), "role": "user", "exp": int(time.time()) + 300}
    payload.update(claims)
    return jwt.encode(payload, claims.pop("secret", os.environ["JWT_ACCESS_SECRET"]), algorithm="HS256")


def post(headers=None, description="Dinner on Friday at 7pm"):
    return client.post("/api/v1/generate-events", json={"description": description, "timezone": "UTC"}, headers=headers or {})


def test_requires_login():
    assert post().status_code == 401


def test_rejects_wrong_secret_and_purpose_tokens():
    bad = jwt.encode({"userId": "u1", "exp": int(time.time()) + 300}, "other-secret-0123456789abcdef0123", algorithm="HS256")
    assert post({"Authorization": f"Bearer {bad}"}).status_code == 401
    reset = token(userId="u9", purpose="password_reset")
    assert post({"Authorization": f"Bearer {reset}"}).status_code == 401


def test_rejects_too_long_input():
    assert post({"Authorization": f"Bearer {token(userId='u2')}"}, "x" * 30001).status_code == 422


def test_signed_in_user_gets_events_and_is_rate_limited():
    headers = {"Authorization": f"Bearer {token(userId='u3')}"}
    for _ in range(3):
        response = post(headers)
        assert response.status_code == 200
        assert response.json() == {"events": [{"title": "ok"}]}
    assert post(headers).status_code == 429


def test_docs_are_not_public():
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
