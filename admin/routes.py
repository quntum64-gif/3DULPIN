"""Separate Admin Panel routes, RBAC enforcement, rate-limited auth, and management APIs."""

import threading
import time
from collections import defaultdict
from functools import wraps
from typing import Any, Dict, List, Optional, Tuple

from flask import (
    Blueprint,
    abort,
    g,
    jsonify,
    make_response,
    redirect,
    render_template,
    request,
    send_file,
)
from werkzeug.security import check_password_hash

from config import Config
from services.local_store import (
    _verify_password,
    create_local_token,
    login_local_account,
    verify_local_token,
)
from services.pdf_service import generate_land_record_pdf
from services.seed_data import ensure_seed_data
from services.supabase_service import (
    _verify_supabase_token,
    create_notification,
    create_supabase_anon_client,
    get_db,
    is_supabase_ready,
    record_admin_log,
    utc_now_iso,
)

admin_bp = Blueprint(
    "admin_bp",
    __name__,
    url_prefix="/admin",
    template_folder="templates",
    static_folder="static",
    static_url_path="/static",
)
admin_api_bp = Blueprint("admin_api", __name__, url_prefix="/api/admin")

ADMIN_COOKIE_NAME = "_3dulpin_admin_token"
ALLOWED_ROLES = {"Student", "Land Owner", "PG Owner", "Admin"}

# Sliding-window login rate limiter (protected by lock)
_rate_lock = threading.Lock()
_failed_attempts: Dict[str, List[float]] = defaultdict(list)


def _client_ip() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "").split(",")[0].strip()
    return forwarded or request.remote_addr or "unknown"


def _rate_limit_check(key: str, multiplier: int = 1) -> Tuple[bool, int]:
    now = time.time()
    window = Config.ADMIN_RATE_LIMIT_WINDOW_SEC
    max_attempts = Config.ADMIN_RATE_LIMIT_MAX_ATTEMPTS * multiplier
    with _rate_lock:
        recent = [ts for ts in _failed_attempts.get(key, []) if now - ts < window]
        _failed_attempts[key] = recent
        if len(recent) >= max_attempts:
            retry_after = max(1, int(window - (now - recent[0])))
            return False, retry_after
    return True, 0


def _record_failed_attempt(key: str) -> None:
    now = time.time()
    with _rate_lock:
        _failed_attempts[key].append(now)


def _clear_failed_attempts(key: str) -> None:
    with _rate_lock:
        _failed_attempts.pop(key, None)


def _extract_admin_token() -> str:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        tok = auth_header.split(" ", 1)[1].strip()
        if tok:
            return tok
    return str(request.cookies.get(ADMIN_COOKIE_NAME) or "").strip()


