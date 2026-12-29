"""Authentication & user profile routes backed by Supabase Auth/DB or Local Mode."""

import time
from pathlib import Path

from flask import Blueprint, g, jsonify, request
from werkzeug.utils import secure_filename

from config import Config
from services.supabase_service import (
    get_db,
    get_supabase_client,
    is_supabase_ready,
    log_activity,
    require_auth,
    utc_now_iso,
)
from services.local_store import UPLOAD_DIR, login_local_account, register_local_account
from services.seed_data import DEMO_USERS, ensure_seed_data

auth_bp = Blueprint("auth_api", __name__, url_prefix="/api/auth")

PUBLIC_ROLES = {"Student", "Land Owner", "PG Owner"}
CANONICAL_ROLES = {"Student", "Land Owner", "PG Owner", "Admin"}
ROLE_ALIASES = {
    "student": "Student",
    "buyer": "Student",
    "buyer/student": "Student",
    "land owner": "Land Owner",
    "landowner": "Land Owner",
    "land_owner": "Land Owner",
    "seller": "Land Owner",
    "owner": "PG Owner",
    "pg owner": "PG Owner",
    "pgowner": "PG Owner",
    "pg_owner": "PG Owner",
    "admin": "Admin",
}


def normalize_role(raw_role: str) -> str:
    text = str(raw_role or "").strip()
    if not text:
        return ""
    if text in CANONICAL_ROLES:
        return text
    return ROLE_ALIASES.get(text.lower(), "")


@auth_bp.get("/demo-users")
def list_demo_users():
    """Return safe public metadata for demo cards (empty when demo seeding is disabled)."""
    if not Config.ENABLE_DEMO_SEED:
        return jsonify({"users": []})
    db = get_db()
    ensure_seed_data(db)
    return jsonify({
        "users": [
            {"uid": u["uid"], "email": u["email"], "name": u["name"], "role": u["role"]}
            for u in DEMO_USERS
        ]
    })


def _upsert_user_doc(db, user_info: dict, role: str, phone: str = "", city: str = "", pin_code: str = ""):
    uid = user_info["uid"]
    doc_ref = db.collection("users").document(uid)
    now = utc_now_iso()
    snap = doc_ref.get()
    if snap.exists:
        data = snap.to_dict() or {}
        if role and not data.get("role"):
            doc_ref.update({"role": role, "updatedAt": now})
            data["role"] = role
        data["uid"] = uid
        return data
    profile = {
        "uid": uid,
        "email": user_info.get("email", ""),
        "name": user_info.get("name", "User"),
        "photoUrl": user_info.get("picture", ""),
        "role": role or "Student",
        "phone": phone,
        "city": city or "Belagavi",
        "pinCode": pin_code or "590009",
        "savedIds": [],
        "createdAt": now,
        "updatedAt": now,
    }
    doc_ref.set(profile)
    return profile


