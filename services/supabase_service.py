"""Supabase initialization, Auth verification & DB adapter with automatic Local Store fallback."""

import threading
import time
import uuid
from datetime import datetime, timezone
from functools import wraps
from typing import Any, Dict, List, Optional, Tuple

from flask import g, jsonify, request

try:
    import jwt as _pyjwt
    from jwt import PyJWKClient as _PyJWKClient
except ImportError:
    _pyjwt = None
    _PyJWKClient = None

try:
    from supabase import Client, create_client
    _SUPABASE_PKG_AVAILABLE = True
except ImportError:
    Client = None  # type: ignore
    create_client = None  # type: ignore
    _SUPABASE_PKG_AVAILABLE = False

from config import Config
from services.local_store import get_local_db, verify_local_token
from services.supabase_relational import SupabaseRelationalDB

_TABLE_NAME = "app_documents"
_supabase_initialized = False
_supabase_client: Optional[Any] = None
_supabase_db: Optional["SupabaseRelationalDB"] = None
_init_error: Optional[str] = None
_thread_local = threading.local()
_jwks_client: Optional[Any] = None
_jwks_lock = threading.Lock()


class SupabaseSnapshot:
    def __init__(self, doc_id: str, data: Optional[Dict[str, Any]], doc_ref: "SupabaseDocumentRef"):
        self.id = doc_id
        self._data = dict(data) if isinstance(data, dict) else None
        self.reference = doc_ref

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> Dict[str, Any]:
        return dict(self._data) if self._data is not None else {}