def _resolve_admin_from_token(token: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    if not token:
        return None, "Authentication required."

    db = get_db()
    ensure_seed_data(db)

    if is_supabase_ready():
        # Allow env-configured root admin signed session token even in Supabase mode
        env_decoded = verify_local_token(token, Config.SECRET_KEY)
        if (
            env_decoded
            and env_decoded.get("uid") == "env_root_admin"
            and env_decoded.get("role") == "Admin"
            and Config.ADMIN_LOGIN_EMAIL
            and Config.ADMIN_PASSWORD_HASH
            and str(env_decoded.get("email") or "").lower() == Config.ADMIN_LOGIN_EMAIL
        ):
            return {
                "uid": "env_root_admin",
                "email": Config.ADMIN_LOGIN_EMAIL,
                "name": env_decoded.get("name") or "System Admin",
                "role": "Admin",
            }, None

        try:
            decoded = _verify_supabase_token(token)
        except Exception as exc:
            return None, f"Invalid or expired session: {exc}"
        uid = decoded["uid"]
        snap = db.collection("users").document(uid).get()
        u_data = snap.to_dict() if snap.exists else {}
        if u_data.get("blocked") or u_data.get("isBlocked"):
            return None, "Account suspended."
        role = u_data.get("role") or ""
        if role != "Admin":
            return None, "Admin privileges required."
        return {
            "uid": uid,
            "email": u_data.get("email") or decoded.get("email", ""),
            "name": u_data.get("name") or decoded.get("name", "Admin"),
            "role": "Admin",
        }, None

    # Local token check
    decoded_local = verify_local_token(token, Config.SECRET_KEY)
    if not decoded_local:
        return None, "Invalid or expired admin session."
    uid = decoded_local["uid"]
    snap = db.collection("users").document(uid).get()
    u_data = snap.to_dict() if snap.exists else {}
    if u_data.get("blocked") or u_data.get("isBlocked"):
        return None, "Account suspended."
    role = u_data.get("role") or decoded_local.get("role", "")
    if role != "Admin":
        return None, "Admin privileges required."
    return {
        "uid": uid,
        "email": u_data.get("email") or decoded_local.get("email", ""),
        "name": u_data.get("name") or decoded_local.get("name", "Admin"),
        "role": "Admin",
    }, None


def require_admin_api(fn):
    """Strict server-side RBAC guard for every /api/admin/* endpoint."""

    @wraps(fn)
    def wrapper(*args, **kwargs):
        token = _extract_admin_token()
        user, err = _resolve_admin_from_token(token)
        if not user:
            status = 403 if err in ("Admin privileges required.", "Account suspended.") else 401
            return jsonify({"error": err or "Unauthorized"}), status
        g.admin_user = user
        return fn(*args, **kwargs)

    return wrapper


def _verify_env_admin_password(password: str, stored_hash: str) -> bool:
    if not stored_hash:
        return False
    if stored_hash.startswith(("pbkdf2:", "scrypt:")):
        return check_password_hash(stored_hash, password)
    return _verify_password(password, stored_hash)


def _fresh_db():
    """Return DB adapter with in-memory cache cleared so Admin always sees live website changes."""
    db = get_db()
    if hasattr(db, "invalidate_all"):
        db.invalidate_all()
    return db


def _find_land_by_key(db, key: str):
    needle = str(key or "").strip()
    upper = needle.upper()
    direct = db.collection("lands").document(upper).get()
    if direct.exists:
        return direct.reference, {**(direct.to_dict() or {}), "id": direct.id}
    exact = db.collection("lands").document(needle).get()
    if exact.exists:
        return exact.reference, {**(exact.to_dict() or {}), "id": exact.id}
    for snap in db.collection("lands").stream():
        data = snap.to_dict() or {}
        if str(data.get("ulpin", "")).upper() == upper or snap.id == needle:
            return snap.reference, {**data, "id": snap.id}
    return None, None


# ==================== SSR ADMIN PAGES ====================
@admin_bp.get("")
@admin_bp.get("/")
def admin_root_redirect():
    token = _extract_admin_token()
    user, _ = _resolve_admin_from_token(token)
    if user:
        return redirect("/admin/dashboard")
    # Serve minimal hash-gate (secret code is verified server-side via POST /api/admin/auth/gate)
    return render_template("admin/gate.html"), 404


@admin_api_bp.post("/auth/gate")
def admin_hash_gate():
    """Verify URL hash fragment (e.g. #8970#) server-side without exposing the secret in HTML/JS."""
    ip = _client_ip()
    gate_key = f"gate:{ip}"
    allowed, _ = _rate_limit_check(gate_key, multiplier=2)
    if not allowed:
        return jsonify({"error": "Endpoint not found."}), 429
    payload = request.get_json(silent=True) or {}
    code = str(payload.get("code") or "").strip().strip("#/")
    allowed_slug = (Config.ADMIN_LOGIN_SLUG or "8970").strip("#/")
    if not code or code != allowed_slug:
        _record_failed_attempt(gate_key)
        return jsonify({"error": "Endpoint not found."}), 404
    _clear_failed_attempts(gate_key)
    return jsonify({"ok": True, "redirect": f"/admin/{allowed_slug}"})


@admin_bp.get("/dashboard")
def admin_dashboard_page():
    token = _extract_admin_token()
    user, _ = _resolve_admin_from_token(token)
    if not user:
        abort(404)
    return render_template("admin/dashboard.html", admin_user=user)


@admin_bp.get("/<path:slug>")
def admin_secret_login_page(slug: str):
    """Serve Admin Login only at the configured secret slug (e.g. /admin/8970); /admin/login is removed."""
    clean_slug = str(slug or "").strip("/")
    allowed_slug = Config.ADMIN_LOGIN_SLUG or "8970"
    if clean_slug not in (allowed_slug, f"#{allowed_slug}#"):
        abort(404)
    token = _extract_admin_token()
    user, _ = _resolve_admin_from_token(token)
    if user:
        return redirect("/admin/dashboard")
    return render_template("admin/login.html")


# ==================== ADMIN AUTHENTICATION APIs ====================
@admin_api_bp.post("/auth/login")
def admin_login():
    ip = _client_ip()
    payload = request.get_json(silent=True) or {}
    email = str(payload.get("email") or "").strip().lower()
    password = str(payload.get("password") or "")

    rate_key = f"{ip}:{email or 'anon'}"
    ip_key = f"ip:{ip}"
    for rk, mult in ((rate_key, 1), (ip_key, 3)):
        allowed, retry_after = _rate_limit_check(rk, mult)
        if not allowed:
            return (
                jsonify(
                    {
                        "error": f"Too many failed login attempts. Try again in {retry_after} seconds.",
                        "retryAfter": retry_after,
                    }
                ),
                429,
            )

    if not email or not password:
        _record_failed_attempt(rate_key)
        return jsonify({"error": "Admin email and password are required."}), 400

    db = get_db()
    ensure_seed_data(db)

    user_info = None
    token = ""

    # 1) Optional env-configured root admin credentials (hash-verified, never hardcoded)
    if (
        Config.ADMIN_LOGIN_EMAIL
        and Config.ADMIN_PASSWORD_HASH
        and email == Config.ADMIN_LOGIN_EMAIL
        and _verify_env_admin_password(password, Config.ADMIN_PASSWORD_HASH)
    ):
        user_info = {
            "uid": "env_root_admin",
            "email": email,
            "name": "System Admin",
            "role": "Admin",
        }
        if not is_supabase_ready():
            db.collection("users").document(user_info["uid"]).set(
                {
                    "uid": user_info["uid"],
                    "email": email,
                    "name": "System Admin",
                    "role": "Admin",
                    "blocked": False,
                    "updatedAt": utc_now_iso(),
                },
                merge=True,
            )
        token = create_local_token(user_info, Config.SECRET_KEY)

    # 2) Cloud Supabase Auth verification (use isolated anon client so service-role client is never mutated)
    if not user_info and is_supabase_ready():
        auth_client = None
        try:
            auth_client = create_supabase_anon_client()
            if auth_client is None:
                return jsonify({"error": "Supabase Auth is not configured."}), 503
            auth_res = auth_client.auth.sign_in_with_password({"email": email, "password": password})
            sb_user = getattr(auth_res, "user", None)
            session = getattr(auth_res, "session", None)
            if not sb_user or not session:
                raise ValueError("Invalid credentials.")
            # Always read fresh role from DB (bypass cache after SQL role updates)
            if hasattr(db, "_invalidate"):
                db._invalidate("users")
            snap = db.collection("users").document(sb_user.id).get()
            u_data = snap.to_dict() if snap.exists else {}
            if u_data.get("blocked") or u_data.get("isBlocked"):
                return jsonify({"error": "This admin account is suspended."}), 403
            role = u_data.get("role") or ""
            if role != "Admin":
                _record_failed_attempt(rate_key)
                _record_failed_attempt(ip_key)
                record_admin_log(
                    db, sb_user.id, email, "Unauthorized Admin Login Attempt",
                    "auth", sb_user.id, "Non-admin user attempted admin login.", ip
                )
                return jsonify({"error": "Access denied. Admin role required."}), 403
            user_info = {
                "uid": sb_user.id,
                "email": email,
                "name": u_data.get("name") or (sb_user.user_metadata or {}).get("name") or "Admin",
                "role": "Admin",
            }
            token = session.access_token
        except Exception as exc:
            err_name = type(exc).__name__
            err_msg = str(exc) or ""
            if "AuthApiError" in err_name or "Invalid" in err_msg or "invalid" in err_msg:
                _record_failed_attempt(rate_key)
                _record_failed_attempt(ip_key)
                return jsonify({"error": "Invalid admin credentials."}), 401
            return jsonify({"error": f"Admin authentication error: {err_msg or err_name}"}), 503

    # 3) Local store account verification (when Supabase keys are not yet configured)
    if not user_info and not is_supabase_ready():
        try:
            acct, tok = login_local_account(email, password, Config.SECRET_KEY)
            snap = db.collection("users").document(acct["uid"]).get()
            u_data = snap.to_dict() if snap.exists else {}
            if u_data.get("blocked") or u_data.get("isBlocked"):
                return jsonify({"error": "This account is suspended."}), 403
            role = u_data.get("role") or acct.get("role", "")
            if role != "Admin":
                _record_failed_attempt(rate_key)
                _record_failed_attempt(ip_key)
                record_admin_log(
                    db, acct["uid"], email, "Unauthorized Admin Login Attempt",
                    "auth", acct["uid"], "Non-admin user attempted admin login.", ip
                )
                return jsonify({"error": "Access denied. Admin role required."}), 403
            user_info = {
                "uid": acct["uid"],
                "email": acct["email"],
                "name": u_data.get("name") or acct["name"],
                "role": "Admin",
            }
            token = tok
        except ValueError:
            _record_failed_attempt(rate_key)
            _record_failed_attempt(ip_key)
            return jsonify({"error": "Invalid admin credentials."}), 401

    if not user_info or not token:
        _record_failed_attempt(rate_key)
        _record_failed_attempt(ip_key)
        return jsonify({"error": "Invalid admin credentials."}), 401

    _clear_failed_attempts(rate_key)
    _clear_failed_attempts(ip_key)
    record_admin_log(
        db, user_info["uid"], user_info["email"], "Admin Login",
        "auth", user_info["uid"], "Admin authenticated successfully.", ip
    )

    resp = make_response(jsonify({"user": user_info, "token": token}))
    resp.set_cookie(
        ADMIN_COOKIE_NAME,
        token,
        httponly=True,
        samesite="Lax",
        secure=Config.IS_PRODUCTION,
        max_age=7 * 24 * 3600,
        path="/",
    )
    return resp


@admin_api_bp.post("/auth/logout")
def admin_logout():
    token = _extract_admin_token()
    user, _ = _resolve_admin_from_token(token)
    if user:
        record_admin_log(
            get_db(), user["uid"], user["email"], "Admin Logout",
            "auth", user["uid"], "Signed out of Admin Panel.", _client_ip()
        )
    resp = make_response(jsonify({"ok": True}))
    resp.delete_cookie(ADMIN_COOKIE_NAME, path="/")
    return resp


@admin_api_bp.get("/auth/me")
@require_admin_api
def admin_me():
    return jsonify({"user": g.admin_user})


# ==================== DASHBOARD STATS & REAL CHARTS ====================
@admin_api_bp.get("/stats")
@admin_api_bp.get("/overview")
@require_admin_api
def admin_stats():
    """Return real database counts and distributions for Admin Dashboard KPIs & charts."""
    db = _fresh_db()
    ensure_seed_data(db)

    users = []
    role_counts = {"Student": 0, "Land Owner": 0, "PG Owner": 0, "Admin": 0}
    blocked_users = 0
    for snap in db.collection("users").stream():
        u = snap.to_dict() or {}
        u["uid"] = snap.id
        u.pop("passwordHash", None)
        u.pop("passwordSalt", None)
        users.append(u)
        r = str(u.get("role") or "Student")
        role_counts[r] = role_counts.get(r, 0) + 1
        if u.get("blocked") or u.get("isBlocked"):
            blocked_users += 1

    lands = []
    land_status_counts = {"Verified": 0, "Pending": 0, "Disputed": 0, "Rejected": 0}
    reported_lands = 0
    for snap in db.collection("lands").stream():
        p = snap.to_dict() or {}
        p["id"] = snap.id
        lands.append(p)
        st = str(p.get("status") or "Pending")
        land_status_counts[st] = land_status_counts.get(st, 0) + 1
        if p.get("reported"):
            reported_lands += 1

    properties = []
    prop_approval_counts = {"Approved": 0, "Pending": 0, "Rejected": 0}
    reported_props = 0
    for snap in db.collection("sale_listings").stream():
        s = snap.to_dict() or {}
        s["id"] = snap.id
        s.pop("ulpin", None)
        properties.append(s)
        ap = str(s.get("approvalStatus") or ("Rejected" if s.get("status") == "Rejected" else "Pending"))
        prop_approval_counts[ap] = prop_approval_counts.get(ap, 0) + 1
        if s.get("reported"):
            reported_props += 1

    pgs_hostels = []
    pgs_only_cnt = 0
    hostels_only_cnt = 0
    rooms = []
    rental_approval_counts = {"Approved": 0, "Pending": 0, "Rejected": 0}
    reported_rentals = 0
    for snap in db.collection("accommodations").stream():
        h = snap.to_dict() or {}
        h["id"] = snap.id
        t = str(h.get("type") or "PG").strip()
        if t == "Room":
            rooms.append(h)
        else:
            pgs_hostels.append(h)
            if t == "Hostel":
                hostels_only_cnt += 1
            else:
                pgs_only_cnt += 1
        ap = str(h.get("approvalStatus") or ("Rejected" if h.get("status") == "Rejected" else "Pending"))
        rental_approval_counts[ap] = rental_approval_counts.get(ap, 0) + 1
        if h.get("reported"):
            reported_rentals += 1

    complaints = []
    complaint_counts = {"Open": 0, "Under Review": 0, "Resolved": 0, "Dismissed": 0}
    for snap in db.collection("complaints").stream():
        c = snap.to_dict() or {}
        c["id"] = snap.id
        complaints.append(c)
        cst = str(c.get("status") or "Open")
        complaint_counts[cst] = complaint_counts.get(cst, 0) + 1

    bookings_cnt = sum(1 for _ in db.collection("bookings").stream())
    inquiries_cnt = sum(1 for _ in db.collection("inquiries").stream())
    reviews_cnt = sum(1 for _ in db.collection("reviews").stream())
    purchases_cnt = sum(1 for _ in db.collection("sale_purchases").stream())

    pending_approvals = (
        land_status_counts.get("Pending", 0)
        + land_status_counts.get("Disputed", 0)
        + prop_approval_counts.get("Pending", 0)
        + rental_approval_counts.get("Pending", 0)
    )
    open_complaints_cnt = complaint_counts.get("Open", 0) + complaint_counts.get("Under Review", 0)
    active_properties_cnt = sum(1 for s in properties if str(s.get("status", "Active")).lower() == "active")
    sold_properties_cnt = sum(1 for s in properties if str(s.get("status", "")).lower() in ("sold", "reserved"))
    room_beds_cnt = sum(int(h.get("bedsAvailable") or 0) for h in [*pgs_hostels, *rooms])

    # Real pending approval items from database (no mock rows)
    pending_queue: List[Dict[str, Any]] = []
    for p in lands:
        st = str(p.get("status") or "Pending")
        if st in ("Pending", "Disputed"):
            pending_queue.append({
                "kind": "land",
                "label": "Land Listing",
                "id": p.get("ulpin") or p["id"],
                "title": p.get("title") or p.get("ulpin") or "Land Parcel",
                "subtitle": f"{p.get('village') or p.get('locality') or p.get('district') or 'Karnataka'} · {st}",
                "createdAt": p.get("updatedAt") or p.get("createdAt") or "",
                "status": st,
            })
    for s in properties:
        ap = str(s.get("approvalStatus") or ("Rejected" if s.get("status") == "Rejected" else "Pending"))
        if ap == "Pending":
            pending_queue.append({
                "kind": "property",
                "label": "Property Listing",
                "id": s["id"],
                "title": s.get("title") or "Property Listing",
                "subtitle": f"{s.get('city') or s.get('district') or 'Karnataka'} · {s.get('propertyType') or 'Property'}",
                "createdAt": s.get("updatedAt") or s.get("createdAt") or "",
                "status": ap,
            })
    for h in [*pgs_hostels, *rooms]:
        ap = str(h.get("approvalStatus") or ("Rejected" if h.get("status") == "Rejected" else "Pending"))
        if ap == "Pending":
            pending_queue.append({
                "kind": "rental",
                "label": f"{h.get('type') or 'PG'} Listing",
                "id": h["id"],
                "title": h.get("title") or "Rental Listing",
                "subtitle": f"{h.get('address') or h.get('city') or 'Belagavi'}",
                "createdAt": h.get("updatedAt") or h.get("createdAt") or "",
                "status": ap,
            })
    pending_queue.sort(key=lambda x: x.get("createdAt", ""), reverse=True)

    # Real recent activity merged from admin logs + newest database records
    recent_events: List[Dict[str, Any]] = []
    for snap in db.collection("admin_activity_logs").stream():
        row = snap.to_dict() or {}
        recent_events.append({
            "kind": "admin",
            "title": row.get("action") or "Admin Action",
            "subtitle": row.get("details") or row.get("adminEmail") or "",
            "createdAt": row.get("createdAt") or "",
        })
    for u in users:
        if u.get("createdAt"):
            recent_events.append({
                "kind": "user",
                "title": f"User registered ({u.get('role') or 'Student'})",
                "subtitle": u.get("email") or u.get("name") or "",
                "createdAt": u.get("createdAt") or "",
            })
    for p in lands:
        if p.get("createdAt"):
            recent_events.append({
                "kind": "land",
                "title": "Land record added",
                "subtitle": f"{p.get('title') or p.get('ulpin')} · {p.get('district') or ''}".strip(" ·"),
                "createdAt": p.get("createdAt") or "",
            })
    for h in [*pgs_hostels, *rooms]:
        if h.get("createdAt"):
            recent_events.append({
                "kind": "rental",
                "title": f"{h.get('type') or 'PG'} listing added",
                "subtitle": h.get("title") or h.get("address") or "",
                "createdAt": h.get("createdAt") or "",
            })
    recent_events.sort(key=lambda x: x.get("createdAt", ""), reverse=True)

    # Real cumulative platform growth series built strictly from createdAt timestamps
    from datetime import datetime, timedelta, timezone
    range_param = str(request.args.get("range") or "30d").strip().lower()
    now_dt = datetime.now(timezone.utc)
    if range_param == "7d":
        cutoff_str = (now_dt - timedelta(days=7)).strftime("%Y-%m-%d")
    elif range_param == "30d":
        cutoff_str = (now_dt - timedelta(days=30)).strftime("%Y-%m-%d")
    else:
        cutoff_str = ""

    daily_users: Dict[str, int] = defaultdict(int)
    daily_listings: Dict[str, int] = defaultdict(int)
    all_dates = set()
    for u in users:
        d = str(u.get("createdAt") or "")[:10]
        if len(d) == 10:
            daily_users[d] += 1
            all_dates.add(d)
    for rec in [*lands, *properties, *pgs_hostels, *rooms]:
        d = str(rec.get("createdAt") or "")[:10]
        if len(d) == 10:
            daily_listings[d] += 1
            all_dates.add(d)

    sorted_dates = sorted(all_dates)
    cum_users = 0
    cum_listings = 0
    growth_points: List[Dict[str, Any]] = []
    for d in sorted_dates:
        cum_users += daily_users.get(d, 0)
        cum_listings += daily_listings.get(d, 0)
        if cutoff_str and d < cutoff_str:
            continue
        try:
            label = datetime.strptime(d, "%Y-%m-%d").strftime("%b %d")
        except ValueError:
            label = d
        growth_points.append({
            "date": d,
            "label": label,
            "users": cum_users,
            "listings": cum_listings,
            "total": cum_users + cum_listings,
        })
    if not growth_points:
        today_lbl = now_dt.strftime("%b %d")
        growth_points.append({
            "date": now_dt.strftime("%Y-%m-%d"),
            "label": today_lbl,
            "users": len(users),
            "listings": len(lands) + len(properties) + len(pgs_hostels) + len(rooms),
            "total": len(users) + len(lands) + len(properties) + len(pgs_hostels) + len(rooms),
        })

    return jsonify(
        {
            "stats": {
                "totalUsers": len(users),
                "activeUsers": len(users) - blocked_users,
                "blockedUsers": blocked_users,
                "totalLands": len(lands),
                "totalProperties": len(properties),
                "activeProperties": active_properties_cnt,
                "soldProperties": sold_properties_cnt,
                "totalPgsHostels": len(pgs_hostels),
                "totalPgsOnly": pgs_only_cnt,
                "totalHostelsOnly": hostels_only_cnt,
                "totalRooms": len(rooms),
                "totalRentalsAll": len(pgs_hostels) + len(rooms),
                "totalBedsAvailable": room_beds_cnt,
                "pendingApprovals": pending_approvals,
                "pendingPropsCount": prop_approval_counts.get("Pending", 0),
                "pendingRentalsCount": rental_approval_counts.get("Pending", 0),
                "openComplaints": open_complaints_cnt,
                "notificationCount": pending_approvals + open_complaints_cnt,
                "totalComplaints": len(complaints),
                "reportedItems": reported_lands + reported_props + reported_rentals,
                "totalBookings": bookings_cnt,
                "totalInquiries": inquiries_cnt,
                "totalReviews": reviews_cnt,
                "totalPurchases": purchases_cnt,
                "verifiedLandsCount": land_status_counts.get("Verified", 0),
                "pendingLandsCount": land_status_counts.get("Pending", 0),
                "disputedLandsCount": land_status_counts.get("Disputed", 0),
                "rejectedLandsCount": land_status_counts.get("Rejected", 0),
                "mode": "supabase" if is_supabase_ready() else "local",
                "rateLimitMax": Config.ADMIN_RATE_LIMIT_MAX_ATTEMPTS,
                "rateLimitWindowSec": Config.ADMIN_RATE_LIMIT_WINDOW_SEC,
            },
            "charts": {
                "usersByRole": role_counts,
                "listingsByCategory": {
                    "ULPIN Lands": len(lands),
                    "Sale Properties": len(properties),
                    "PGs & Hostels": len(pgs_hostels),
                    "Rooms": len(rooms),
                },
                "landVerification": land_status_counts,
                "complaintsByStatus": complaint_counts,
            },
            "growth": growth_points,
            "pendingQueue": pending_queue,
            "recentActivity": recent_events[:6],
            "range": range_param,
        }
    )


# ==================== USER MANAGEMENT ====================
@admin_api_bp.get("/users")
@require_admin_api
def admin_list_users():
    db = _fresh_db()
    ensure_seed_data(db)
    q = str(request.args.get("q") or "").strip().lower()
    role_filter = str(request.args.get("role") or "all").strip()
    status_filter = str(request.args.get("status") or "all").strip().lower()

    lands_by_owner = defaultdict(int)
    for snap in db.collection("lands").stream():
        oid = (snap.to_dict() or {}).get("ownerId")
        if oid:
            lands_by_owner[oid] += 1

    props_by_seller = defaultdict(int)
    for snap in db.collection("sale_listings").stream():
        sid = (snap.to_dict() or {}).get("sellerId")
        if sid:
            props_by_seller[sid] += 1

    bookings_by_user = defaultdict(int)
    for snap in db.collection("bookings").stream():
        b = snap.to_dict() or {}
        if b.get("studentId"):
            bookings_by_user[b["studentId"]] += 1

    users = []
    for snap in db.collection("users").stream():
        u = snap.to_dict() or {}
        uid = snap.id
        u["uid"] = uid
        u.pop("passwordHash", None)
        u.pop("passwordSalt", None)
        is_blocked = bool(u.get("blocked") or u.get("isBlocked"))
        u["blocked"] = is_blocked
        u["landsCount"] = lands_by_owner.get(uid, 0)
        u["propertiesCount"] = props_by_seller.get(uid, 0)
        u["bookingsCount"] = bookings_by_user.get(uid, 0)

        if role_filter != "all" and u.get("role") != role_filter:
            continue
        if status_filter == "blocked" and not is_blocked:
            continue
        if status_filter == "active" and is_blocked:
            continue
        if q:
            hay = f"{u.get('name', '')} {u.get('email', '')} {u.get('phone', '')} {u.get('city', '')}".lower()
            if q not in hay:
                continue
        users.append(u)

    users.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"users": users})


