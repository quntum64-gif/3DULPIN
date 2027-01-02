"""Dashboard summary, saved items, and notification routes."""

from concurrent.futures import ThreadPoolExecutor
from flask import Blueprint, g, jsonify, request

from services.ai_ranking_service import haversine_km, rank_accommodations
from services.supabase_service import get_db, require_auth, require_role
from services.seed_data import ANGADI_COORDS, ensure_seed_data

dashboard_bp = Blueprint("dashboard_api", __name__, url_prefix="/api")

# Persistent thread pool so worker threads keep warm thread-local Supabase connections alive
_DASH_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix="dash_sb")


@dashboard_bp.get("/dashboard/stats")
@dashboard_bp.get("/dashboard/summary")
@require_auth
def dashboard_summary():
    """Return live dashboard stats, recent user activity, saved IDs, and map pins."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]

    # Fetch all independent dashboard collections in parallel (huge speedup in Supabase mode)
    def _fetch_all(col_name: str):
        return db.collection(col_name).stream()

    def _fetch_where(col_name: str, field: str, val: str):
        return db.collection(col_name).where(field, "==", val).stream()

    def _fetch_user():
        return db.collection("users").document(uid).get()

    f_lands = _DASH_POOL.submit(_fetch_all, "lands")
    f_sales = _DASH_POOL.submit(_fetch_all, "sale_listings")
    f_offers = _DASH_POOL.submit(_fetch_all, "offers")
    f_acc = _DASH_POOL.submit(_fetch_all, "accommodations")
    f_bookings = _DASH_POOL.submit(_fetch_all, "bookings")
    f_user = _DASH_POOL.submit(_fetch_user)
    f_acts = _DASH_POOL.submit(_fetch_where, "activities", "uid", uid)
    f_notifs = _DASH_POOL.submit(_fetch_where, "notifications", "uid", uid)

    land_snaps = f_lands.result()
    sale_snaps = f_sales.result()
    offer_snaps = f_offers.result()
    acc_snaps = f_acc.result()
    booking_snaps = f_bookings.result()
    user_snap = f_user.result()
    act_snaps = f_acts.result()
    notif_snaps = f_notifs.result()

    lands = []
    my_parcels_count = 0
    pending_verifications = 0
    total_registry_lands = 0
    for snap in land_snaps:
        total_registry_lands += 1
        item = snap.to_dict() or {}
        item["id"] = snap.id
        item["pinKind"] = "land"
        owner_id = item.get("ownerId") or item.get("sellerId")
        linked_uids = item.get("linkedUids") or []
        is_mine = owner_id == uid or uid in linked_uids
        if is_mine:
            my_parcels_count += 1
        if is_mine or bool(item.get("isDemo")):
            lands.append(item)
        if str(item.get("status", "")).lower() in ("pending", "disputed"):
            pending_verifications += 1
    lands.sort(key=lambda x: x.get("ulpin", ""))

    active_listings_count = 0
    sale_listings = []
    for snap in sale_snaps:
        s_doc = snap.to_dict() or {}
        if s_doc.get("status", "Active") == "Active":
            active_listings_count += 1
            s_doc["id"] = snap.id
            s_doc.pop("ulpin", None)
            sale_listings.append(s_doc)

    open_offers_count = 0
    for snap in offer_snaps:
        o = snap.to_dict() or {}
        if o.get("status") in ("Pending", "Accepted") and (
            g.user.get("role") == "Admin" or o.get("buyerId") == uid or o.get("sellerId") == uid
        ):
            open_offers_count += 1

    housing_raw = []
    for snap in acc_snaps:
        item = snap.to_dict() or {}
        item["id"] = snap.id
        item["pinKind"] = "housing"
        if item.get("lat") is not None and item.get("lng") is not None:
            item["distanceFromAngadiKm"] = haversine_km(
                ANGADI_COORDS["lat"],
                ANGADI_COORDS["lng"],
                float(item["lat"]),
                float(item["lng"]),
            )
        housing_raw.append(item)

    housing = rank_accommodations(
        housing_raw,
        user_lat=ANGADI_COORDS["lat"],
        user_lng=ANGADI_COORDS["lng"],
        radius_km=15.0,
    )
    for item in housing:
        item["pinKind"] = "housing"
        if item.get("lat") is not None and item.get("lng") is not None:
            item["distanceFromAngadiKm"] = haversine_km(
                ANGADI_COORDS["lat"],
                ANGADI_COORDS["lng"],
                float(item["lat"]),
                float(item["lng"]),
            )

    bookings_ids = set()
    for snap in booking_snaps:
        b = snap.to_dict() or {}
        if b.get("studentId") == uid or b.get("ownerId") == uid:
            bookings_ids.add(snap.id)

    saved_ids = []
    if user_snap.exists:
        saved_ids = user_snap.to_dict().get("savedIds") or []

    activities = []
    for snap in act_snaps:
        act = snap.to_dict()
        act["id"] = snap.id
        activities.append(act)
    activities.sort(key=lambda x: x.get("createdAt", ""), reverse=True)

    unread_count = 0
    for snap in notif_snaps:
        if not snap.to_dict().get("read"):
            unread_count += 1

    return jsonify(
        {
            "stats": {
                "myParcels": my_parcels_count,
                "activeListings": active_listings_count,
                "openOffers": open_offers_count,
                "pendingVerifications": pending_verifications,
                "totalListings": total_registry_lands + len(housing),
                "landsCount": total_registry_lands,
                "myLandsCount": my_parcels_count,
                "saleListingsCount": active_listings_count,
                "housingCount": len(housing),
                "bookingsCount": len(bookings_ids),
                "savedCount": len(saved_ids),
                "unreadNotifications": unread_count,
            },
            "savedIds": saved_ids,
            "recentActivity": activities[:8],
            "mapItems": {
                "lands": lands,
                "saleListings": sale_listings,
                "housing": housing,
            },
        }
    )


@dashboard_bp.post("/saved/toggle")
@require_auth
def toggle_saved_item():
    """Bookmark or unbookmark a land parcel or housing listing ID on the user profile."""
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}
    item_id = str(payload.get("itemId") or "").strip()
    item_type = str(payload.get("itemType") or "general").strip()
    if not item_id:
        return jsonify({"error": "itemId is required."}), 400

    user_ref = db.collection("users").document(uid)
    snap = user_ref.get()
    data = snap.to_dict() if snap.exists else {}
    saved_ids = list(data.get("savedIds") or [])
    saved_types = dict(data.get("savedTypes") or {})

    if item_id in saved_ids:
        saved_ids.remove(item_id)
        saved_types.pop(item_id, None)
        is_saved = False
    else:
        saved_ids.append(item_id)
        saved_types[item_id] = item_type
        is_saved = True

    user_ref.set({"savedIds": saved_ids, "savedTypes": saved_types}, merge=True)
    return jsonify({"saved": is_saved, "savedIds": saved_ids, "savedTypes": saved_types})


@dashboard_bp.get("/notifications")
@require_auth
def list_notifications():
    """Return user's in-app notifications ordered newest first."""
    db = get_db()
    uid = g.user["uid"]
    items = []
    for snap in db.collection("notifications").where("uid", "==", uid).stream():
        n = snap.to_dict()
        n["id"] = snap.id
        items.append(n)
    items.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"notifications": items[:25]})