@auth_bp.post("/register")
@auth_bp.post("/local/register")
def local_register():
    """Register a user and return profile + JWT token in a single fast round-trip."""
    if is_supabase_ready():
        return jsonify({"error": "Use Supabase Auth when Supabase is configured."}), 400
    payload = request.get_json(silent=True) or {}
    email = str(payload.get("email") or "").strip()
    password = str(payload.get("password") or "")
    name = str(payload.get("name") or "").strip()
    raw_role = str(payload.get("role") or "Student").strip()
    role = normalize_role(raw_role)
    if not role or role not in PUBLIC_ROLES:
        return jsonify({"error": "Public registration only supports Student, Land Owner, or PG Owner roles."}), 403
    try:
        db = get_db()
        ensure_seed_data(db)
        user, token = register_local_account(email, password, name, Config.SECRET_KEY, role=role)
        profile = _upsert_user_doc(
            db,
            user,
            role,
            phone=str(payload.get("phone") or "").strip(),
            city=str(payload.get("city") or "").strip(),
            pin_code=str(payload.get("pinCode") or "").strip(),
        )
        return jsonify({"user": user, "profile": profile, "token": token}), 201
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@auth_bp.post("/login")
@auth_bp.post("/local/login")
def local_login():
    """Sign in a user (including seeded demo accounts) and return JWT token + profile."""
    if is_supabase_ready():
        return jsonify({"error": "Use Supabase Auth when Supabase is configured."}), 400
    payload = request.get_json(silent=True) or {}
    email = str(payload.get("email") or "").strip()
    password = str(payload.get("password") or "")
    try:
        db = get_db()
        ensure_seed_data(db)
        user, token = login_local_account(email, password, Config.SECRET_KEY)
        snap = db.collection("users").document(user["uid"]).get()
        profile = None
        if snap.exists:
            profile = snap.to_dict() or {}
            if profile.get("blocked") or profile.get("isBlocked"):
                return jsonify({"error": "Your account has been suspended by an administrator."}), 403
            profile["uid"] = user["uid"]
            norm = normalize_role(profile.get("role")) or normalize_role(user.get("role")) or "Student"
            profile["role"] = norm
            user["role"] = norm
        return jsonify({"user": user, "profile": profile, "token": token})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 401


_PRIVATE_DOC_FOLDERS = {"documents", "document", "deeds", "ulpin", "certificates", "land_docs", "land-documents"}
_ALLOWED_MEDIA_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
_ALLOWED_DOC_EXTS = {".pdf", ".jpg", ".jpeg", ".png"}
_MAX_MEDIA_BYTES = 5 * 1024 * 1024
_MAX_DOC_BYTES = 10 * 1024 * 1024


@auth_bp.post("/upload")
@auth_bp.post("/local/upload")
@require_auth
def local_upload():
    """Upload photos to 3dulpin-media (public) and private land deeds to 3dulpin-documents (signed URL)."""
    folder = secure_filename(str(request.form.get("folder") or "files")).lower() or "files"
    uid = secure_filename(g.user["uid"])
    is_private_doc = folder in _PRIVATE_DOC_FOLDERS
    allowed_exts = _ALLOWED_DOC_EXTS if is_private_doc else _ALLOWED_MEDIA_EXTS
    max_bytes = _MAX_DOC_BYTES if is_private_doc else _MAX_MEDIA_BYTES

    if is_supabase_ready():
        sb = get_supabase_client()
        bucket = Config.SUPABASE_DOCS_BUCKET if is_private_doc else Config.SUPABASE_MEDIA_BUCKET
        urls = []
        paths = []
        for file in request.files.getlist("files"):
            if not file or not file.filename:
                continue
            ext = Path(file.filename).suffix.lower()
            if ext not in allowed_exts:
                return jsonify({"error": f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(allowed_exts))}"}), 400
            file_bytes = file.read()
            if len(file_bytes) > max_bytes:
                limit_mb = max_bytes // (1024 * 1024)
                return jsonify({"error": f"File exceeds {limit_mb} MB limit."}), 400
            safe_name = f"{int(time.time() * 1000)}_{secure_filename(file.filename)}"
            storage_path = f"{folder}/{uid}/{safe_name}"
            opts = {"content-type": file.mimetype or "application/octet-stream", "upsert": "true"}
            sb.storage.from_(bucket).upload(storage_path, file_bytes, opts)
            paths.append({"bucket": bucket, "path": storage_path})
            if is_private_doc:
                signed = sb.storage.from_(bucket).create_signed_url(storage_path, 3600)
                signed_url = (
                    signed.get("signedURL") or signed.get("signedUrl")
                    if isinstance(signed, dict)
                    else ""
                )
                urls.append(signed_url)
            else:
                pub = sb.storage.from_(bucket).get_public_url(storage_path)
                urls.append(pub)
        return jsonify({"urls": urls, "bucket": bucket, "private": is_private_doc, "files": paths})

    target_dir = Path(UPLOAD_DIR) / folder / uid
    target_dir.mkdir(parents=True, exist_ok=True)

    urls = []
    for file in request.files.getlist("files"):
        if not file or not file.filename:
            continue
        ext = Path(file.filename).suffix.lower()
        if ext not in allowed_exts:
            return jsonify({"error": f"Unsupported file type '{ext}'. Allowed: {', '.join(sorted(allowed_exts))}"}), 400
        file_bytes = file.read()
        if len(file_bytes) > max_bytes:
            limit_mb = max_bytes // (1024 * 1024)
            return jsonify({"error": f"File exceeds {limit_mb} MB limit."}), 400
        safe_name = f"{int(time.time() * 1000)}_{secure_filename(file.filename)}"
        dest = target_dir / safe_name
        dest.write_bytes(file_bytes)
        urls.append(f"/static/uploads/{folder}/{uid}/{safe_name}")
    return jsonify({"urls": urls, "private": is_private_doc})


