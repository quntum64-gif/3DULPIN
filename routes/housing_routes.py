"""Student Room, PG & Hostel routes with AI Ranking and radius filtering."""

from flask import Blueprint, g, jsonify, request

from services.ai_ranking_service import STANDARD_FACILITIES, haversine_km, rank_accommodations
from services.supabase_service import get_db, log_activity, require_auth, utc_now_iso
from services.seed_data import ANGADI_COORDS, ensure_seed_data

housing_bp = Blueprint("housing_api", __name__, url_prefix="/api/housing")


def _parse_float(value, default=None):
    try:
        if value is None or value == "":
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


@housing_bp.get("")
@require_auth
def search_housing():
    """Search Room/PG/Hostel listings and return AI-ranked Best Match results."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]

    q = str(request.args.get("q") or "").strip().lower()
    housing_type = str(request.args.get("type") or "").strip()
    building_type = str(request.args.get("buildingType") or "").strip()
    sharing_type = str(request.args.get("sharingType") or "").strip()
    facilities_raw = str(request.args.get("facilities") or "").strip()
    req_facilities = [f.strip() for f in facilities_raw.split(",") if f.strip()]
    strict_facilities = request.args.get("strictFacilities") == "true"
    priority = str(request.args.get("priority") or "balanced").strip().lower()
    min_rating = _parse_float(request.args.get("minRating"))
    budget = _parse_float(request.args.get("budget"))
    budget_mode = str(request.args.get("budgetMode") or "max").strip().lower()
    user_lat = _parse_float(request.args.get("lat"), ANGADI_COORDS["lat"])
    user_lng = _parse_float(request.args.get("lng"), ANGADI_COORDS["lng"])
    radius_km = _parse_float(request.args.get("maxDistance") or request.args.get("radiusKm"), 15.0) or 15.0
    mine_only = request.args.get("mineOnly") == "true"

    docs = db.collection("accommodations").stream()
    filtered = []

    for snap in docs:
        item = snap.to_dict()
        item["id"] = snap.id
        if str(item.get("status", "")).lower() == "rejected" or str(item.get("approvalStatus", "")).lower() == "rejected":
            continue

        if mine_only and item.get("ownerId") != uid:
            continue

        if housing_type and housing_type.lower() != "all":
            if str(item.get("type", "")).lower() != housing_type.lower():
                continue
        if building_type and building_type.lower() != "all":
            if str(item.get("buildingType", "")).lower() != building_type.lower():
                continue
        if sharing_type and sharing_type.lower() != "all":
            if sharing_type.lower() not in str(item.get("sharingType", "")).lower():
                continue
        if min_rating is not None and float(item.get("rating") or 0) < min_rating:
            continue
        if strict_facilities and req_facilities:
            def _norm(s):
                return str(s).lower().replace("-", "").replace(" ", "")
            item_facs = {_norm(f) for f in (item.get("facilities") or [])}
            if not all(_norm(rf) in item_facs for rf in req_facilities):
                continue

        # Strict budget filtering: exact budget matches ONLY that price; max mode allows <= budget
        if budget is not None and budget > 0:
            rent = float(item.get("rent") or 0)
            if budget_mode == "exact":
                if abs(rent - budget) > 1e-6:
                    continue
            else:
                if rent > budget:
                    continue

        if q:
            haystack = " ".join(
                [
                    str(item.get("title", "")),
                    str(item.get("address", "")),
                    str(item.get("city", "")),
                    str(item.get("pinCode", "")),
                    str(item.get("type", "")),
                    str(item.get("buildingType", "")),
                ]
            ).lower()
            if q not in haystack:
                continue

        # Radius filter when user coordinates are provided
        if (
            user_lat is not None
            and user_lng is not None
            and item.get("lat") is not None
            and item.get("lng") is not None
        ):
            dist = haversine_km(
                user_lat, user_lng, float(item["lat"]), float(item["lng"])
            )
            if dist > radius_km:
                continue

        filtered.append(item)

    ranked = rank_accommodations(
        filtered,
        budget=budget,
        user_lat=user_lat,
        user_lng=user_lng,
        radius_km=radius_km,
        priority=priority,
        priority_facilities=req_facilities,
    )
    for item in ranked:
        if item.get("lat") is not None and item.get("lng") is not None:
            item["distanceFromAngadiKm"] = haversine_km(
                ANGADI_COORDS["lat"],
                ANGADI_COORDS["lng"],
                float(item["lat"]),
                float(item["lng"]),
            )
    return jsonify(
        {
            "listings": ranked,
            "facilitiesCatalog": STANDARD_FACILITIES,
            "collegeCoords": ANGADI_COORDS,
        }
    )


@housing_bp.post("")
@require_auth
def create_housing():
    """Create a Room, PG, or Hostel listing (stored in Supabase/store; photos in Storage)."""
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    title = str(payload.get("title") or "").strip()
    acc_type = str(payload.get("type") or "PG").strip()
    rent = _parse_float(payload.get("rent"))
    floors = int(_parse_float(payload.get("floors"), 2) or 2)
    beds_available = int(_parse_float(payload.get("bedsAvailable"), 1) or 1)
    address = str(payload.get("address") or "").strip()
    city = str(payload.get("city") or "").strip()
    pin_code = str(payload.get("pinCode") or "").strip()
    lat = _parse_float(payload.get("lat"))
    lng = _parse_float(payload.get("lng"))
    owner_name = str(payload.get("ownerName") or g.user.get("name") or "").strip()
    owner_phone = str(payload.get("ownerPhone") or "").strip()
    description = str(payload.get("description") or "").strip()
    rating = _parse_float(payload.get("rating"), 4.5) or 4.5
    facilities = (
        payload.get("facilities") if isinstance(payload.get("facilities"), list) else []
    )
    photos = payload.get("photos") if isinstance(payload.get("photos"), list) else []

    if not title or len(title) < 3:
        return jsonify({"error": "Listing title is required (min 3 characters)."}), 400
    if acc_type not in ("Room", "PG", "Hostel"):
        return jsonify({"error": "Type must be Room, PG, or Hostel."}), 400
    if rent is None or rent <= 0:
        return jsonify({"error": "Monthly rent must be a positive number."}), 400
    if not address or not city or not pin_code:
        return jsonify({"error": "Address, city, and PIN code are required."}), 400
    if not owner_phone:
        return jsonify({"error": "Owner phone number is required."}), 400
    if lat is None or lng is None:
        return jsonify({"error": "Please select a map pin location."}), 400

    clean_facilities = [
        fac for fac in STANDARD_FACILITIES if fac.lower() in {str(f).lower() for f in facilities}
    ]

    listing = {
        "title": title,
        "type": acc_type,
        "rent": rent,
        "floors": max(1, min(20, floors)),
        "bedsAvailable": max(1, beds_available),
        "address": address,
        "city": city,
        "pinCode": pin_code,
        "lat": lat,
        "lng": lng,
        "facilities": clean_facilities,
        "photos": photos,
        "rating": max(1.0, min(5.0, rating)),
        "ownerId": uid,
        "ownerName": owner_name,
        "ownerPhone": owner_phone,
        "ownerEmail": g.user.get("email", ""),
        "description": description,
        "noOfflineDeposit": True,
        "noBroker": True,
        "createdAt": utc_now_iso(),
    }

    _, doc_ref = db.collection("accommodations").add(listing)
    listing["id"] = doc_ref.id

    log_activity(
        db,
        uid,
        "Published Student Housing",
        f"Added {acc_type} '{title}' at Rs {int(rent):,}/month.",
        category="housing",
        ref_id=doc_ref.id,
    )
    return jsonify({"listing": listing}), 201


@housing_bp.delete("/<housing_id>")
@require_auth
def delete_housing(housing_id: str):
    """Allow listing owner to remove their Room/PG/Hostel listing."""
    db = get_db()
    uid = g.user["uid"]
    doc_ref = db.collection("accommodations").document(housing_id)
    snap = doc_ref.get()
    if not snap.exists:
        return jsonify({"error": "Listing not found."}), 404
    if snap.to_dict().get("ownerId") != uid and g.user.get("role") != "Admin":
        return jsonify({"error": "Only the owner or Admin can delete this listing."}), 403

    try:
        doc_ref.delete()
    except Exception as exc:
        msg = str(exc)
        if "chk_booking_single_target" in msg or "23514" in msg or "foreign key" in msg.lower():
            return jsonify({"error": "This listing has historical bookings and cannot be deleted yet. Apply the updated constraint in SQL Editor to allow deletion while keeping receipts."}), 409
        return jsonify({"error": "Failed to delete listing."}), 500
    return jsonify({"deleted": True, "id": housing_id})
