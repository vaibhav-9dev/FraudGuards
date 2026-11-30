"""
FastAPI entrypoint for FRAUDGUARD AI.
Supports both `uvicorn backend.main:app` (repo root) and `uvicorn main:app` (backend root / Vercel).
"""

import ipaddress
import logging
import os
import socket
import sys
import threading
import time
import types
from collections import defaultdict, deque
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

# Ensure `backend.*` imports work both from repo root (`uvicorn backend.main:app`)
# and when Vercel runs with `root="backend"` (`uvicorn main:app` in standalone dir).
_BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
_REPO_ROOT = os.path.abspath(os.path.join(_BACKEND_DIR, ".."))
if os.path.basename(_BACKEND_DIR) == "backend" and os.path.isdir(os.path.join(_REPO_ROOT, "backend")):
    if _REPO_ROOT not in sys.path:
        sys.path.insert(0, _REPO_ROOT)
elif "backend" not in sys.modules:
    _pkg = types.ModuleType("backend")
    _pkg.__path__ = [_BACKEND_DIR]
    _pkg.__file__ = os.path.join(_BACKEND_DIR, "__init__.py")
    sys.modules["backend"] = _pkg

from backend.api.routes import router  # noqa: E402
from backend.core.config import get_settings  # noqa: E402
from backend.core.security import seed_default_users_if_empty  # noqa: E402
from backend.database.database import SessionLocal, engine, ensure_database_schema  # noqa: E402
from backend.ml.inference import get_model_registry  # noqa: E402

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("fraudguard.main")

settings = get_settings()

# Initialize DB tables + safe additive columns, seed initial dev users if applicable, and preload ML models
ensure_database_schema(engine)
with SessionLocal() as _seed_db:
    seed_default_users_if_empty(_seed_db)
_registry = get_model_registry()

app = FastAPI(
    title=settings.app_name,
    description=(
        "Real-time financial payment risk engine powered by trained "
        "GradientBoostingClassifier, calibrated IsolationForest, and RandomForest baseline."
    ),
    version=settings.api_version,
    docs_url="/docs",
    redoc_url="/redoc",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Idempotency-Key"],
)

# Sliding-window per-IP rate limiting + request size protection
_RATE_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_RATE_LOCK = threading.Lock()


@app.middleware("http")
async def security_and_size_middleware(request: Request, call_next):
    path = request.url.path
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > settings.max_request_body_bytes:
                return JSONResponse(
                    status_code=413,
                    content={"detail": "Request payload exceeds maximum allowed size."},
                )
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})

    if path not in ("/health", "/api/health"):
        client_ip = request.client.host if request.client else "unknown"
        now = time.monotonic()
        cutoff = now - 60.0
        with _RATE_LOCK:
            bucket = _RATE_BUCKETS[client_ip]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= settings.rate_limit_per_minute:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please slow down requests."},
                )
            bucket.append(now)

    return await call_next(request)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled exception on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Please contact system administrator."},
    )


# --------------------------------------------------
# REMOTE DATASET FETCH PROXY (SSRF-HARDENED)
# --------------------------------------------------

MAX_DATASET_SIZE = settings.max_dataset_size_bytes
DOWNLOAD_TIMEOUT = 45.0


def validate_public_url(url: str):
    """Reject invalid URLs and private/internal destinations."""
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https"):
            raise HTTPException(status_code=400, detail="Only HTTP and HTTPS dataset URLs are supported.")
        if not parsed.hostname:
            raise HTTPException(status_code=400, detail="Invalid dataset URL: hostname is missing.")
        if parsed.port is not None and parsed.port not in (80, 443):
            raise HTTPException(status_code=400, detail="Only standard HTTP and HTTPS ports are allowed.")
        if parsed.username or parsed.password:
            raise HTTPException(status_code=400, detail="URLs containing credentials are not allowed.")

        hostname = parsed.hostname.lower()
        if hostname in ("localhost", "localhost.localdomain"):
            raise HTTPException(status_code=400, detail="Localhost URLs are not allowed.")

        try:
            addresses = socket.getaddrinfo(
                hostname,
                parsed.port or (443 if parsed.scheme == "https" else 80),
                type=socket.SOCK_STREAM,
            )
            if not addresses:
                raise HTTPException(status_code=400, detail="Could not resolve the dataset hostname.")
            for address in addresses:
                ip = ipaddress.ip_address(address[4][0].split("%", 1)[0])
                if not ip.is_global:
                    raise HTTPException(status_code=400, detail="Private or internal network URLs are not allowed.")
        except socket.gaierror:
            raise HTTPException(
                status_code=400,
                detail="Could not resolve the dataset hostname. Check the URL or try a public raw-file link.",
            )
        return parsed
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid dataset URL.")


