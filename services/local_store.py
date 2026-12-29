"""Local persistent document-store & signed-token auth fallback.

Used automatically ONLY when Supabase credentials are not yet configured in .env,
allowing full registration, login, persistence, uploads, AI ranking, 3D maps,
and PDF generation out of the box with fast in-memory caching.
"""

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import jwt as _pyjwt
except ImportError:
    _pyjwt = None

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "local_data"
STORE_FILE = DATA_DIR / "3dulpin_store.json"
UPLOAD_DIR = BASE_DIR / "static" / "uploads"

_lock = threading.RLock()
_store_cache: Optional[Dict[str, Dict[str, Any]]] = None
_store_mtime: float = 0.0

DEFAULT_PBKDF2_ITERS = 24_000
LEGACY_PBKDF2_ITERS = 120_000


def _ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)


def _read_store() -> Dict[str, Dict[str, Any]]:
    global _store_cache, _store_mtime
    _ensure_dirs()
    if not STORE_FILE.exists():
        _store_cache = {}
        _store_mtime = 0.0
        return _store_cache
    try:
        mtime = STORE_FILE.stat().st_mtime
    except OSError:
        mtime = 0.0
    if _store_cache is not None and mtime == _store_mtime and mtime != 0.0:
        return _store_cache
    try:
        with STORE_FILE.open("r", encoding="utf-8") as f:
            data = json.load(f)
            _store_cache = data if isinstance(data, dict) else {}
            _store_mtime = mtime
            return _store_cache
    except Exception:
        _store_cache = {}
        return _store_cache


def _write_store(data: Dict[str, Dict[str, Any]]) -> None:
    global _store_cache, _store_mtime
    _ensure_dirs()
    _store_cache = data
    tmp = STORE_FILE.with_suffix(".tmp")
    payload = json.dumps(data, separators=(",", ":"))
    with tmp.open("w", encoding="utf-8") as f:
        f.write(payload)
    for attempt in range(4):
        try:
            tmp.replace(STORE_FILE)
            try:
                _store_mtime = STORE_FILE.stat().st_mtime
            except OSError:
                _store_mtime = time.time()
            return
        except PermissionError:
            time.sleep(0.015 * (attempt + 1))
    with STORE_FILE.open("w", encoding="utf-8") as f:
        f.write(payload)
    try:
        _store_mtime = STORE_FILE.stat().st_mtime
    except OSError:
        _store_mtime = time.time()
    try:
        tmp.unlink(missing_ok=True)
    except Exception:
        pass


class LocalSnapshot:
    def __init__(self, doc_id: str, data: Optional[Dict[str, Any]], doc_ref: "LocalDocumentRef"):
        self.id = doc_id
        self._data = dict(data) if data is not None else None
        self.reference = doc_ref

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> Dict[str, Any]:
        return dict(self._data) if self._data is not None else {}


class LocalDocumentRef:
    def __init__(self, db: "LocalFirestoreDB", collection_name: str, doc_id: str):
        self._db = db
        self._col = collection_name
        self.id = doc_id

    def get(self) -> LocalSnapshot:
        with _lock:
            store = _read_store()
            doc = store.get(self._col, {}).get(self.id)
            return LocalSnapshot(self.id, doc, self)

    def set(self, data: Dict[str, Any], merge: bool = False) -> None:
        with _lock:
            store = _read_store()
            col = store.setdefault(self._col, {})
            if merge and self.id in col and isinstance(col[self.id], dict):
                merged = dict(col[self.id])
                merged.update(data)
                col[self.id] = merged
            else:
                col[self.id] = dict(data)
            _write_store(store)

    def update(self, updates: Dict[str, Any]) -> None:
        with _lock:
            store = _read_store()
            col = store.setdefault(self._col, {})
            if self.id not in col:
                col[self.id] = {}
            col[self.id].update(updates)
            _write_store(store)

    def delete(self) -> None:
        with _lock:
            store = _read_store()
            col = store.get(self._col, {})
            if self.id in col:
                del col[self.id]
                _write_store(store)


class LocalQuery:
    def __init__(
        self,
        db: "LocalFirestoreDB",
        collection_name: str,
        filters: Optional[List[Tuple[str, str, Any]]] = None,
    ):
        self._db = db
        self._col = collection_name
        self._filters = filters or []

    def where(self, field: str, op: str, value: Any) -> "LocalQuery":
        return LocalQuery(
            self._db,
            self._col,
            [*self._filters, (field, op, value)],
        )

    def stream(self) -> List[LocalSnapshot]:
        with _lock:
            store = _read_store()
            col = store.get(self._col, {})
            results = []
            for doc_id, doc_data in col.items():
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
                    ref = LocalDocumentRef(self._db, self._col, doc_id)
                    results.append(LocalSnapshot(doc_id, doc_data, ref))
            return results