@dashboard_bp.post("/notifications/read-all")
@require_auth
def mark_notifications_read():
    """Mark all unread notifications for the signed-in user as read."""
    db = get_db()
    uid = g.user["uid"]
    for snap in db.collection("notifications").where("uid", "==", uid).stream():
        if not snap.to_dict().get("read"):
            snap.reference.update({"read": True})
    return jsonify({"ok": True})


@dashboard_bp.post("/reports")
@require_auth
def submit_complaint_report():
    """Allow an authenticated user to report an inappropriate listing or submit a complaint."""
    from services.supabase_service import utc_now_iso
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    target_type = str(payload.get("targetType") or "general").strip().lower()
    target_id = str(payload.get("targetId") or "").strip()
    target_title = str(payload.get("targetTitle") or "").strip()
    subject = str(payload.get("subject") or "").strip()
    description = str(payload.get("description") or "").strip()
    severity = str(payload.get("severity") or "Medium").strip().capitalize()

    if target_type not in ("land", "property", "pg", "room", "user", "general"):
        return jsonify({"error": "Invalid report targetType."}), 400
    if not subject or not description:
        return jsonify({"error": "Subject and description are required."}), 400
    if severity not in ("Low", "Medium", "High"):
        severity = "Medium"

    now = utc_now_iso()
    complaint = {
        "reporterId": uid,
        "reporterName": g.user.get("name", "User"),
        "reporterEmail": g.user.get("email", ""),
        "targetType": target_type,
        "targetId": target_id,
        "targetTitle": target_title,
        "subject": subject,
        "description": description,
        "severity": severity,
        "status": "Open",
        "resolutionNote": "",
        "createdAt": now,
    }
    _, ref = db.collection("complaints").add(complaint)
    complaint["id"] = ref.id

    col_map = {
        "land": "lands",
        "property": "sale_listings",
        "pg": "accommodations",
        "room": "accommodations",
    }
    if target_id and target_type in col_map:
        doc_ref = db.collection(col_map[target_type]).document(target_id)
        snap = doc_ref.get()
        if snap.exists:
            cur = snap.to_dict() or {}
            doc_ref.update(
                {
                    "reported": True,
                    "reportCount": int(cur.get("reportCount") or 0) + 1,
                    "lastReportReason": subject,
                    "updatedAt": now,
                }
            )

    return jsonify({"complaint": complaint}), 201