@admin_api_bp.patch("/users/<uid>/status")
@require_admin_api
def admin_toggle_user_status(uid: str):
    db = get_db()
    if uid == g.admin_user["uid"]:
        return jsonify({"error": "You cannot block your own active admin account."}), 400
    doc_ref = db.collection("users").document(uid)
    snap = doc_ref.get()
    if not snap.exists:
        return jsonify({"error": "User not found."}), 404

    payload = request.get_json(silent=True) or {}
    blocked = bool(payload.get("blocked"))
    reason = str(payload.get("reason") or "").strip()
    now = utc_now_iso()

    doc_ref.update({"blocked": blocked, "isBlocked": blocked, "blockedReason": reason, "updatedAt": now})
    user_data = doc_ref.get().to_dict() or {}
    user_data["uid"] = uid
    user_data.pop("passwordHash", None)

    action_label = "Blocked User Account" if blocked else "Unblocked User Account"
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], action_label,
        "user", uid, f"{user_data.get('email', uid)} ({reason or 'No note'})", _client_ip()
    )
    return jsonify({"user": user_data})


@admin_api_bp.patch("/users/<uid>/role")
@require_admin_api
def admin_update_user_role(uid: str):
    db = get_db()
    payload = request.get_json(silent=True) or {}
    new_role = str(payload.get("role") or "").strip()
    if new_role not in ALLOWED_ROLES:
        return jsonify({"error": f"Role must be one of: {', '.join(sorted(ALLOWED_ROLES))}."}), 400
    if uid == g.admin_user["uid"] and new_role != "Admin":
        return jsonify({"error": "You cannot revoke your own Admin role while signed in."}), 400

    doc_ref = db.collection("users").document(uid)
    snap = doc_ref.get()
    if not snap.exists:
        return jsonify({"error": "User not found."}), 404

    doc_ref.update({"role": new_role, "updatedAt": utc_now_iso()})
    updated = doc_ref.get().to_dict() or {}
    updated["uid"] = uid
    updated.pop("passwordHash", None)

    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], "Updated User Role",
        "user", uid, f"{updated.get('email', uid)} -> {new_role}", _client_ip()
    )
    create_notification(
        db, uid, "Account Role Updated",
        f"An admin updated your account role to {new_role}.",
        category="admin", ref_id=uid
    )
    return jsonify({"user": updated})