@app.get("/api/fetch-dataset")
async def fetch_dataset(url: str = Query(...)):
    """Fetch a public CSV or JSON dataset and return its contents safely."""
    validate_public_url(url)

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(DOWNLOAD_TIMEOUT),
            follow_redirects=False,
            trust_env=False,
        ) as client:
            current_url = url
            for _ in range(6):
                validate_public_url(current_url)
                async with client.stream(
                    "GET",
                    current_url,
                    headers={
                        "User-Agent": "FraudGuard-Dataset-Ingestion/1.0",
                        "Accept": "text/csv, application/json, text/plain, */*",
                    },
                ) as response:
                    if response.status_code in (301, 302, 303, 307, 308):
                        location = response.headers.get("location")
                        if not location:
                            raise HTTPException(status_code=502, detail="Dataset server returned an invalid redirect.")
                        current_url = urljoin(current_url, location)
                        validate_public_url(current_url)
                        continue

                    if response.status_code != 200:
                        raise HTTPException(
                            status_code=502,
                            detail=f"Remote dataset server returned HTTP {response.status_code}.",
                        )

                    content_length = response.headers.get("content-length")
                    declared_size = int(content_length) if (content_length and content_length.isdigit()) else 0
                    if declared_size > MAX_DATASET_SIZE:
                        raise HTTPException(status_code=413, detail="Dataset exceeds maximum download size.")

                    chunks = []
                    total_size = 0
                    async for chunk in response.aiter_bytes():
                        total_size += len(chunk)
                        if total_size > MAX_DATASET_SIZE:
                            raise HTTPException(status_code=413, detail="Dataset exceeds maximum download size.")
                        chunks.append(chunk)

                    content = b"".join(chunks)
                    if not content.strip():
                        raise HTTPException(status_code=422, detail="The remote dataset is empty.")

                    try:
                        text_content = content.decode("utf-8-sig")
                    except UnicodeDecodeError:
                        raise HTTPException(status_code=415, detail="Dataset must be UTF-8 encoded CSV or JSON.")

                    if text_content.lstrip().lower().startswith(("<!doctype html", "<html", "<head", "<body")):
                        raise HTTPException(
                            status_code=422,
                            detail="URL returned HTML instead of a raw CSV or JSON file.",
                        )

                    return Response(
                        content=text_content,
                        media_type="text/plain; charset=utf-8",
                        headers={"Cache-Control": "no-store", "X-Dataset-Size": str(total_size)},
                    )

            raise HTTPException(status_code=502, detail="Too many redirects while downloading dataset.")
    except HTTPException:
        raise
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Dataset download timed out.")
    except httpx.RequestError:
        raise HTTPException(status_code=502, detail="Unable to connect to the remote dataset server.")


# --------------------------------------------------
# ROUTER MOUNTING (Vercel /api/* + /api/v1/* + root)
# --------------------------------------------------

app.include_router(router, prefix="/api/v1")
app.include_router(router, prefix="/api")
app.include_router(router)


@app.get("/health")
@app.get("/api/health")
def health_check():
    registry = get_model_registry()
    if not registry.is_ready:
        return JSONResponse(
            status_code=503,
            content={
                "status": "degraded",
                "engine": "FraudGuard Real-Time ML Risk Engine",
                "service": "FraudGuard API",
                "version": settings.api_version,
                "model_status": registry.status,
                "model_version": registry.model_version,
                "detail": registry.error_detail,
            },
        )
    return {
        "status": "online",
        "engine": "FraudGuard Dual ML Ensemble (GBDT + Calibrated IsolationForest)",
        "service": "FraudGuard API",
        "version": settings.api_version,
        "model_status": registry.status,
        "model_version": registry.model_version,
        "feature_scope": registry.metadata.get("feature_scope", "pre_auth"),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