@auth_bp.get("/profile")
@require_auth
def get_profile():
    """Return the signed-in user's Supabase/store profile, creating a minimal doc if needed."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    doc_ref = db.collection("users").document(uid)
    snap = doc_ref.get()

    if snap.exists:
        profile = snap.to_dict()
        profile["uid"] = uid
        return jsonify({"profile": profile})

    # First-time sign-in (e.g., Google SSO) before role selection
    default_profile = {
        "uid": uid,
        "email": g.user.get("email", ""),
        "name": g.user.get("name", "User"),
        "photoUrl": g.user.get("picture", ""),
        "role": g.user.get("role", ""),
        "phone": "",
        "city": "",
        "pinCode": "",
        "savedIds": [],
        "createdAt": utc_now_iso(),
        "updatedAt": utc_now_iso(),
    }
    doc_ref.set(default_profile)
    return jsonify({"profile": default_profile, "needsRole": not bool(default_profile["role"])})


@auth_bp.post("/profile")
@require_auth
def upsert_profile():
    """Create or update the authenticated user's profile and role."""
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    name = str(payload.get("name") or g.user.get("name") or "").strip()
    raw_role = str(payload.get("role") or "").strip()
    role = normalize_role(raw_role)
    phone = str(payload.get("phone") or "").strip()
    city = str(payload.get("city") or "").strip()
    pin_code = str(payload.get("pinCode") or "").strip()

    if not name or len(name) < 2:
        return jsonify({"error": "Full name must be at least 2 characters."}), 400
    if raw_role and not role:
        return jsonify({"error": f"Role must be one of: {', '.join(sorted(PUBLIC_ROLES))}."}), 400
    if role == "Admin" and g.user.get("role") != "Admin":
        return jsonify({"error": "Administrator role cannot be self-assigned."}), 403
    if pin_code and (not pin_code.isdigit() or len(pin_code) not in (5, 6)):
        return jsonify({"error": "PIN code must be 5 or 6 digits."}), 400

    doc_ref = db.collection("users").document(uid)
    existing = doc_ref.get()
    now = utc_now_iso()

    if existing.exists:
        updates = {
            "name": name,
            "phone": phone,
            "city": city,
            "pinCode": pin_code,
            "updatedAt": now,
        }
        if role:
            updates["role"] = role
        doc_ref.update(updates)
        merged = existing.to_dict()
        merged.update(updates)
        merged["uid"] = uid
    else:
        if not role:
            return jsonify({"error": "Please select a role (Student, Land Owner, or PG Owner)."}), 400
        merged = {
            "uid": uid,
            "email": g.user.get("email", ""),
            "name": name,
            "photoUrl": g.user.get("picture", ""),
            "role": role,
            "phone": phone,
            "city": city,
            "pinCode": pin_code,
            "savedIds": [],
            "createdAt": now,
            "updatedAt": now,
        }
        doc_ref.set(merged)
        log_activity(
            db,
            uid,
            "Account Created",
            f"Joined 3Dulpin as {role}.",
            category="auth",
        )

    return jsonify({"profile": merged})