# ==================== LAND MANAGEMENT ====================
@admin_api_bp.get("/lands")
@admin_api_bp.get("/parcels/pending")
@require_admin_api
def admin_list_lands():
    db = _fresh_db()
    ensure_seed_data(db)
    q = str(request.args.get("q") or "").strip().lower()
    status_filter = str(request.args.get("status") or "all").strip().lower()
    reported_only = request.args.get("reported") == "true"

    items = []
    for snap in db.collection("lands").stream():
        p = snap.to_dict() or {}
        p["id"] = snap.id
        st = str(p.get("status") or "Pending").lower()
        if status_filter != "all" and st != status_filter:
            continue
        if reported_only and not p.get("reported"):
            continue
        if q:
            hay = f"{p.get('ulpin', '')} {p.get('title', '')} {p.get('surveyNumber', '')} {p.get('contactName', '')} {p.get('village', '')} {p.get('district', '')}".lower()
            if q not in hay:
                continue
        items.append(p)
    items.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"lands": items, "parcels": items})


@admin_api_bp.post("/lands/<ulpin>/verify")
@admin_api_bp.post("/parcels/<ulpin>/verify")
@require_admin_api
def admin_verify_land(ulpin: str):
    db = get_db()
    ensure_seed_data(db)
    ref, parcel = _find_land_by_key(db, ulpin)
    if not parcel:
        return jsonify({"error": "Land record not found."}), 404

    payload = request.get_json(silent=True) or {}
    action = str(payload.get("action") or "").strip().lower()
    notes = str(payload.get("notes") or "").strip()
    action_map = {
        "approve": ("Verified", "Approved"),
        "verified": ("Verified", "Approved"),
        "reject": ("Rejected", "Rejected"),
        "rejected": ("Rejected", "Rejected"),
        "mark disputed": ("Disputed", "Pending"),
        "disputed": ("Disputed", "Pending"),
    }
    if action not in action_map:
        return jsonify({"error": "Action must be Approve, Reject, or Mark Disputed."}), 400
    new_status, approval_status = action_map[action]
    now = utc_now_iso()

    ref.update(
        {
            "status": new_status,
            "approvalStatus": approval_status,
            "verified": new_status == "Verified",
            "verificationNotes": notes,
            "verifiedBy": g.admin_user["uid"],
            "verifiedAt": now,
            "updatedAt": now,
        }
    )
    parcel.update({"status": new_status, "approvalStatus": approval_status, "verified": new_status == "Verified", "verificationNotes": notes})

    owner_id = parcel.get("ownerId") or parcel.get("sellerId")
    if owner_id:
        create_notification(
            db, owner_id, f"Land Record {new_status}: {parcel.get('ulpin')}",
            notes or f"Admin marked your land parcel '{parcel.get('title')}' as {new_status}.",
            category="admin", ref_id=parcel["id"]
        )
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], f"Land {new_status}",
        "land", parcel.get("ulpin") or parcel["id"], notes or parcel.get("title", ""), _client_ip()
    )
    return jsonify({"land": parcel})


