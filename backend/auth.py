"""Managed JWT authentication verification for SGL Pick Automation.

Proposed managed authentication provider: Clerk (Hobby Free Plan — 50,000 MRUs/month, $0/month,
no separate database dependency, never pauses on inactivity).
Verifies short-lived RS256 Bearer session JWTs via Clerk's OIDC JWKS endpoint
(CLERK_JWKS_URL / CLERK_PEM_PUBLIC_KEY, CLERK_ISSUER, CLERK_AUDIENCE, CLERK_AUTHORIZED_PARTIES).

Fail-closed by default:
- SGL_AUTH_MODE defaults to "required" (production default). In "required" mode, every protected
  endpoint requires a verified RS256 Bearer JWT, and missing CLERK_JWKS_URL/CLERK_PEM_PUBLIC_KEY
  or missing CLERK_ISSUER fails closed with HTTP 503.
- Local unauthenticated multipart testing is only enabled when SGL_AUTH_MODE="local_dev" is set
  explicitly (or in pytest fixtures that explicitly opt into local_dev) AND Clerk/R2 are not
  configured.
"""
from dataclasses import dataclass
import os
from typing import Any

from fastapi import HTTPException, Request, status
import jwt
from jwt import PyJWKClient


@dataclass(frozen=True)
class AuthUser:
    user_id: str
    email: str = ""
    claims: dict[str, Any] | None = None


_jwk_clients: dict[str, PyJWKClient] = {}


def _get_jwk_client(jwks_url: str) -> PyJWKClient:
    client = _jwk_clients.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url, cache_keys=True)
        _jwk_clients[jwks_url] = client
    return client


def get_auth_mode() -> str:
    return os.environ.get("SGL_AUTH_MODE", "required").strip().lower() or "required"


def is_auth_configured() -> bool:
    if get_auth_mode() == 'native':
        return True
    has_key = bool(
        os.environ.get("CLERK_JWKS_URL", "").strip()
        or os.environ.get("CLERK_PEM_PUBLIC_KEY", "").strip()
    )
    has_issuer = bool(os.environ.get("CLERK_ISSUER", "").strip())
    return has_key and has_issuer


def is_local_unauthenticated_allowed() -> bool:
    """Unauthenticated local multipart requests are allowed ONLY when SGL_AUTH_MODE is explicitly
    set to 'local_dev' and neither Clerk auth nor R2 cloud storage is configured."""
    if get_auth_mode() != "local_dev":
        return False
    from backend.r2 import is_r2_configured
    return not is_auth_configured() and not is_r2_configured()


def verify_bearer_token(token: str) -> AuthUser:
    if not token or not token.strip():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing authentication token")

    pem_key = os.environ.get("CLERK_PEM_PUBLIC_KEY", "").strip().replace("\\n", "\n")
    jwks_url = os.environ.get("CLERK_JWKS_URL", "").strip()
    issuer = os.environ.get("CLERK_ISSUER", "").strip()
    audience = os.environ.get("CLERK_AUDIENCE", "").strip() or None
    azp_raw = os.environ.get("CLERK_AUTHORIZED_PARTIES", "").strip()
    allowed_azp = {origin.strip() for origin in azp_raw.split(",") if origin.strip()}

    # Fail closed if required auth configuration is missing
    if (not pem_key and not jwks_url) or not issuer:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Authentication provider is not completely configured; "
                "set CLERK_ISSUER and either CLERK_JWKS_URL or CLERK_PEM_PUBLIC_KEY"
            ),
        )

    try:
        if pem_key:
            signing_key = pem_key
        else:
            signing_key = _get_jwk_client(jwks_url).get_signing_key_from_jwt(token).key

        decode_options = {
            "require": ["exp", "sub", "iat", "iss"],
            "verify_signature": True,
            "verify_exp": True,
            "verify_nbf": True,
            "verify_iat": True,
            "verify_iss": True,
            "verify_aud": bool(audience),
        }
        payload = jwt.decode(
            token,
            signing_key,
            algorithms=["RS256"],
            issuer=issuer,
            audience=audience,
            options=decode_options,
            leeway=5,
        )
    except jwt.ExpiredSignatureError as error:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication token has expired") from error
    except jwt.InvalidTokenError as error:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=f"Invalid authentication token: {error}") from error
    except Exception as error:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Could not verify authentication token") from error

    user_id = str(payload.get("sub") or "").strip()
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token subject (sub) is empty")

    if allowed_azp:
        token_azp = str(payload.get("azp") or "").strip()
        if token_azp not in allowed_azp:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Token authorized party (azp) is not permitted for this origin",
            )

    email = str(payload.get("email") or "").strip()
    return AuthUser(user_id=user_id, email=email, claims=payload)


def _extract_bearer(request: Request) -> str:
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return ""
    return auth_header[len("Bearer "):].strip()


def require_authenticated_user(request: Request) -> AuthUser:
    """Mandatory dependency for all cloud R2 job endpoints."""
    if get_auth_mode() == 'native':
        from backend.native_auth import current
        user = current(request)
        return AuthUser(user_id=user['id'], email=user['email'])
    token = _extract_bearer(request)
    if not token:
        if not is_auth_configured():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Authentication provider is not configured (set CLERK_ISSUER and CLERK_JWKS_URL)",
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization: Bearer <token> header is required",
        )
    return verify_bearer_token(token)


def require_user_or_local_dev(request: Request) -> AuthUser:
    """Fails closed unless SGL_AUTH_MODE='local_dev' is explicitly enabled and cloud config is unset."""
    if get_auth_mode() == 'native':
        return require_authenticated_user(request)
    token = _extract_bearer(request)
    if token:
        return verify_bearer_token(token)
    if is_local_unauthenticated_allowed():
        return AuthUser(user_id="local-dev-operator", email="local@localhost")
    if not is_auth_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Authentication is required (SGL_AUTH_MODE=required) but Clerk is not configured. "
                "Configure CLERK_JWKS_URL and CLERK_ISSUER, or set SGL_AUTH_MODE=local_dev for local testing."
            ),
        )
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authorization: Bearer <token> header is required",
    )