@dashboard_bp.post("/reviews")
@require_auth
def submit_review():
    """Allow authenticated users to submit a review on a PG, Room, or Property."""
    from services.supabase_service import utc_now_iso
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}
    target_type = str(payload.get("targetType") or "pg").strip().lower()
    target_id = str(payload.get("targetId") or "").strip()
    comment = str(payload.get("comment") or "").strip()
    try:
        rating = int(payload.get("rating") or 5)
    except (TypeError, ValueError):
        return jsonify({"error": "Rating must be 1 to 5."}), 400
    if not target_id or rating < 1 or rating > 5:
        return jsonify({"error": "Valid targetId and rating (1-5) are required."}), 400
    review = {
        "authorId": uid,
        "authorName": g.user.get("name", "User"),
        "targetType": target_type,
        "targetId": target_id,
        "rating": rating,
        "comment": comment,
        "createdAt": utc_now_iso(),
    }
    _, ref = db.collection("reviews").add(review)
    review["id"] = ref.id
    return jsonify({"review": review}), 201


# Lightweight geocoding proxy with caching & Indian PIN code fallback for "Fly in 3D"
_GEOCODE_CACHE: dict[str, dict] = {}


def _http_get_json(url: str, timeout: float = 5.0):
    import json
    import urllib.request

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "3DULPIN/1.0 (+https://github.com/quntum64-gif/3DULPIN)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


@dashboard_bp.get("/geocode")
def geocode_location():
    """Proxy geocoding for Fly in 3D so Nominatim User-Agent/CORS/PIN lookups work reliably."""
    import re
    import urllib.parse

    q = str(request.args.get("q") or "").strip()[:120]
    if not q:
        return jsonify({"error": "Query parameter q is required."}), 400

    cache_key = q.lower()
    if cache_key in _GEOCODE_CACHE:
        return jsonify(_GEOCODE_CACHE[cache_key])

    result = None
    is_pin = bool(re.fullmatch(r"\d{6}", q))

    def _nom_lookup(params: dict, default_zoom: float = 14.5):
        qs = urllib.parse.urlencode(params)
        url = f"https://nominatim.openstreetmap.org/search?{qs}"
        rows = _http_get_json(url, timeout=5.0)
        if isinstance(rows, list) and rows:
            top = rows[0]
            return {
                "lat": float(top["lat"]),
                "lng": float(top["lon"]),
                "label": str(top.get("display_name") or q),
                "zoom": default_zoom,
            }
        return None

    # 1. For 6-digit Indian PIN codes try Nominatim postalcode + Zippopotam fallback
    if is_pin:
        try:
            result = _nom_lookup(
                {"format": "json", "limit": "1", "countrycodes": "in", "postalcode": q},
                default_zoom=14.6,
            )
        except Exception:
            result = None
        if not result:
            try:
                zp = _http_get_json(f"https://api.zippopotam.us/in/{q}", timeout=4.0)
                places = zp.get("places") if isinstance(zp, dict) else None
                if places:
                    p = places[0]
                    lat_v = p.get("latitude")
                    lng_v = p.get("longitude")
                    pname = p.get("place name") or q
                    state = p.get("state") or ""
                    label = ", ".join(x for x in (pname, state, q, "India") if x)
                    if lat_v and lng_v:
                        result = {
                            "lat": float(lat_v),
                            "lng": float(lng_v),
                            "label": label,
                            "zoom": 14.6,
                        }
                    else:
                        result = _nom_lookup(
                            {
                                "format": "json",
                                "limit": "1",
                                "countrycodes": "in",
                                "q": f"{pname}, {state}, India",
                            },
                            default_zoom=14.6,
                        )
            except Exception:
                result = None

    # 2. General search biased to India first, then global Nominatim
    if not result:
        try:
            result = _nom_lookup(
                {"format": "json", "limit": "1", "countrycodes": "in", "q": q},
                default_zoom=15.0 if len(q.split()) >= 2 else 13.5,
            )
        except Exception:
            result = None

    if not result and not is_pin:
        try:
            result = _nom_lookup(
                {"format": "json", "limit": "1", "q": q},
                default_zoom=13.5,
            )
        except Exception:
            result = None

    # 3. Photon (Komoot) OSM fallback if Nominatim rate-limits or fails
    if not result:
        try:
            ph_url = f"https://photon.komoot.io/api/?limit=1&q={urllib.parse.quote(q)}"
            ph = _http_get_json(ph_url, timeout=5.0)
            feats = ph.get("features") if isinstance(ph, dict) else None
            if feats:
                geom = feats[0].get("geometry") or {}
                coords = geom.get("coordinates") or []
                props = feats[0].get("properties") or {}
                if len(coords) >= 2:
                    label_parts = [
                        props.get("name"),
                        props.get("city") or props.get("county"),
                        props.get("state"),
                        props.get("country"),
                    ]
                    label = ", ".join(str(p) for p in label_parts if p) or q
                    result = {
                        "lng": float(coords[0]),
                        "lat": float(coords[1]),
                        "label": label,
                        "zoom": 14.5 if is_pin else 13.8,
                    }
        except Exception:
            result = None

    if not result:
        return jsonify({"error": "Location or PIN code not found."}), 404

    if len(_GEOCODE_CACHE) >= 200:
        _GEOCODE_CACHE.clear()
    _GEOCODE_CACHE[cache_key] = result
    return jsonify(result)