@admin_api_bp.patch("/lands/<ulpin>/report")
@require_admin_api
def admin_flag_land_report(ulpin: str):
    db = get_db()
    ref, parcel = _find_land_by_key(db, ulpin)
    if not parcel:
        return jsonify({"error": "Land record not found."}), 404
    payload = request.get_json(silent=True) or {}
    reported = bool(payload.get("reported"))
    reason = str(payload.get("reason") or "").strip()
    ref.update({"reported": reported, "lastReportReason": reason, "updatedAt": utc_now_iso()})
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"],
        "Flagged Reported Land" if reported else "Cleared Land Report",
        "land", parcel.get("ulpin") or parcel["id"], reason, _client_ip()
    )
    return jsonify({"ok": True, "reported": reported})


@admin_api_bp.delete("/lands/<ulpin>")
@require_admin_api
def admin_delete_land(ulpin: str):
    db = get_db()
    ref, parcel = _find_land_by_key(db, ulpin)
    if not parcel:
        return jsonify({"error": "Land record not found."}), 404
    ref.delete()
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], "Deleted Land Record",
        "land", parcel.get("ulpin") or parcel["id"], parcel.get("title", ""), _client_ip()
    )
    return jsonify({"deleted": True, "id": parcel["id"]})


# ==================== PROPERTY SALE MANAGEMENT ====================
@admin_api_bp.get("/properties")
@require_admin_api
def admin_list_properties():
    db = _fresh_db()
    ensure_seed_data(db)
    q = str(request.args.get("q") or "").strip().lower()
    approval_filter = str(request.args.get("approval") or "all").strip().lower()
    reported_only = request.args.get("reported") == "true"

    items = []
    for snap in db.collection("sale_listings").stream():
        s = snap.to_dict() or {}
        s["id"] = snap.id
        s.pop("ulpin", None)
        ap = str(s.get("approvalStatus") or ("Rejected" if s.get("status") == "Rejected" else "Pending"))
        s["approvalStatus"] = ap
        if approval_filter != "all" and ap.lower() != approval_filter:
            continue
        if reported_only and not s.get("reported"):
            continue
        if q:
            hay = f"{s.get('title', '')} {s.get('city', '')} {s.get('district', '')} {s.get('sellerName', '')} {s.get('propertyType', '')}".lower()
            if q not in hay:
                continue
        items.append(s)
    items.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"properties": items})


@admin_api_bp.patch("/properties/<listing_id>/approval")
@require_admin_api
def admin_approve_property(listing_id: str):
    db = get_db()
    ref = db.collection("sale_listings").document(listing_id)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Property listing not found."}), 404
    cur = snap.to_dict() or {}
    payload = request.get_json(silent=True) or {}
    action = str(payload.get("action") or "").strip().lower()
    notes = str(payload.get("notes") or "").strip()
    if action not in ("approve", "approved", "reject", "rejected"):
        return jsonify({"error": "Action must be Approve or Reject."}), 400
    is_approve = action.startswith("approve")
    new_approval = "Approved" if is_approve else "Rejected"
    new_status = "Active" if is_approve and cur.get("status") == "Rejected" else ("Rejected" if not is_approve else cur.get("status", "Active"))
    now = utc_now_iso()

    ref.update({"approvalStatus": new_approval, "status": new_status, "moderationNotes": notes, "updatedAt": now})
    if cur.get("sellerId"):
        create_notification(
            db, cur["sellerId"], f"Property Listing {new_approval}",
            notes or f"Your listing '{cur.get('title', '')}' was {new_approval.lower()} by admin.",
            category="admin", ref_id=listing_id
        )
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], f"Property {new_approval}",
        "property", listing_id, cur.get("title", ""), _client_ip()
    )
    return jsonify({"ok": True, "approvalStatus": new_approval, "status": new_status})