class SupabaseDocumentRef:
    def __init__(self, client: Any, collection_name: str, doc_id: str):
        self._client = client
        self._col = collection_name
        self.id = str(doc_id)

    def get(self) -> SupabaseSnapshot:
        res = (
            self._client.table(_TABLE_NAME)
            .select("id,data")
            .eq("collection", self._col)
            .eq("id", self.id)
            .limit(1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            return SupabaseSnapshot(self.id, None, self)
        return SupabaseSnapshot(self.id, rows[0].get("data") or {}, self)

    def set(self, data: Dict[str, Any], merge: bool = False) -> None:
        payload = dict(data)
        if merge:
            existing = self.get()
            if existing.exists:
                merged = existing.to_dict()
                merged.update(payload)
                payload = merged
        self._client.table(_TABLE_NAME).upsert(
            {"collection": self._col, "id": self.id, "data": payload},
            on_conflict="collection,id",
        ).execute()

    def update(self, updates: Dict[str, Any]) -> None:
        existing = self.get()
        merged = existing.to_dict() if existing.exists else {}
        merged.update(updates)
        self._client.table(_TABLE_NAME).upsert(
            {"collection": self._col, "id": self.id, "data": merged},
            on_conflict="collection,id",
        ).execute()

    def delete(self) -> None:
        (
            self._client.table(_TABLE_NAME)
            .delete()
            .eq("collection", self._col)
            .eq("id", self.id)
            .execute()
        )


class SupabaseQuery:
    def __init__(
        self,
        client: Any,
        collection_name: str,
        filters: Optional[List[Tuple[str, str, Any]]] = None,
    ):
        self._client = client
        self._col = collection_name
        self._filters = filters or []

    def where(self, field: str, op: str, value: Any) -> "SupabaseQuery":
        return SupabaseQuery(self._client, self._col, [*self._filters, (field, op, value)])

    def stream(self) -> List[SupabaseSnapshot]:
        res = (
            self._client.table(_TABLE_NAME)
            .select("id,data")
            .eq("collection", self._col)
            .execute()
        )
        rows = res.data or []
        results: List[SupabaseSnapshot] = []
        for row in rows:
            doc_id = str(row.get("id", ""))
            doc_data = row.get("data")
            if not isinstance(doc_data, dict):
                continue
            matched = True
            for field, op, value in self._filters:
                actual = doc_data.get(field)
                if op == "==" and actual != value:
                    matched = False
                    break
                if op == "!=" and actual == value:
                    matched = False
                    break
            if matched:
                ref = SupabaseDocumentRef(self._client, self._col, doc_id)
                results.append(SupabaseSnapshot(doc_id, doc_data, ref))
        return results


class SupabaseCollectionRef(SupabaseQuery):
    def document(self, doc_id: Optional[str] = None) -> SupabaseDocumentRef:
        return SupabaseDocumentRef(self._client, self._col, doc_id or uuid.uuid4().hex[:20])

    def add(self, data: Dict[str, Any]) -> Tuple[float, SupabaseDocumentRef]:
        doc_id = uuid.uuid4().hex[:20]
        ref = self.document(doc_id)
        ref.set(data)
        return datetime.now(timezone.utc).timestamp(), ref

    def bulk_set(self, items: Dict[str, Dict[str, Any]]) -> None:
        if not items:
            return
        rows = [
            {"collection": self._col, "id": str(doc_id), "data": dict(doc_data)}
            for doc_id, doc_data in items.items()
        ]
        self._client.table(_TABLE_NAME).upsert(rows, on_conflict="collection,id").execute()


class SupabaseDocumentDB:
    """Drop-in document-store wrapper backed by Supabase Postgres JSONB (app_documents)."""

    def __init__(self, client: Any):
        self._client = client

    def collection(self, name: str) -> SupabaseCollectionRef:
        return SupabaseCollectionRef(self._client, name)


def is_supabase_ready() -> bool:
    """Return True if Supabase client and public Web config are both configured."""
    if not _supabase_initialized and _init_error is None:
        init_supabase()
    return _supabase_initialized and Config.public_config()["supabaseConfigured"]


def _prewarm_supabase_cache() -> None:
    """Warm JWKS key cache and dashboard listing caches gently after server starts serving."""
    try:
        # Yield CPU briefly so Render /api/health and the first user page load respond instantly
        time.sleep(2.5)
        if not _supabase_initialized:
            return
        jwks = _get_jwks_client()
        if jwks is not None:
            try:
                jwks.get_signing_keys()
            except Exception:
                pass
        db = _supabase_db
        if db is not None:
            for col in ("lands", "sale_listings", "accommodations", "users"):
                try:
                    db.collection(col).stream()
                except Exception:
                    pass
    except Exception:
        pass


def init_supabase() -> None:
    """Initialize Supabase service-role client once from .env configuration."""
    global _supabase_initialized, _supabase_client, _supabase_db, _init_error
    if _supabase_initialized:
        return

    if not _SUPABASE_PKG_AVAILABLE:
        _init_error = "Running in Local Mode (supabase package not installed)."
        return

    url = Config.SUPABASE_URL
    service_key = Config.SUPABASE_SERVICE_ROLE_KEY or Config.SUPABASE_ANON_KEY
    if not url or not Config.SUPABASE_ANON_KEY or not Config.SUPABASE_SERVICE_ROLE_KEY:
        _init_error = (
            "Running in Local Mode (set SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env to enable Cloud Supabase)."
        )
        return

    try:
        _supabase_client = create_client(url, service_key)
        _thread_local.client = _supabase_client
        _supabase_db = SupabaseRelationalDB(get_supabase_client)
        _supabase_initialized = True
        _init_error = None
        threading.Thread(target=_prewarm_supabase_cache, daemon=True, name="sb_prewarm").start()
    except Exception as exc:  # pragma: no cover - startup diagnostics
        _init_error = f"Failed to initialize Supabase client: {exc}"


def get_supabase_client() -> Optional[Any]:
    """Return a thread-local Supabase client (prevents shared HTTP/2 KeyError under concurrent threads)."""
    if not _supabase_initialized and _init_error is None:
        init_supabase()
    if not _supabase_initialized:
        return None
    cli = getattr(_thread_local, "client", None)
    if cli is None and _SUPABASE_PKG_AVAILABLE:
        url = Config.SUPABASE_URL
        service_key = Config.SUPABASE_SERVICE_ROLE_KEY or Config.SUPABASE_ANON_KEY
        if url and service_key:
            cli = create_client(url, service_key)
            _thread_local.client = cli
    return cli or _supabase_client


def create_supabase_anon_client() -> Optional[Any]:
    """Create an isolated anon-key client for sign-in calls without mutating the service-role client."""
    if not _SUPABASE_PKG_AVAILABLE:
        return None
    url = Config.SUPABASE_URL
    anon_key = Config.SUPABASE_ANON_KEY
    if not url or not anon_key:
        return None
    return create_client(url, anon_key)


def get_db():
    """Return Supabase DB adapter if configured, otherwise the local persistent store."""
    if not _supabase_initialized and _init_error is None:
        init_supabase()
    if _supabase_initialized and _supabase_db is not None and Config.public_config()["supabaseConfigured"]:
        return _supabase_db
    return get_local_db()


def supabase_status() -> dict:
    """Return health information for Supabase initialization."""
    if not _supabase_initialized and _init_error is None:
        init_supabase()
    return {
        "initialized": _supabase_initialized,
        "mode": "supabase" if is_supabase_ready() else "local",
        "error": _init_error,
    }


def _get_jwks_client() -> Optional[Any]:
    global _jwks_client
    if _jwks_client is not None:
        return _jwks_client
    if _PyJWKClient is None or not Config.SUPABASE_URL:
        return None
    with _jwks_lock:
        if _jwks_client is None:
            _jwks_client = _PyJWKClient(
                f"{Config.SUPABASE_URL}/auth/v1/.well-known/jwks.json",
                cache_keys=True,
                lifespan=3600,
            )
    return _jwks_client


def _verify_supabase_token(access_token: str) -> Dict[str, Any]:
    """Verify Supabase JWT locally (ES256/RS256 via JWKS, then HS256 secret), or via auth.get_user."""
    if _pyjwt is not None:
        try:
            header = _pyjwt.get_unverified_header(access_token)
            alg = str(header.get("alg") or "").upper()
        except Exception:
            alg = ""

        # 1) Modern Supabase projects sign with ES256/RS256 (verified via JWKS)
        if alg in ("ES256", "RS256"):
            jwks = _get_jwks_client()
            if jwks is not None:
                try:
                    signing_key = jwks.get_signing_key_from_jwt(access_token)
                    claims = _pyjwt.decode(
                        access_token,
                        signing_key.key,
                        algorithms=[alg],
                        audience="authenticated",
                        leeway=30,
                    )
                    uid = claims.get("sub")
                    if uid:
                        meta = claims.get("user_metadata") or {}
                        email = claims.get("email", "")
                        return {
                            "uid": uid,
                            "email": email,
                            "name": meta.get("name") or meta.get("full_name") or (email.split("@")[0] if email else "User"),
                            "role": meta.get("role", ""),
                            "picture": meta.get("avatar_url", "") or meta.get("picture", ""),
                        }
                except Exception:
                    pass

        # 2) Legacy HS256 shared JWT secret
        if alg == "HS256" and Config.SUPABASE_JWT_SECRET:
            try:
                claims = _pyjwt.decode(
                    access_token,
                    Config.SUPABASE_JWT_SECRET,
                    algorithms=["HS256"],
                    audience="authenticated",
                    leeway=30,
                )
                uid = claims.get("sub")
                if uid:
                    meta = claims.get("user_metadata") or {}
                    email = claims.get("email", "")
                    return {
                        "uid": uid,
                        "email": email,
                        "name": meta.get("name") or meta.get("full_name") or (email.split("@")[0] if email else "User"),
                        "role": meta.get("role", ""),
                        "picture": meta.get("avatar_url", "") or meta.get("picture", ""),
                    }
            except Exception:
                pass

    # 3) Server fallback verification via Supabase Auth API
    client = get_supabase_client()
    if client is None:
        raise ValueError("Supabase client is not initialized.")

    user_resp = client.auth.get_user(access_token)
    sb_user = getattr(user_resp, "user", None)
    if sb_user is None:
        raise ValueError("Invalid or expired Supabase session.")

    meta = getattr(sb_user, "user_metadata", None) or {}
    email = getattr(sb_user, "email", "") or ""
    return {
        "uid": sb_user.id,
        "email": email,
        "name": meta.get("name") or meta.get("full_name") or (email.split("@")[0] if email else "User"),
        "role": meta.get("role", ""),
        "picture": meta.get("avatar_url", "") or meta.get("picture", ""),
    }


def require_auth(fn):
    """Flask route decorator enforcing a valid Supabase JWT or signed local token."""

    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not _supabase_initialized and _init_error is None:
            init_supabase()

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return jsonify({"error": "Authentication required. Missing Bearer token."}), 401

        id_token = auth_header.split(" ", 1)[1].strip()
        if not id_token:
            return jsonify({"error": "Authentication required. Empty token."}), 401

        if not is_supabase_ready():
            decoded_local = verify_local_token(id_token, Config.SECRET_KEY)
            if not decoded_local:
                return jsonify({"error": "Invalid or expired session. Please sign in again."}), 401
            db = get_db()
            user_doc = db.collection("users").document(decoded_local["uid"]).get()
            u_data = user_doc.to_dict() if user_doc.exists else {}
            if u_data.get("blocked") or u_data.get("isBlocked"):
                return jsonify({"error": "Your account has been suspended by an administrator."}), 403
            role = u_data.get("role", decoded_local.get("role", "Student"))
            g.user = {
                "uid": decoded_local["uid"],
                "email": decoded_local.get("email", ""),
                "name": u_data.get("name") or decoded_local.get("name", "User"),
                "role": role,
                "picture": "",
            }
            return fn(*args, **kwargs)

        try:
            decoded = _verify_supabase_token(id_token)
            db = get_db()
            user_doc = db.collection("users").document(decoded["uid"]).get()
            u_data = user_doc.to_dict() if user_doc.exists else {}
            if u_data.get("blocked") or u_data.get("isBlocked"):
                return jsonify({"error": "Your account has been suspended by an administrator."}), 403
            role = u_data.get("role") or "Student"
            if role == "Admin" and u_data.get("role") != "Admin":
                role = "Student"
            g.user = {
                "uid": decoded["uid"],
                "email": decoded.get("email", ""),
                "name": u_data.get("name") or decoded.get("name", "User"),
                "role": role,
                "picture": decoded.get("picture", ""),
            }
        except Exception as exc:
            return jsonify({"error": f"Invalid or expired Supabase auth token: {exc}"}), 401

        return fn(*args, **kwargs)

    return wrapper


def require_role(*allowed_roles: str):
    """Flask route decorator enforcing user role membership."""

    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            role = str((getattr(g, "user", {}) or {}).get("role") or "")
            if role not in allowed_roles and role != "Admin":
                return jsonify({"error": f"Access denied. Requires role: {', '.join(allowed_roles)}."}), 403
            return fn(*args, **kwargs)

        return wrapper

    return decorator


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def log_activity(
    db,
    uid: str,
    title: str,
    description: str,
    category: str = "general",
    ref_id: str = "",
) -> None:
    """Record a user activity event in Supabase/local store for the dashboard timeline."""
    try:
        db.collection("activities").add(
            {
                "uid": uid,
                "title": title,
                "description": description,
                "category": category,
                "refId": ref_id,
                "createdAt": utc_now_iso(),
            }
        )
    except Exception:
        pass


def create_notification(
    db,
    uid: str,
    title: str,
    message: str,
    category: str = "info",
    ref_id: str = "",
) -> None:
    """Create an in-app notification for a specific user."""
    try:
        db.collection("notifications").add(
            {
                "uid": uid,
                "title": title,
                "message": message,
                "category": category,
                "refId": ref_id,
                "read": False,
                "createdAt": utc_now_iso(),
            }
        )
    except Exception:
        pass


def record_admin_log(
    db,
    admin_uid: str,
    admin_email: str,
    action: str,
    target_type: str = "",
    target_id: str = "",
    details: str = "",
    ip_address: str = "",
) -> None:
    """Persist an administrative audit event once into admin_activity_logs."""
    entry = {
        "adminId": admin_uid,
        "adminEmail": admin_email,
        "action": action,
        "targetType": target_type,
        "targetId": str(target_id),
        "details": details,
        "ipAddress": ip_address,
        "createdAt": utc_now_iso(),
    }
    try:
        db.collection("admin_activity_logs").add(entry)
    except Exception:
        pass
