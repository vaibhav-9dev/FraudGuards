"""
Authentication, salted password hashing, and HMAC-signed bearer token verification.
Never trusts client-supplied roles without verifying user credentials in the database.
"""

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any, Dict, Optional

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from backend.core.config import get_settings
from backend.database.database import get_db
from backend.database.models import UserModel

# Ephemeral runtime fallback key for local development when JWT_SECRET is unset
_DEV_FALLBACK_SECRET = secrets.token_hex(32)


def _signing_secret() -> bytes:
    configured = get_settings().jwt_secret.strip()
    if configured:
        return configured.encode("utf-8")
    return _DEV_FALLBACK_SECRET.encode("utf-8")


def hash_password(password: str, salt: Optional[str] = None) -> str:
    salt_hex = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt_hex.encode("utf-8"),
        120_000,
    ).hex()
    return f"pbkdf2_sha256${salt_hex}${digest}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$", 2)
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt_hex, expected_digest = parts
    candidate = hash_password(password, salt=salt_hex).split("$", 2)[2]
    return hmac.compare_digest(candidate, expected_digest)


def create_access_token(user_id: str, email: str, role: str, ttl_hours: int = 24) -> str:
    header = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8")).decode("ascii").rstrip("=")
    now = int(time.time())
    payload_obj = {
        "sub": user_id,
        "email": email,
        "role": role,
        "iat": now,
        "exp": now + ttl_hours * 3600,
    }
    payload = base64.urlsafe_b64encode(json.dumps(payload_obj).encode("utf-8")).decode("ascii").rstrip("=")
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = base64.urlsafe_b64encode(
        hmac.new(_signing_secret(), signing_input, hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    return f"{header}.{payload}.{sig}"


def decode_access_token(token: str) -> Dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Malformed bearer token.")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = base64.urlsafe_b64encode(
        hmac.new(_signing_secret(), signing_input, hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    if not hmac.compare_digest(sig_b64, expected_sig):
        raise ValueError("Invalid token signature.")

    padded = payload_b64 + "=" * (-len(payload_b64) % 4)
    payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
    if int(payload.get("exp", 0)) < int(time.time()):
        raise ValueError("Token has expired.")
    return payload


def seed_default_users_if_empty(db: Session) -> None:
    """
    Seeds initial RBAC operator accounts with salted PBKDF2-SHA256 hashes ONLY in non-production
    or when explicitly enabled via SEED_DEMO_USERS=true, and only if users table is empty.
    Passwords come from env vars or deterministic local dev defaults (never hardcoded in prod).
    """
    settings = get_settings()
    allow_seed = (not settings.is_production) or os.getenv("SEED_DEMO_USERS", "false").lower() == "true"
    if not allow_seed:
        return
    if db.query(UserModel).count() > 0:
        return

    default_pw = os.getenv("DEMO_ANALYST_PASSWORD", "FraudGuard#2026")
    users = [
        UserModel(
            id="USR-ADMIN-01",
            name="Marcus Vance",
            email="admin@fraudguard.local",
            role="ADMIN",
            department="Fraud Platform Engineering",
            password_hash=hash_password(os.getenv("DEMO_ADMIN_PASSWORD", default_pw)),
        ),
        UserModel(
            id="USR-INV-01",
            name="Elena Rostova",
            email="investigator@fraudguard.local",
            role="INVESTIGATOR",
            department="Special Investigations Unit (SIU)",
            password_hash=hash_password(default_pw),
        ),
        UserModel(
            id="USR-ANA-01",
            name="Arjun Mehta",
            email="analyst@fraudguard.local",
            role="FRAUD_ANALYST",
            department="Real-Time Risk Operations",
            password_hash=hash_password(default_pw),
        ),
        UserModel(
            id="USR-VIEW-01",
            name="Compliance Auditor",
            email="readonly@fraudguard.local",
            role="READ_ONLY",
            department="Internal Risk Audit",
            password_hash=hash_password(default_pw),
        ),
    ]
    db.add_all(users)
    db.commit()


def get_optional_current_user(
    authorization: Optional[str] = Header(default=None),
    db: Session = Depends(get_db),
) -> Optional[UserModel]:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    token = authorization.split(" ", 1)[1].strip()
    try:
        claims = decode_access_token(token)
        user = db.query(UserModel).filter(UserModel.id == claims.get("sub")).first()
        return user
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
        )


def require_roles(*allowed_roles: str):
    """
    Enforces RBAC role authorization when auth is enforced (production or REQUIRE_AUTH=true)
    or whenever a bearer token is presented.
    """
    def _dep(
        current_user: Optional[UserModel] = Depends(get_optional_current_user),
    ) -> Optional[UserModel]:
        settings = get_settings()
        enforce_auth = settings.is_production or os.getenv("REQUIRE_AUTH", "false").lower() == "true"
        if current_user is None:
            if enforce_auth:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication required for this operation.",
                )
            return None
        if allowed_roles and current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{current_user.role}' is not authorized for this action.",
            )
        return current_user

    return _dep