@admin_api_bp.patch("/properties/<listing_id>/report")
@require_admin_api
def admin_flag_property_report(listing_id: str):
    db = get_db()
    ref = db.collection("sale_listings").document(listing_id)
    if not ref.get().exists:
        return jsonify({"error": "Property listing not found."}), 404
    payload = request.get_json(silent=True) or {}
    reported = bool(payload.get("reported"))
    reason = str(payload.get("reason") or "").strip()
    ref.update({"reported": reported, "lastReportReason": reason, "updatedAt": utc_now_iso()})
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"],
        "Flagged Property Report" if reported else "Cleared Property Report",
        "property", listing_id, reason, _client_ip()
    )
    return jsonify({"ok": True, "reported": reported})


@admin_api_bp.delete("/properties/<listing_id>")
@require_admin_api
def admin_delete_property(listing_id: str):
    db = get_db()
    ref = db.collection("sale_listings").document(listing_id)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Property listing not found."}), 404
    title = (snap.to_dict() or {}).get("title", "")
    ref.delete()
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], "Removed Property Listing",
        "property", listing_id, title, _client_ip()
    )
    return jsonify({"deleted": True, "id": listing_id})


# ==================== STUDENT RENTAL MANAGEMENT (PGs, HOSTELS, ROOMS) ====================
@admin_api_bp.get("/rentals")
@require_admin_api
def admin_list_rentals():
    db = _fresh_db()
    ensure_seed_data(db)
    q = str(request.args.get("q") or "").strip().lower()
    kind = str(request.args.get("kind") or "all").strip().lower()
    approval_filter = str(request.args.get("approval") or "all").strip().lower()
    reported_only = request.args.get("reported") == "true"

    bookings_count = defaultdict(int)
    for bsnap in db.collection("bookings").stream():
        aid = (bsnap.to_dict() or {}).get("accommodationId")
        if aid:
            bookings_count[aid] += 1

    all_rentals = []
    items = []
    for snap in db.collection("accommodations").stream():
        h = snap.to_dict() or {}
        h["id"] = snap.id
        h_type = str(h.get("type") or "PG").strip()
        ap = str(h.get("approvalStatus") or ("Rejected" if h.get("status") == "Rejected" else "Pending"))
        h["approvalStatus"] = ap
        h["bookingsCount"] = bookings_count.get(snap.id, 0)
        all_rentals.append(h)

        if kind == "room" and h_type != "Room":
            continue
        if kind == "pg_hostel" and h_type not in ("PG", "Hostel"):
            continue
        if approval_filter != "all" and ap.lower() != approval_filter:
            continue
        if reported_only and not h.get("reported"):
            continue
        if q:
            hay = f"{h.get('title', '')} {h.get('ownerName', '')} {h.get('address', '')} {h.get('city', '')} {h_type}".lower()
            if q not in hay:
                continue
        items.append(h)

    items.sort(key=lambda x: (bool(x.get("isDemo")), not bool(x.get("reported")), float(x.get("rent") or 0)))
    total_pg = sum(1 for x in all_rentals if str(x.get("type") or "PG").strip() in ("PG", "Hostel"))
    total_rooms = sum(1 for x in all_rentals if str(x.get("type") or "PG").strip() == "Room")
    return jsonify(
        {
            "rentals": items,
            "summary": {
                "totalAll": len(all_rentals),
                "pgsHostels": total_pg,
                "rooms": total_rooms,
                "shown": len(items),
            },
        }
    )


@admin_api_bp.patch("/rentals/<acc_id>/approval")
@require_admin_api
def admin_approve_rental(acc_id: str):
    db = get_db()
    ref = db.collection("accommodations").document(acc_id)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Rental listing not found."}), 404
    cur = snap.to_dict() or {}
    payload = request.get_json(silent=True) or {}
    action = str(payload.get("action") or "").strip().lower()
    notes = str(payload.get("notes") or "").strip()
    if action not in ("approve", "approved", "reject", "rejected"):
        return jsonify({"error": "Action must be Approve or Reject."}), 400
    is_approve = action.startswith("approve")
    new_approval = "Approved" if is_approve else "Rejected"
    new_status = "Active" if is_approve else "Rejected"
    now = utc_now_iso()

    ref.update({"approvalStatus": new_approval, "status": new_status, "moderationNotes": notes, "updatedAt": now})
    if cur.get("ownerId"):
        create_notification(
            db, cur["ownerId"], f"Rental Listing {new_approval}",
            notes or f"Your listing '{cur.get('title', '')}' was {new_approval.lower()} by admin.",
            category="admin", ref_id=acc_id
        )
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], f"Rental {new_approval}",
        "rental", acc_id, cur.get("title", ""), _client_ip()
    )
    return jsonify({"ok": True, "approvalStatus": new_approval, "status": new_status})


@admin_api_bp.patch("/rentals/<acc_id>/report")
@require_admin_api
def admin_flag_rental_report(acc_id: str):
    db = get_db()
    ref = db.collection("accommodations").document(acc_id)
    if not ref.get().exists:
        return jsonify({"error": "Rental listing not found."}), 404
    payload = request.get_json(silent=True) or {}
    reported = bool(payload.get("reported"))
    reason = str(payload.get("reason") or "").strip()
    ref.update({"reported": reported, "lastReportReason": reason, "updatedAt": utc_now_iso()})
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"],
        "Flagged Rental Report" if reported else "Cleared Rental Report",
        "rental", acc_id, reason, _client_ip()
    )
    return jsonify({"ok": True, "reported": reported})


@admin_api_bp.delete("/rentals/<acc_id>")
@require_admin_api
def admin_delete_rental(acc_id: str):
    db = get_db()
    ref = db.collection("accommodations").document(acc_id)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Rental listing not found."}), 404
    title = (snap.to_dict() or {}).get("title", "")
    ref.delete()
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], "Removed Rental Listing",
        "rental", acc_id, title, _client_ip()
    )
    return jsonify({"deleted": True, "id": acc_id})


# ==================== COMPLAINTS & REPORTS ====================
@admin_api_bp.get("/complaints")
@require_admin_api
def admin_list_complaints():
    db = _fresh_db()
    status_filter = str(request.args.get("status") or "all").strip().lower()
    target_filter = str(request.args.get("targetType") or "all").strip().lower()
    q = str(request.args.get("q") or "").strip().lower()

    items = []
    for snap in db.collection("complaints").stream():
        c = snap.to_dict() or {}
        c["id"] = snap.id
        if status_filter != "all" and str(c.get("status") or "Open").lower() != status_filter:
            continue
        if target_filter != "all" and str(c.get("targetType") or "general").lower() != target_filter:
            continue
        if q:
            hay = f"{c.get('subject', '')} {c.get('description', '')} {c.get('targetTitle', '')} {c.get('reporterEmail', '')}".lower()
            if q not in hay:
                continue
        items.append(c)
    items.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"complaints": items})


@admin_api_bp.patch("/complaints/<complaint_id>")
@require_admin_api
def admin_update_complaint(complaint_id: str):
    db = get_db()
    ref = db.collection("complaints").document(complaint_id)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Complaint record not found."}), 404
    cur = snap.to_dict() or {}

    payload = request.get_json(silent=True) or {}
    new_status = str(payload.get("status") or "").strip()
    note = str(payload.get("resolutionNote") or "").strip()
    clear_report = bool(payload.get("clearReport"))
    if new_status not in ("Open", "Under Review", "Resolved", "Dismissed"):
        return jsonify({"error": "Status must be Open, Under Review, Resolved, or Dismissed."}), 400

    now = utc_now_iso()
    updates = {
        "status": new_status,
        "resolutionNote": note,
        "resolvedBy": g.admin_user["uid"],
        "resolvedAt": now if new_status in ("Resolved", "Dismissed") else "",
        "updatedAt": now,
    }
    ref.update(updates)

    if clear_report and cur.get("targetId"):
        col_map = {"land": "lands", "property": "sale_listings", "pg": "accommodations", "room": "accommodations"}
        t_type = cur.get("targetType")
        if t_type in col_map:
            t_ref = db.collection(col_map[t_type]).document(cur["targetId"])
            if t_ref.get().exists:
                t_ref.update({"reported": False, "updatedAt": now})

    if cur.get("reporterId"):
        create_notification(
            db, cur["reporterId"], f"Complaint {new_status}",
            note or f"Your report '{cur.get('subject', '')}' status is now {new_status}.",
            category="admin", ref_id=complaint_id
        )
    record_admin_log(
        db, g.admin_user["uid"], g.admin_user["email"], f"Complaint {new_status}",
        "complaint", complaint_id, f"{cur.get('subject', '')} ({note or 'Updated'})", _client_ip()
    )
    return jsonify({"complaint": {**cur, **updates, "id": complaint_id}})