class LocalCollectionRef(LocalQuery):
    def document(self, doc_id: Optional[str] = None) -> LocalDocumentRef:
        return LocalDocumentRef(self._db, self._col, doc_id or uuid.uuid4().hex[:20])

    def add(self, data: Dict[str, Any]) -> Tuple[float, LocalDocumentRef]:
        doc_id = uuid.uuid4().hex[:20]
        ref = self.document(doc_id)
        ref.set(data)
        return time.time(), ref

    def bulk_set(self, items: Dict[str, Dict[str, Any]]) -> None:
        """Write multiple documents to this collection in one atomic disk write."""
        with _lock:
            store = _read_store()
            col = store.setdefault(self._col, {})
            for doc_id, doc_data in items.items():
                col[doc_id] = dict(doc_data)
            _write_store(store)


class LocalFirestoreDB:
    """Drop-in subset of google.cloud.firestore.Client backed by local JSON."""

    def collection(self, name: str) -> LocalCollectionRef:
        return LocalCollectionRef(self, name)


_local_db = LocalFirestoreDB()


def get_local_db() -> LocalFirestoreDB:
    return _local_db


# ==================== LOCAL PASSWORD HASHING & SIGNED TOKENS ====================
def _hash_password(
    password: str,
    salt_hex: Optional[str] = None,
    iterations: int = DEFAULT_PBKDF2_ITERS,
) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"{iterations}${salt.hex()}:{digest.hex()}"


def _verify_password(password: str, stored: str) -> bool:
    try:
        iterations = LEGACY_PBKDF2_ITERS
        rest = stored
        if "$" in stored:
            iter_str, rest = stored.split("$", 1)
            iterations = int(iter_str)
        salt_hex, hash_hex = rest.split(":", 1)
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), iterations
        )
        return hmac.compare_digest(digest.hex(), hash_hex)
    except Exception:
        return False


def create_local_token(user_payload: Dict[str, Any], secret: str) -> str:
    body = {
        "uid": user_payload["uid"],
        "email": user_payload["email"],
        "name": user_payload["name"],
        "role": user_payload.get("role", "Student"),
        "exp": int(time.time()) + 7 * 24 * 3600,
    }
    if _pyjwt is not None:
        return _pyjwt.encode(body, secret, algorithm="HS256")
    raw = base64.urlsafe_b64encode(json.dumps(body).encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(secret.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"local.{raw}.{sig}"


def verify_local_token(token: str, secret: str) -> Optional[Dict[str, Any]]:
    if _pyjwt is not None and not token.startswith("local."):
        try:
            return _pyjwt.decode(token, secret, algorithms=["HS256"])
        except Exception:
            return None
    try:
        prefix, raw, sig = token.split(".", 2)
        if prefix != "local":
            return None
        expected_sig = hmac.new(
            secret.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected_sig, sig):
            return None
        padded = raw + "=" * (-len(raw) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def upsert_seeded_local_account(uid: str, email: str, password: str, name: str, role: str) -> None:
    """Ensure a demo user account exists in _local_accounts for fast local JWT login."""
    email_norm = email.strip().lower()
    with _lock:
        store = _read_store()
        accounts = store.setdefault("_local_accounts", {})
        existing = accounts.get(uid)
        if existing and existing.get("email") == email_norm and existing.get("role") == role:
            return
        accounts[uid] = {
            "uid": uid,
            "email": email_norm,
            "name": name,
            "role": role,
            "passwordHash": _hash_password(password),
        }
        _write_store(store)


def register_local_account(
    email: str, password: str, name: str, secret: str, role: str = "Student"
) -> Tuple[Dict[str, Any], str]:
    email_norm = email.strip().lower()
    if not email_norm or "@" not in email_norm:
        raise ValueError("Please enter a valid email address.")
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters.")

    with _lock:
        store = _read_store()
        accounts = store.setdefault("_local_accounts", {})
        for existing in accounts.values():
            if existing.get("email") == email_norm:
                raise ValueError("An account with this email already exists. Try logging in.")

        uid = f"loc_{uuid.uuid4().hex[:16]}"
        account = {
            "uid": uid,
            "email": email_norm,
            "name": name.strip() or email_norm.split("@")[0],
            "role": role,
            "passwordHash": _hash_password(password),
        }
        accounts[uid] = account
        _write_store(store)

    token = create_local_token(account, secret)
    return {
        "uid": account["uid"],
        "email": account["email"],
        "name": account["name"],
        "role": account["role"],
    }, token


def login_local_account(email: str, password: str, secret: str) -> Tuple[Dict[str, Any], str]:
    email_norm = email.strip().lower()
    with _lock:
        store = _read_store()
        accounts = store.get("_local_accounts", {})
        for account in accounts.values():
            if account.get("email") == email_norm:
                if not _verify_password(password, account.get("passwordHash", "")):
                    raise ValueError("Incorrect password. Please try again.")
                token = create_local_token(account, secret)
                return {
                    "uid": account["uid"],
                    "email": account["email"],
                    "name": account["name"],
                    "role": account.get("role", "Student"),
                }, token
    raise ValueError("No account found with this email. Please register first.")
