"""Centralized configuration loader for 3Dulpin (Development & Render Production)."""

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _clean_env(key: str, default: str = "") -> str:
    """Read an env var and treat template placeholders as empty."""
    val = os.getenv(key, default).strip()
    if (
        val.startswith("your-")
        or val.endswith("your_key_id")
        or val == "your_razorpay_test_secret"
        or val.startswith("https://your-")
    ):
        return ""
    return val


class Config:
    """Application settings loaded securely from environment variables."""

    BASE_DIR = BASE_DIR
    SECRET_KEY = os.getenv("FLASK_SECRET_KEY", "dev-change-this-secret-key")
    PORT = int(os.getenv("PORT", "5000"))
    FLASK_ENV = os.getenv("FLASK_ENV", "development").lower()
    IS_PRODUCTION = FLASK_ENV == "production" or bool(os.getenv("RENDER"))
    DEBUG = FLASK_ENV == "development" and not bool(os.getenv("RENDER"))
    CUSTOM_DOMAIN = _clean_env("CUSTOM_DOMAIN")
    APP_BASE_URL = _clean_env("APP_BASE_URL")
    GOOGLE_SITE_VERIFICATION = _clean_env("GOOGLE_SITE_VERIFICATION")

    # Cookie & Session Security (strict in Render/HTTPS production)
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = IS_PRODUCTION

    # Supabase Configuration (Backend + Public Web Config)
    _raw_sb_url = _clean_env("SUPABASE_URL").rstrip("/")
    SUPABASE_URL = _raw_sb_url[:-8] if _raw_sb_url.endswith("/rest/v1") else _raw_sb_url
    SUPABASE_ANON_KEY = _clean_env("SUPABASE_ANON_KEY")
    SUPABASE_SERVICE_ROLE_KEY = _clean_env("SUPABASE_SERVICE_ROLE_KEY")
    SUPABASE_JWT_SECRET = _clean_env("SUPABASE_JWT_SECRET")
    SUPABASE_STORAGE_BUCKET = _clean_env("SUPABASE_STORAGE_BUCKET", "3dulpin-media") or "3dulpin-media"
    _legacy_bucket = "" if SUPABASE_STORAGE_BUCKET == "3dulpin-uploads" else SUPABASE_STORAGE_BUCKET
    SUPABASE_MEDIA_BUCKET = _clean_env("SUPABASE_MEDIA_BUCKET", _legacy_bucket) or "3dulpin-media"
    SUPABASE_DOCS_BUCKET = _clean_env("SUPABASE_DOCS_BUCKET", "3dulpin-documents") or "3dulpin-documents"

    # Demo Seeding Guard (never auto-seed demo/admin passwords in production or Supabase mode)
    _seed_flag = os.getenv("ENABLE_DEMO_SEED", "").strip().lower()
    _has_supabase_env = bool(SUPABASE_URL and SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY)
    ENABLE_DEMO_SEED = (
        _seed_flag in ("1", "true", "yes", "on")
        if _seed_flag
        else (not IS_PRODUCTION and not _has_supabase_env)
    )

    # CORS Origins (comma-separated env var; locked down in production)
    _raw_cors = _clean_env("CORS_ORIGINS")
    if _raw_cors:
        CORS_ORIGINS = [o.strip().rstrip("/") for o in _raw_cors.split(",") if o.strip()]
    elif IS_PRODUCTION:
        _prod_origins = []
        if APP_BASE_URL:
            _prod_origins.append(APP_BASE_URL.rstrip("/"))
        if CUSTOM_DOMAIN:
            _prod_origins.append(f"https://{CUSTOM_DOMAIN.strip().rstrip('/')}")
        CORS_ORIGINS = _prod_origins or []
    else:
        CORS_ORIGINS = [
            r"^http://127\.0\.0\.1(:\d+)?$",
            r"^http://localhost(:\d+)?$",
            "null",
        ]

    # Admin Security Configuration (strictly from env, never hardcoded)
    ADMIN_LOGIN_EMAIL = _clean_env("ADMIN_LOGIN_EMAIL").lower()
    ADMIN_PASSWORD_HASH = _clean_env("ADMIN_PASSWORD_HASH")
    ADMIN_LOGIN_SLUG = (_clean_env("ADMIN_LOGIN_SLUG", "8970") or "8970").strip("/")
    ADMIN_RATE_LIMIT_MAX_ATTEMPTS = int(os.getenv("ADMIN_RATE_LIMIT_MAX_ATTEMPTS", "5"))
    ADMIN_RATE_LIMIT_WINDOW_SEC = int(os.getenv("ADMIN_RATE_LIMIT_WINDOW_SEC", "900"))

    # Mapbox GL JS token (optional; MapLibre 3D fallback active when blank)
    MAPBOX_ACCESS_TOKEN = _clean_env("MAPBOX_ACCESS_TOKEN")

    # Razorpay Test Mode credentials
    RAZORPAY_KEY_ID = _clean_env("RAZORPAY_KEY_ID")
    RAZORPAY_KEY_SECRET = _clean_env("RAZORPAY_KEY_SECRET")

    @classmethod
    def public_config(cls) -> dict:
        """Return safe client-side configuration without private secrets."""
        return {
            "supabase": {
                "url": cls.SUPABASE_URL,
                "anonKey": cls.SUPABASE_ANON_KEY,
                "storageBucket": cls.SUPABASE_MEDIA_BUCKET,
                "mediaBucket": cls.SUPABASE_MEDIA_BUCKET,
                "docsBucket": cls.SUPABASE_DOCS_BUCKET,
            },
            "mapboxToken": cls.MAPBOX_ACCESS_TOKEN,
            "razorpayKeyId": cls.RAZORPAY_KEY_ID,
            "customDomain": cls.CUSTOM_DOMAIN,
            "appBaseUrl": cls.APP_BASE_URL,
            "supabaseConfigured": bool(cls.SUPABASE_URL and cls.SUPABASE_ANON_KEY),
            "razorpayConfigured": bool(
                cls.RAZORPAY_KEY_ID and cls.RAZORPAY_KEY_SECRET
            ),
        }