# ==================== ADMIN ACTIVITY LOGS ====================
@admin_api_bp.get("/logs")
@require_admin_api
def admin_list_logs():
    db = _fresh_db()
    q = str(request.args.get("q") or "").strip().lower()
    limit = max(10, min(200, int(request.args.get("limit") or 100)))

    logs = []
    for snap in db.collection("admin_activity_logs").stream():
        row = snap.to_dict() or {}
        row["id"] = snap.id
        if q:
            hay = f"{row.get('action', '')} {row.get('adminEmail', '')} {row.get('targetType', '')} {row.get('targetId', '')} {row.get('details', '')}".lower()
            if q not in hay:
                continue
        logs.append(row)
    logs.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"logs": logs[:limit]})


# ==================== PAYMENT RECEIPTS VERIFICATION ====================
@admin_api_bp.get("/receipts")
@require_admin_api
def admin_list_receipts():
    """Return real payment receipts enriched with booking/purchase details and authenticity checks."""
    db = _fresh_db()
    ensure_seed_data(db)
    q = str(request.args.get("q") or "").strip().lower()
    status_filter = str(request.args.get("status") or "all").strip().lower()
    kind_filter = str(request.args.get("kind") or "all").strip().lower()

    bookings_map = {}
    for snap in db.collection("bookings").stream():
        b = snap.to_dict() or {}
        b["id"] = snap.id
        bookings_map[snap.id] = b

    purchases_map = {}
    for snap in db.collection("sale_purchases").stream():
        sp = snap.to_dict() or {}
        sp["id"] = snap.id
        purchases_map[snap.id] = sp

    users_map = {}
    for snap in db.collection("users").stream():
        u = snap.to_dict() or {}
        users_map[snap.id] = u

    latest_review = {}
    for snap in db.collection("admin_activity_logs").stream():
        log = snap.to_dict() or {}
        if str(log.get("targetType") or "").lower() == "payment":
            tid = str(log.get("targetId") or "")
            if not tid:
                continue
            prev = latest_review.get(tid)
            if not prev or str(log.get("createdAt") or "") > str(prev.get("createdAt") or ""):
                latest_review[tid] = log

    items = []
    for snap in db.collection("payments").stream():
        p = snap.to_dict() or {}
        pid = snap.id
        booking_id = str(p.get("bookingId") or "")
        purchase_id = str(p.get("salePurchaseId") or "")
        booking = bookings_map.get(booking_id) if booking_id else None
        purchase = purchases_map.get(purchase_id) if purchase_id else None
        user = users_map.get(str(p.get("studentId") or "")) or {}

        kind = "purchase" if purchase_id or purchase else "booking"
        if kind_filter != "all" and kind != kind_filter:
            continue

        order_id = str(p.get("razorpayOrderId") or "").strip()
        payment_id = str(p.get("razorpayPaymentId") or "").strip()
        raw_status = str(p.get("status") or "captured").strip().lower()
        review = latest_review.get(pid)
        review_action = str((review or {}).get("action") or "")

        if raw_status == "failed" or "Rejected" in review_action or "Flagged" in review_action:
            verification_label = "Rejected"
        elif raw_status == "refunded":
            verification_label = "Refunded"
        elif raw_status == "captured" and ("Approved" in review_action or "Verified" in review_action):
            verification_label = "Approved"
        elif raw_status == "captured":
            verification_label = "Pending Review"
        else:
            verification_label = "Pending"

        if status_filter != "all":
            if status_filter == "approved" and verification_label != "Approved":
                continue
            elif status_filter == "pending" and verification_label not in ("Pending Review", "Pending"):
                continue
            elif status_filter == "rejected" and verification_label != "Rejected":
                continue
            elif status_filter == "refunded" and verification_label != "Refunded":
                continue

        payer_name = (
            (booking or {}).get("studentName")
            or (purchase or {}).get("buyerName")
            or user.get("name")
            or "-"
        )
        payer_email = (
            (booking or {}).get("studentEmail")
            or (purchase or {}).get("buyerEmail")
            or user.get("email")
            or "-"
        )
        payer_phone = (
            (booking or {}).get("studentPhone")
            or (purchase or {}).get("buyerPhone")
            or user.get("phone")
            or "-"
        )
        title = (
            p.get("accommodationTitle")
            or (booking or {}).get("accommodationTitle")
            or (purchase or {}).get("propertyTitle")
            or "Payment"
        )
        owner_name = (booking or {}).get("ownerName") or (purchase or {}).get("sellerName") or "-"
        receipt_number = (purchase or {}).get("receiptNumber") or f"RCP-{pid[:8].upper()}"

        linked_amount = None
        if booking is not None:
            linked_amount = float(booking.get("amount") or booking.get("monthlyRent") or 0)
        elif purchase is not None:
            linked_amount = float(purchase.get("amountPaid") or purchase.get("askingPrice") or 0)
        pay_amount = float(p.get("amount") or 0)
        amount_match = linked_amount is None or abs(linked_amount - pay_amount) < 1.0

        row = {
            "id": pid,
            "receiptNumber": receipt_number,
            "kind": kind,
            "title": title,
            "payerName": payer_name,
            "payerEmail": payer_email,
            "payerPhone": payer_phone,
            "ownerName": owner_name,
            "amount": pay_amount,
            "currency": p.get("currency") or "INR",
            "gateway": p.get("gateway") or "Razorpay Test Mode",
            "razorpayOrderId": order_id,
            "razorpayPaymentId": payment_id,
            "bookingId": booking_id,
            "salePurchaseId": purchase_id,
            "status": raw_status,
            "verificationLabel": verification_label,
            "lastReviewNote": (review or {}).get("details", ""),
            "lastReviewedAt": (review or {}).get("createdAt", ""),
            "checks": {
                "hasOrderId": bool(order_id),
                "hasPaymentId": bool(payment_id),
                "hasLinkedRecord": bool(booking or purchase),
                "amountMatch": amount_match,
                "isTestDemo": ("demo" in order_id.lower() or "demo" in payment_id.lower() or "test" in str(p.get("gateway") or "").lower()),
            },
            "createdAt": p.get("createdAt") or "",
        }
        if q:
            hay = f"{pid} {receipt_number} {title} {payer_name} {payer_email} {order_id} {payment_id} {owner_name} {verification_label}".lower()
            if q not in hay:
                continue
        items.append(row)

    items.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"receipts": items})


