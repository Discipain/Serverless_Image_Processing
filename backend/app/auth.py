import logging
import os

import firebase_admin
from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth as firebase_auth
from firebase_admin import credentials as fb_credentials

from app.config import settings
from app.exceptions import ForbiddenAccessException, UnauthorizedException

logger = logging.getLogger(__name__)
bearer_scheme = HTTPBearer(auto_error=False)


def _ensure_firebase_app() -> None:
    if firebase_admin._apps:
        return
    if settings.FIREBASE_CREDENTIALS_FILE and os.path.exists(settings.FIREBASE_CREDENTIALS_FILE):
        cred = fb_credentials.Certificate(settings.FIREBASE_CREDENTIALS_FILE)
        firebase_admin.initialize_app(cred, {"projectId": settings.FIREBASE_PROJECT_ID})
    else:
        firebase_admin.initialize_app(options={"projectId": settings.FIREBASE_PROJECT_ID})


def verify_bearer_token(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    """Xác thực Firebase ID token từ header Authorization: Bearer <token>."""
    if creds is None or creds.scheme.lower() != "bearer" or not creds.credentials.strip():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    _ensure_firebase_app()
    token = creds.credentials.strip()

    try:
        decoded = firebase_auth.verify_id_token(token)
    except Exception as exc:
        logger.warning("Firebase Bearer token verification failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if not decoded.get("uid"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token payload",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return decoded


def require_admin_claims(claims: dict = Depends(verify_bearer_token)) -> dict:
    """Kiểm tra custom claim admin=True."""
    if claims.get("admin") is not True:
        raise ForbiddenAccessException("403 Forbidden: Yêu cầu quyền admin")
    return claims


def get_current_uid(authorization: str | None = Header(default=None, alias="Authorization")) -> str:
    """Xác thực Firebase ID Token từ header Authorization: Bearer <token> và trả về uid."""
    if not authorization or not authorization.startswith("Bearer "):
        raise UnauthorizedException("Missing or invalid Authorization header")

    id_token = authorization.split("Bearer ", 1)[1].strip()
    if not id_token:
        raise UnauthorizedException("Missing or invalid Authorization header")

    try:
        _ensure_firebase_app()
        decoded_token = firebase_auth.verify_id_token(id_token)
        uid = decoded_token.get("uid") or decoded_token.get("sub")
        if not uid:
            raise UnauthorizedException("Invalid or expired authentication token")
        return uid
    except UnauthorizedException:
        raise
    except Exception as exc:
        logger.warning("Failed to verify Firebase ID token: %s", exc)
        raise UnauthorizedException("Invalid or expired authentication token") from exc