@admin_api_bp.patch("/receipts/<payment_id>/verify")
@require_admin_api
def admin_verify_receipt(payment_id: str):
    """Approve (captured), Reject (failed), or Refund a payment receipt."""
    db = _fresh_db()
    ref = db.collection("payments").document(payment_id)
    snap = ref.get()
    if not snap.exists:
        return jsonify({"error": "Payment receipt not found."}), 404
    cur = snap.to_dict() or {}

    payload = request.get_json(silent=True) or {}
    action = str(payload.get("action") or "").strip().lower()
    notes = str(payload.get("notes") or "").strip()

    status_map = {
        "approve": ("captured", "Approved Payment Receipt"),
        "approved": ("captured", "Approved Payment Receipt"),
        "real": ("captured", "Approved Payment Receipt"),
        "verify": ("captured", "Approved Payment Receipt"),
        "reject": ("failed", "Rejected Payment Receipt"),
        "rejected": ("failed", "Rejected Payment Receipt"),
        "fake": ("failed", "Rejected Payment Receipt"),
        "flag": ("failed", "Rejected Payment Receipt"),
        "refunded": ("refunded", "Refunded Payment Receipt"),
    }
    if action not in status_map:
        return jsonify({"error": "Action must be approve, reject, or refunded."}), 400

    db_status, log_action = status_map[action]
    ref.update({"status": db_status})

    booking_id = str(cur.get("bookingId") or "")
    if booking_id:
        b_ref = db.collection("bookings").document(booking_id)
        if b_ref.get().exists:
            if db_status == "failed":
                b_ref.update({"paymentStatus": "Failed", "status": "cancelled"})
            elif db_status == "refunded":
                b_ref.update({"paymentStatus": "Refunded", "status": "cancelled"})
            else:
                b_ref.update({"paymentStatus": "Paid", "status": "confirmed"})

    student_id = str(cur.get("studentId") or "")
    if student_id:
        notif_state = "Approved" if db_status == "captured" else ("Rejected" if db_status == "failed" else "Refunded")
        create_notification(
            db,
            student_id,
            f"Payment Receipt {notif_state}",
            notes or f"Admin marked your receipt for '{cur.get('accommodationTitle') or 'Payment'}' as {notif_state}.",
            category="admin",
            ref_id=payment_id,
        )

    record_admin_log(
        db,
        g.admin_user["uid"],
        g.admin_user["email"],
        log_action,
        "payment",
        payment_id,
        notes or f"{cur.get('razorpayPaymentId') or payment_id} · Rs {cur.get('amount') or 0}",
        _client_ip(),
    )
    return jsonify({"ok": True, "id": payment_id, "status": db_status, "action": log_action})


# ==================== ULPIN CERTIFICATES VERIFICATION ====================
@admin_api_bp.get("/certificates/<ulpin>/pdf")
@require_admin_api
def admin_download_certificate_pdf(ulpin: str):
    """Admin-authenticated certificate PDF stream with live QR verification link (uses admin cookie)."""
    db = _fresh_db()
    ensure_seed_data(db)
    _, land = _find_land_by_key(db, ulpin)
    if not land:
        return jsonify({"error": "Land certificate not found."}), 404

    canon_ulpin = str(land.get("ulpin") or land["id"]).strip().upper()
    history = []
    for hsnap in db.collection("ownership_history").where("ulpin", "==", canon_ulpin).stream():
        h = hsnap.to_dict() or {}
        h["id"] = hsnap.id
        history.append(h)
    history.sort(key=lambda x: x.get("transferDate", x.get("date", "")))
    land["ownerHistory"] = history

    base_url = (Config.APP_BASE_URL or request.host_url).strip().rstrip("/")
    pdf_buffer = generate_land_record_pdf(land, verify_base_url=base_url)
    return send_file(
        pdf_buffer,
        mimetype="application/pdf",
        as_attachment=False,
        download_name=f"3Dulpin_Certificate_{canon_ulpin}.pdf",
    )


@admin_api_bp.get("/certificates")
@require_admin_api
def admin_list_certificates():
    """Return all ULPIN certificates enriched with attached documents, ownership chain, and integrity checks."""
    db = _fresh_db()
    ensure_seed_data(db)
    q = str(request.args.get("q") or "").strip().lower()
    status_filter = str(request.args.get("status") or "all").strip().lower()

    docs_by_ulpin = defaultdict(list)
    for snap in db.collection("land_documents").stream():
        d = snap.to_dict() or {}
        d["id"] = snap.id
        key = str(d.get("ulpin") or "").strip().upper()
        if key:
            docs_by_ulpin[key].append(d)

    history_by_ulpin = defaultdict(list)
    for snap in db.collection("ownership_history").stream():
        h = snap.to_dict() or {}
        h["id"] = snap.id
        key = str(h.get("ulpin") or "").strip().upper()
        if key:
            history_by_ulpin[key].append(h)

    items = []
    for snap in db.collection("lands").stream():
        p = snap.to_dict() or {}
        ulpin = str(p.get("ulpin") or snap.id).strip().upper()
        st = str(p.get("status") or "Pending").strip()
        if status_filter != "all" and st.lower() != status_filter:
            continue

        docs = docs_by_ulpin.get(ulpin, [])
        hist = history_by_ulpin.get(ulpin, [])
        sig_hash = str(p.get("digitalSignatureHash") or "").strip()
        cert_no = str(p.get("certificateNo") or "").strip()
        admin_pdf_url = f"/api/admin/certificates/{ulpin}/pdf"

        item = {
            "id": snap.id,
            "ulpin": ulpin,
            "title": p.get("title") or ulpin,
            "certificateNo": cert_no,
            "rtcYear": p.get("rtcYear") or "",
            "khataNumber": p.get("khataNumber") or "",
            "surveyNumber": p.get("surveyNumber") or "",
            "hissa": p.get("hissa") or "",
            "propertyType": p.get("propertyType") or "Land",
            "landType": p.get("landType") or "",
            "area": p.get("area") or 0,
            "areaUnit": p.get("areaUnit") or "sq ft",
            "village": p.get("village") or p.get("locality") or "",
            "taluka": p.get("taluka") or "",
            "district": p.get("district") or "",
            "ownerName": p.get("contactName") or "",
            "ownerPhone": p.get("contactPhone") or "",
            "digitalSignatureHash": sig_hash,
            "pdfUrl": admin_pdf_url,
            "qrUrl": f"/api/lands/{ulpin}/qr",
            "verifyUrl": f"/land/{ulpin}",
            "status": st,
            "approvalStatus": p.get("approvalStatus") or ("Approved" if st == "Verified" else "Pending"),
            "verified": bool(p.get("verified", st == "Verified")),
            "reported": bool(p.get("reported", False)),
            "isDemo": bool(p.get("isDemo", False)),
            "documents": [
                {
                    "id": d.get("id", ""),
                    "docName": d.get("docName") or d.get("fileName") or "Document",
                    "docType": d.get("docType") or "Document",
                    "fileUrl": (
                        admin_pdf_url
                        if not d.get("fileUrl") or str(d.get("fileUrl")).startswith("/api/lands/")
                        else d.get("fileUrl")
                    ),
                }
                for d in docs
            ],
            "historyCount": len(hist),
            "checks": {
                "validUlpinFormat": len(ulpin) == 14 and ulpin.isalnum(),
                "hasCertificateNo": bool(cert_no),
                "hasSignatureHash": len(sig_hash) >= 12,
                "hasDocuments": len(docs) > 0,
                "hasSurvey": bool(p.get("surveyNumber")),
            },
            "updatedAt": p.get("updatedAt") or p.get("createdAt") or "",
        }
        if q:
            hay = f"{ulpin} {cert_no} {item['title']} {item['ownerName']} {item['surveyNumber']} {item['khataNumber']} {item['district']} {sig_hash}".lower()
            if q not in hay:
                continue
        items.append(item)

    items.sort(key=lambda x: (x.get("status") != "Pending", x.get("status") != "Disputed", x.get("ulpin", "")))
    return jsonify({"certificates": items})
