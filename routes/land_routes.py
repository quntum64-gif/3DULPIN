"""Digital Land Record, Listings, Offers, Transactions & Admin Verification API routes."""

import uuid
from flask import Blueprint, g, jsonify, request, send_file

from services.supabase_service import (
    create_notification,
    get_db,
    log_activity,
    require_auth,
    require_role,
    utc_now_iso,
)
from services.pdf_service import generate_land_record_pdf, generate_transaction_receipt_pdf
from services.seed_data import ensure_seed_data, generate_ulpin, is_valid_ulpin

land_bp = Blueprint("land_api", __name__, url_prefix="/api/lands")
market_bp = Blueprint("market_api", __name__, url_prefix="/api")

LAND_TYPES = {"Residential", "Agricultural", "Commercial", "House", "Land"}


def _parse_float(value, default=None):
    try:
        if value is None or value == "":
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def _find_parcel_by_key(db, key: str):
    """Find a parcel doc snapshot and normalized dict by ULPIN, document ID, or survey number."""
    needle = str(key or "").strip()
    if not needle:
        return None, None
    upper = needle.upper()

    direct = db.collection("lands").document(upper).get()
    if direct.exists:
        data = direct.to_dict() or {}
        data["id"] = direct.id
        return direct.reference, data

    exact = db.collection("lands").document(needle).get()
    if exact.exists:
        data = exact.to_dict() or {}
        data["id"] = exact.id
        return exact.reference, data

    lower = needle.lower()
    for snap in db.collection("lands").stream():
        data = snap.to_dict() or {}
        if (
            str(data.get("ulpin", "")).lower() == lower
            or str(data.get("surveyNumber", "")).lower() == lower
        ):
            data["id"] = snap.id
            return snap.reference, data
    return None, None


def _get_parcel_docs(db, ulpin: str, fallback_docs=None):
    docs = []
    for snap in db.collection("land_documents").where("ulpin", "==", ulpin).stream():
        d = snap.to_dict() or {}
        d["id"] = snap.id
        docs.append(d)
    if not docs and isinstance(fallback_docs, list):
        docs = list(fallback_docs)
    docs.sort(key=lambda x: x.get("uploadedAt", ""), reverse=True)
    return docs


def _get_ownership_history(db, ulpin: str, fallback_history=None):
    history = []
    for snap in db.collection("ownership_history").where("ulpin", "==", ulpin).stream():
        h = snap.to_dict() or {}
        h["id"] = snap.id
        history.append(h)
    if not history and isinstance(fallback_history, list):
        history = list(fallback_history)
    history.sort(key=lambda x: x.get("transferDate", x.get("date", "")))
    return history


@land_bp.get("")
@require_auth
def list_lands():
    """Return user's own / claimed digital ULPIN parcels and (by default) the 20 seeded sample ULPIN records."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]

    q = str(request.args.get("q") or "").strip().lower()
    district = str(request.args.get("district") or "").strip().lower()
    land_type = str(request.args.get("landType") or request.args.get("propertyType") or "").strip().lower()
    scope = str(request.args.get("scope") or "all").strip().lower()
    min_area = _parse_float(request.args.get("minArea"))

    results = []
    for snap in db.collection("lands").stream():
        item = snap.to_dict() or {}
        item["id"] = snap.id
        owner_id = item.get("ownerId") or item.get("sellerId")
        linked_uids = item.get("linkedUids") or []
        is_mine = owner_id == uid or uid in linked_uids
        is_demo_sample = bool(item.get("isDemo"))

        # Third-party private parcels remain private; show own records + 20 demo sample ULPINs by default
        if scope == "mine":
            if not is_mine:
                continue
        elif not is_mine and not is_demo_sample:
            continue
        if district and district != "all":
            item_dist = f"{item.get('district', '')} {item.get('city', '')}".lower()
            if district not in item_dist:
                continue
        if land_type and land_type != "all":
            if (
                str(item.get("landType", "")).lower() != land_type
                and str(item.get("propertyType", "")).lower() != land_type
            ):
                continue

        area = float(item.get("area") or 0)
        if min_area is not None and area < min_area:
            continue

        if q:
            haystack = " ".join(
                [
                    str(item.get("ulpin", "")),
                    str(item.get("title", "")),
                    str(item.get("surveyNumber", "")),
                    str(item.get("district", "")),
                    str(item.get("address", "")),
                    str(item.get("city", "")),
                    str(item.get("pinCode", "")),
                    str(item.get("contactName", "")),
                ]
            ).lower()
            if q not in haystack:
                continue

        results.append(item)

    results.sort(key=lambda x: x.get("ulpin", ""))
    return jsonify({"lands": results})


@land_bp.post("/claim")
@require_auth
def claim_or_link_ulpin():
    """Verify an existing 14-char ULPIN and add it to the user's personal Digital Land Vault."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}
    raw_ulpin = str(payload.get("ulpin") or "").strip().upper()
    if not raw_ulpin:
        return jsonify({"error": "Please enter a 14-character ULPIN."}), 400

    ref, item = _find_parcel_by_key(db, raw_ulpin)
    if not item:
        return jsonify({"error": f"No digital land/house record found for ULPIN '{raw_ulpin}'."}), 404

    linked = list(item.get("linkedUids") or [])
    if uid not in linked and item.get("ownerId") != uid:
        linked.append(uid)
        ref.update({"linkedUids": linked, "updatedAt": utc_now_iso()})
        item["linkedUids"] = linked

    canon_ulpin = item.get("ulpin") or item["id"]
    item["documents"] = _get_parcel_docs(db, canon_ulpin, item.get("documents"))
    item["ownerHistory"] = _get_ownership_history(db, canon_ulpin, item.get("ownerHistory"))
    log_activity(db, uid, "Added ULPIN to Digital Vault", f"Verified & stored ULPIN {canon_ulpin} in personal vault.", category="land", ref_id=canon_ulpin)
    return jsonify({"land": item})


@land_bp.get("/ulpin/<ulpin>")
@require_auth
def lookup_by_ulpin(ulpin: str):
    """Fetch a parcel by 14-char ULPIN (or survey number) along with documents & history."""
    db = get_db()
    ensure_seed_data(db)
    raw = str(ulpin or "").strip()
    if not raw:
        return jsonify({"error": "Please enter a 14-character ULPIN code."}), 400

    upper = raw.upper()
    if len(upper) == 14 and not is_valid_ulpin(upper):
        return jsonify({"error": "ULPIN must be 14 uppercase alphanumeric characters (e.g., KA29BLG0000001)."}), 400

    _, item = _find_parcel_by_key(db, upper)
    if not item:
        return jsonify({"error": f"No digital land/house record found for ULPIN '{raw}'."}), 404

    canon_ulpin = item.get("ulpin") or item["id"]
    docs = _get_parcel_docs(db, canon_ulpin, item.get("documents"))
    history = _get_ownership_history(db, canon_ulpin, item.get("ownerHistory"))
    item["documents"] = docs
    item["ownerHistory"] = history

    # Include active listing if any
    active_listing = None
    for snap in db.collection("land_listings").where("ulpin", "==", canon_ulpin).stream():
        lst = snap.to_dict() or {}
        if lst.get("status") == "Active":
            lst["id"] = snap.id
            active_listing = lst
            break
    item["activeListing"] = active_listing

    return jsonify({"land": item, "documents": docs, "ownershipHistory": history})


@land_bp.post("")
@require_auth
def create_land():
    """Register a new digital land/house parcel with strict 14-char unique ULPIN."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    title = str(payload.get("title") or "").strip()
    land_type = str(payload.get("landType") or payload.get("propertyType") or "Residential").strip()
    property_type = "House" if land_type == "House" else "Land"
    pin_code = str(payload.get("pinCode") or "590009").strip()
    raw_ulpin = str(payload.get("ulpin") or "").strip().upper()
    if raw_ulpin:
        if not is_valid_ulpin(raw_ulpin):
            return jsonify({"error": "ULPIN must be exactly 14 uppercase letters and digits (A-Z, 0-9)."}), 400
        ulpin = raw_ulpin
    else:
        ulpin = generate_ulpin(pin_code)
        while db.collection("lands").document(ulpin).get().exists:
            ulpin = generate_ulpin(pin_code)

    # Reject duplicates cleanly
    existing_ref, existing_item = _find_parcel_by_key(db, ulpin)
    if existing_item:
        return jsonify({"error": f"Duplicate ULPIN '{ulpin}' already exists in the registry."}), 409

    survey_number = str(payload.get("surveyNumber") or "").strip() or f"SY-{ulpin[-4:]}"
    hissa = str(payload.get("hissa") or "1A").strip()
    area = _parse_float(payload.get("area"))
    area_unit = str(payload.get("areaUnit") or "sq ft").strip()
    price = _parse_float(payload.get("price"), 0) or 0
    floors = int(_parse_float(payload.get("floors"), 1 if property_type == "Land" else 2) or 1)
    district = str(payload.get("district") or "Belagavi").strip()
    village = str(payload.get("village") or district).strip()
    taluka = str(payload.get("taluka") or "Belagavi Urban").strip()
    hobli = str(payload.get("hobli") or "Belagavi South").strip()
    city = str(payload.get("city") or district).strip()
    address = str(payload.get("address") or city).strip()
    lat = _parse_float(payload.get("lat"), 15.8145)
    lng = _parse_float(payload.get("lng"), 74.4885)
    contact_name = str(payload.get("contactName") or g.user.get("name") or "").strip()
    contact_phone = str(payload.get("contactPhone") or "").strip()
    previous_owner = str(payload.get("previousOwner") or "").strip()
    description = str(payload.get("description") or "").strip()
    photos = payload.get("photos") if isinstance(payload.get("photos"), list) else []
    documents = payload.get("documents") if isinstance(payload.get("documents"), list) else []

    if not title or len(title) < 3:
        return jsonify({"error": "Property title is required (min 3 characters)."}), 400
    if area is None or area <= 0:
        return jsonify({"error": "Valid positive area is required."}), 400
    if not contact_phone:
        return jsonify({"error": "Owner contact phone is required."}), 400

    now = utc_now_iso()
    initial_status = "Verified"

    owner_history = []
    if previous_owner:
        owner_history.append(
            {
                "ulpin": ulpin,
                "ownerName": previous_owner,
                "fromOwner": "Original Record",
                "toOwner": previous_owner,
                "transferType": "Previous Registered Holder",
                "transferDate": "2022-01-15",
                "status": "Transferred",
            }
        )
    owner_history.append(
        {
            "ulpin": ulpin,
            "ownerName": contact_name,
            "fromOwner": previous_owner or "Registry Entry",
            "toOwner": contact_name,
            "transferType": "Registered ULPIN Owner",
            "transferDate": now[:10],
            "status": initial_status,
        }
    )

    record = {
        "ulpin": ulpin,
        "certificateNo": f"KA-BGM-ULPIN-2026-{ulpin[-4:]}",
        "khataNumber": f"KH-{ulpin[-3:]}",
        "rtcYear": "2025-2026",
        "title": title,
        "propertyType": property_type,
        "landType": land_type if land_type in LAND_TYPES else "Residential",
        "surveyNumber": survey_number,
        "hissa": hissa,
        "village": village,
        "taluka": taluka,
        "hobli": hobli,
        "area": area,
        "areaUnit": area_unit,
        "price": price,
        "floors": max(1, floors),
        "district": district,
        "address": address,
        "city": city,
        "pinCode": pin_code,
        "lat": lat,
        "lng": lng,
        "sceneX": _parse_float(payload.get("sceneX"), -26),
        "sceneZ": _parse_float(payload.get("sceneZ"), 18),
        "photos": photos,
        "documents": documents,
        "contactName": contact_name,
        "contactPhone": contact_phone,
        "sellerEmail": g.user.get("email", ""),
        "sellerId": uid,
        "ownerId": uid,
        "linkedUids": [uid],
        "description": description,
        "ownerHistory": owner_history,
        "status": initial_status,
        "verified": initial_status == "Verified",
        "noBroker": True,
        "createdAt": now,
    }

    db.collection("lands").document(ulpin).set(record)
    record["id"] = ulpin

    for idx, doc in enumerate(documents):
        doc_obj = doc if isinstance(doc, dict) else {"name": str(doc), "url": str(doc)}
        doc_id = f"{ulpin}_doc_{idx + 1}_{uuid.uuid4().hex[:6]}"
        db.collection("land_documents").document(doc_id).set(
            {
                "ulpin": ulpin,
                "docName": doc_obj.get("name") or doc_obj.get("docName") or f"Document {idx + 1}",
                "docType": doc_obj.get("type") or "Ownership Proof",
                "fileUrl": doc_obj.get("url") or doc_obj.get("fileUrl") or "",
                "uploadedBy": uid,
                "uploadedAt": now,
            }
        )

    for idx, hist in enumerate(owner_history):
        hist_id = f"{ulpin}_hist_{idx + 1}_{uuid.uuid4().hex[:6]}"
        db.collection("ownership_history").document(hist_id).set(hist)

    log_activity(
        db,
        uid,
        "Submitted ULPIN Land Record",
        f"Registered {record['landType']} '{title}' ({ulpin}) — Status: {initial_status}.",
        category="land",
        ref_id=ulpin,
    )
    return jsonify({"land": record}), 201


@land_bp.put("/<key>")
@require_auth
def update_land(key: str):
    """Update land parcel details (owner or Admin only; status verification reserved for Admin)."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    ref, parcel = _find_parcel_by_key(db, key)
    if not parcel:
        return jsonify({"error": "Land record not found."}), 404

    owner_id = parcel.get("ownerId") or parcel.get("sellerId")
    if owner_id != uid and g.user.get("role") != "Admin":
        return jsonify({"error": "Only the parcel owner or Admin can update this record."}), 403

    payload = request.get_json(silent=True) or {}
    updates = {}
    for field in ("title", "address", "district", "city", "pinCode", "description", "contactName", "contactPhone", "landType", "areaUnit"):
        if field in payload and str(payload[field]).strip():
            updates[field] = str(payload[field]).strip()
    if "area" in payload:
        area = _parse_float(payload.get("area"))
        if area and area > 0:
            updates["area"] = area
    if "price" in payload:
        price = _parse_float(payload.get("price"))
        if price and price > 0:
            updates["price"] = price
    updates["updatedAt"] = utc_now_iso()

    ref.update(updates)
    parcel.update(updates)
    return jsonify({"land": parcel})


@land_bp.post("/<key>/documents")
@require_auth
def upload_parcel_document(key: str):
    """Attach an ownership/survey document metadata record to a parcel."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    ref, parcel = _find_parcel_by_key(db, key)
    if not parcel:
        return jsonify({"error": "Land record not found."}), 404

    owner_id = parcel.get("ownerId") or parcel.get("sellerId")
    if owner_id != uid and g.user.get("role") != "Admin":
        return jsonify({"error": "Only the parcel owner or Admin can attach documents."}), 403

    payload = request.get_json(silent=True) or {}
    doc_name = str(payload.get("docName") or payload.get("name") or "Land Deed Document").strip()
    doc_type = str(payload.get("docType") or payload.get("type") or "7/12 Extract").strip()
    file_url = str(payload.get("fileUrl") or payload.get("url") or "").strip()

    now = utc_now_iso()
    ulpin = parcel.get("ulpin") or parcel["id"]
    doc_entry = {
        "ulpin": ulpin,
        "docName": doc_name,
        "docType": doc_type,
        "fileUrl": file_url,
        "uploadedBy": uid,
        "uploadedAt": now,
    }
    doc_id = f"{ulpin}_doc_{uuid.uuid4().hex[:8]}"
    db.collection("land_documents").document(doc_id).set(doc_entry)
    doc_entry["id"] = doc_id

    existing_docs = list(parcel.get("documents") or [])
    existing_docs.append({"name": doc_name, "type": doc_type, "url": file_url})
    ref.update({"documents": existing_docs, "updatedAt": now})

    log_activity(db, uid, "Uploaded Parcel Document", f"Added '{doc_name}' to {ulpin}.", category="land", ref_id=ulpin)
    return jsonify({"document": doc_entry}), 201


@land_bp.delete("/<land_id>")
@require_auth
def delete_land(land_id: str):
    """Allow the owner who created a land record (or Admin) to remove it."""
    db = get_db()
    uid = g.user["uid"]
    ref, parcel = _find_parcel_by_key(db, land_id)
    if not parcel:
        return jsonify({"error": "Land record not found."}), 404
    owner_id = parcel.get("ownerId") or parcel.get("sellerId")
    if owner_id != uid and g.user.get("role") != "Admin":
        return jsonify({"error": "Only the owner who created this record can delete it."}), 403

    ref.delete()
    return jsonify({"deleted": True, "id": parcel["id"]})


@land_bp.post("/<land_id>/inquiry")
@require_auth
def contact_seller(land_id: str):
    """Send a simplified direct buy/contact request to owner (zero brokers)."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}
    message = str(payload.get("message") or "").strip() or "Interested in buying this ULPIN property. Please connect."
    buyer_phone = str(payload.get("buyerPhone") or "").strip()

    _, land = _find_parcel_by_key(db, land_id)
    if not land:
        return jsonify({"error": "Land record not found."}), 404

    seller_id = land.get("ownerId") or land.get("sellerId") or ""
    inquiry = {
        "landId": land["id"],
        "ulpin": land.get("ulpin", land["id"]),
        "landTitle": land.get("title", ""),
        "surveyNumber": land.get("surveyNumber", ""),
        "sellerId": seller_id,
        "buyerId": uid,
        "buyerName": str(payload.get("buyerName") or g.user.get("name") or "Buyer"),
        "buyerEmail": g.user.get("email", ""),
        "buyerPhone": buyer_phone,
        "message": message,
        "createdAt": utc_now_iso(),
    }
    _, inq_ref = db.collection("inquiries").add(inquiry)
    inquiry["id"] = inq_ref.id

    if seller_id and seller_id != uid:
        create_notification(
            db,
            seller_id,
            "New Direct Buyer Inquiry",
            f"{inquiry['buyerName']} inquired about '{land.get('title', 'Property')}': {message[:80]}",
            category="land",
            ref_id=land["id"],
        )

    log_activity(
        db,
        uid,
        "Contacted Seller Directly",
        f"Sent inquiry for '{land.get('title', 'Land Record')}'.",
        category="land",
        ref_id=land["id"],
    )
    return jsonify({"inquiry": inquiry}), 201


@land_bp.get("/inquiries")
@require_auth
def list_inquiries():
    """Return inquiries received as seller or sent as buyer."""
    db = get_db()
    uid = g.user["uid"]
    received, sent = [], []

    for snap in db.collection("inquiries").where("sellerId", "==", uid).stream():
        item = snap.to_dict() or {}
        item["id"] = snap.id
        received.append(item)

    for snap in db.collection("inquiries").where("buyerId", "==", uid).stream():
        item = snap.to_dict() or {}
        item["id"] = snap.id
        sent.append(item)

    received.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    sent.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"received": received, "sent": sent})


@land_bp.get("/<land_id>/pdf")
@require_auth
def download_land_pdf(land_id: str):
    """Stream a Digital Land Record PDF."""
    db = get_db()
    ensure_seed_data(db)
    _, land = _find_parcel_by_key(db, land_id)
    if not land:
        return jsonify({"error": "Land record not found."}), 404

    canon_ulpin = land.get("ulpin") or land["id"]
    land["ownerHistory"] = _get_ownership_history(db, canon_ulpin, land.get("ownerHistory"))
    base_url = (Config.APP_BASE_URL or request.host_url).strip().rstrip("/")
    pdf_buffer = generate_land_record_pdf(land, verify_base_url=base_url)
    filename = f"3Dulpin_Land_Record_{canon_ulpin}.pdf".replace(" ", "_")

    return send_file(
        pdf_buffer,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=filename,
    )


@land_bp.get("/<land_id>/qr")
def get_land_qr(land_id: str):
    """Return a clean QR verification PNG for the given ULPIN land record."""
    from io import BytesIO
    import qrcode
    from config import Config

    db = get_db()
    ensure_seed_data(db)
    _, land = _find_parcel_by_key(db, land_id)
    canon_ulpin = (land or {}).get("ulpin") or str(land_id).strip().upper()
    base = (Config.APP_BASE_URL or request.host_url).strip().rstrip("/")
    payload = f"{base}/land/{canon_ulpin}"

    qr = qrcode.QRCode(version=1, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=5, border=1)
    qr.add_data(payload)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0F172A", back_color="white")
    buf = BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return send_file(buf, mimetype="image/png")


# ---------------------------------------------------------------------------
# Marketplace Listings, Offers, Mock Purchase Transactions & Admin Verification
# ---------------------------------------------------------------------------

@market_bp.get("/listings")
@require_auth
def get_listings():
    """Browse active Land & House properties for sale (separate from ULPIN registry; NO ULPIN exposed)."""
    db = get_db()
    ensure_seed_data(db)

    q = str(request.args.get("q") or "").strip().lower()
    district = str(request.args.get("district") or "").strip().lower()
    prop_type = str(request.args.get("propertyType") or request.args.get("landType") or "").strip().lower()
    min_price = _parse_float(request.args.get("minPrice"))
    max_price = _parse_float(request.args.get("maxPrice"))
    min_area = _parse_float(request.args.get("minArea"))
    mine_only = request.args.get("mineOnly") == "true"
    uid = g.user["uid"]

    listings = []
    for snap in db.collection("sale_listings").stream():
        item = snap.to_dict() or {}
        item["id"] = snap.id
        if item.get("status", "Active") in ("Closed", "Rejected") or str(item.get("approvalStatus", "")).lower() == "rejected":
            continue
        if mine_only and item.get("sellerId") != uid:
            continue

        price = float(item.get("askingPrice") or item.get("price") or 0)
        area = float(item.get("area") or 0)

        if district and district != "all":
            if district not in f"{item.get('district', '')} {item.get('city', '')}".lower():
                continue
        if prop_type and prop_type != "all":
            if (
                str(item.get("propertyType", "")).lower() != prop_type
                and str(item.get("landType", "")).lower() != prop_type
            ):
                continue
        if min_price is not None and price < min_price:
            continue
        if max_price is not None and price > max_price:
            continue
        if min_area is not None and area < min_area:
            continue
        if q:
            hay = f"{item.get('title', '')} {item.get('address', '')} {item.get('district', '')} {item.get('city', '')} {item.get('sellerName', '')}".lower()
            if q not in hay:
                continue

        # Ensure ULPIN is strictly omitted from selling marketplace items
        item.pop("ulpin", None)
        listings.append(item)

    listings.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"listings": listings})


@market_bp.post("/listings")
@require_auth
def create_listing():
    """Publish a Land or House directly for sale (separate from ULPIN — no ULPIN needed)."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    title = str(payload.get("title") or "").strip()
    property_type = str(payload.get("propertyType") or "Land").strip()
    if property_type not in ("Land", "House"):
        property_type = "House" if "house" in property_type.lower() else "Land"
    land_type = str(payload.get("landType") or ("House" if property_type == "House" else "Residential")).strip()
    asking_price = _parse_float(payload.get("askingPrice") or payload.get("price"))
    area = _parse_float(payload.get("area"))
    area_unit = str(payload.get("areaUnit") or "sq ft").strip()
    floors = int(_parse_float(payload.get("floors"), 1 if property_type == "Land" else 2) or 1)
    city = str(payload.get("city") or "Bengaluru").strip()
    district = str(payload.get("district") or city).strip()
    address = str(payload.get("address") or city).strip()
    pin_code = str(payload.get("pinCode") or "560001").strip()
    lat = _parse_float(payload.get("lat"), 12.9716)
    lng = _parse_float(payload.get("lng"), 77.5946)
    seller_name = str(payload.get("sellerName") or payload.get("contactName") or g.user.get("name") or "Land Owner").strip()
    seller_phone = str(payload.get("sellerPhone") or payload.get("contactPhone") or "").strip()
    description = str(payload.get("description") or "").strip()
    photos = payload.get("photos") if isinstance(payload.get("photos"), list) else []

    if not title or len(title) < 3:
        return jsonify({"error": "Property title is required (min 3 characters)."}), 400
    if asking_price is None or asking_price <= 0:
        return jsonify({"error": "Valid positive selling price is required."}), 400
    if area is None or area <= 0:
        return jsonify({"error": "Valid positive area is required."}), 400
    if not seller_phone:
        return jsonify({"error": "Owner contact phone number is required."}), 400

    now = utc_now_iso()
    listing = {
        "title": title,
        "propertyType": property_type,
        "landType": land_type,
        "askingPrice": asking_price,
        "area": area,
        "areaUnit": area_unit,
        "floors": max(1, floors),
        "district": district,
        "city": city,
        "address": address,
        "pinCode": pin_code,
        "lat": lat,
        "lng": lng,
        "sellerId": uid,
        "sellerName": seller_name,
        "sellerPhone": seller_phone,
        "description": description or f"Direct {property_type} for sale in {city}.",
        "photos": photos,
        "status": "Active",
        "createdAt": now,
    }
    _, doc_ref = db.collection("sale_listings").add(listing)
    listing["id"] = doc_ref.id

    log_activity(db, uid, "Listed Property for Sale", f"Published {property_type} '{title}' at Rs {int(asking_price):,}.", category="market", ref_id=doc_ref.id)
    return jsonify({"listing": listing}), 201


@market_bp.delete("/listings/<listing_id>")
@require_auth
def delete_sale_listing(listing_id: str):
    """Allow the owner to remove a property sale listing."""
    db = get_db()
    uid = g.user["uid"]
    doc_ref = db.collection("sale_listings").document(listing_id)
    snap = doc_ref.get()
    if not snap.exists:
        return jsonify({"error": "Sale listing not found."}), 404
    if (snap.to_dict() or {}).get("sellerId") != uid and g.user.get("role") != "Admin":
        return jsonify({"error": "Only the owner or Admin can delete this sale listing."}), 403
    doc_ref.delete()
    return jsonify({"deleted": True, "id": listing_id})


@market_bp.post("/listings/<listing_id>/inquire")
@require_auth
def inquire_sale_listing(listing_id: str):
    """Send a direct inquiry to the property owner for a sale listing (zero brokers)."""
    db = get_db()
    uid = g.user["uid"]
    snap = db.collection("sale_listings").document(listing_id).get()
    if not snap.exists:
        return jsonify({"error": "Property listing not found."}), 404
    item = snap.to_dict() or {}
    payload = request.get_json(silent=True) or {}
    message = str(payload.get("message") or "").strip() or "Interested in this property for sale. Please connect."
    buyer_phone = str(payload.get("buyerPhone") or "").strip()

    seller_id = item.get("sellerId") or ""
    inquiry = {
        "listingId": listing_id,
        "landTitle": item.get("title", ""),
        "surveyNumber": "Direct Sale",
        "sellerId": seller_id,
        "buyerId": uid,
        "buyerName": g.user.get("name", "Interested User"),
        "buyerEmail": g.user.get("email", ""),
        "buyerPhone": buyer_phone,
        "message": message,
        "createdAt": utc_now_iso(),
    }
    _, inq_ref = db.collection("inquiries").add(inquiry)
    inquiry["id"] = inq_ref.id

    if seller_id and seller_id != uid:
        create_notification(
            db,
            seller_id,
            "New Property Sale Inquiry",
            f"{inquiry['buyerName']} inquired about '{item.get('title', 'Property')}': {message[:80]}",
            category="market",
            ref_id=listing_id,
        )
    log_activity(db, uid, "Contacted Property Owner", f"Sent inquiry for '{item.get('title', 'Property')}'.", category="market", ref_id=listing_id)
    return jsonify({"inquiry": inquiry}), 201


@market_bp.post("/listings/<listing_id>/buy")
@require_auth
def buy_sale_listing(listing_id: str):
    """Purchase or reserve a Land/House listing directly in the marketplace."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    doc_ref = db.collection("sale_listings").document(listing_id)
    snap = doc_ref.get()
    if not snap.exists:
        return jsonify({"error": "Property listing not found."}), 404

    item = snap.to_dict() or {}
    if item.get("status") == "Sold":
        return jsonify({"error": "This property has already been purchased/reserved."}), 400

    payload = request.get_json(silent=True) or {}
    buyer_name = str(payload.get("buyerName") or g.user.get("name") or "Property Buyer").strip()
    buyer_phone = str(payload.get("buyerPhone") or g.user.get("phone") or "").strip() or "+91 9800000000"
    purchase_type = str(payload.get("purchaseType") or "Full Purchase (Escrow Demo)").strip()
    payment_method = str(payload.get("paymentMethod") or "Escrow / UPI Test Mode").strip()

    full_price = float(item.get("askingPrice") or item.get("price") or 0)
    amount_paid = round(full_price * 0.10, 2) if "token" in purchase_type.lower() else full_price
    now = utc_now_iso()
    receipt_no = f"SALE-{uuid.uuid4().hex[:8].upper()}"
    new_status = "Reserved" if "token" in purchase_type.lower() else "Sold"
    rzp_order_id = str(payload.get("razorpayOrderId") or "").strip()
    rzp_payment_id = str(payload.get("razorpayPaymentId") or "").strip()

    purchase = {
        "listingId": listing_id,
        "propertyTitle": item.get("title", "Property"),
        "propertyType": item.get("propertyType", "Land"),
        "city": item.get("city", "Karnataka"),
        "address": item.get("address", ""),
        "area": item.get("area", 0),
        "areaUnit": item.get("areaUnit", "sq ft"),
        "askingPrice": full_price,
        "amountPaid": amount_paid,
        "purchaseType": purchase_type,
        "paymentMethod": payment_method,
        "razorpayOrderId": rzp_order_id,
        "razorpayPaymentId": rzp_payment_id,
        "receiptNumber": receipt_no,
        "buyerId": uid,
        "buyerName": buyer_name,
        "buyerEmail": g.user.get("email", ""),
        "buyerPhone": buyer_phone,
        "sellerId": item.get("sellerId", ""),
        "sellerName": item.get("sellerName", "Owner"),
        "sellerPhone": item.get("sellerPhone", ""),
        "status": new_status,
        "createdAt": now,
    }
    _, pur_ref = db.collection("sale_purchases").add(purchase)
    purchase["id"] = pur_ref.id

    doc_ref.update({"status": new_status, "buyerId": uid, "buyerName": buyer_name, "soldAt": now})
    item["id"] = listing_id
    item["status"] = new_status
    item.pop("ulpin", None)

    seller_id = item.get("sellerId") or ""
    if seller_id and seller_id != uid:
        create_notification(
            db,
            seller_id,
            f"Property {new_status}: {item.get('title', '')}",
            f"{buyer_name} completed {purchase_type} (Rs {int(amount_paid):,}) for '{item.get('title', '')}'.",
            category="market",
            ref_id=pur_ref.id,
        )

    log_activity(
        db,
        uid,
        f"Property {new_status}",
        f"{purchase_type} for '{item.get('title', '')}' in {item.get('city', '')} ({receipt_no}).",
        category="market",
        ref_id=pur_ref.id,
    )
    return jsonify({"purchase": purchase, "listing": item}), 201


@market_bp.get("/listings/purchases")
@require_auth
def list_sale_purchases():
    """Return marketplace property purchases made or sold by the logged-in user."""
    db = get_db()
    uid = g.user["uid"]
    purchases = []
    for snap in db.collection("sale_purchases").stream():
        p = snap.to_dict() or {}
        p["id"] = snap.id
        if p.get("buyerId") == uid or p.get("sellerId") == uid:
            purchases.append(p)
    purchases.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"purchases": purchases})


@market_bp.get("/offers")
@require_auth
def list_offers():
    """Return offers sent by user or received by seller (or all for Admin)."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    is_admin = g.user.get("role") == "Admin"

    offers = []
    for snap in db.collection("offers").stream():
        o = snap.to_dict() or {}
        o["id"] = snap.id
        if is_admin or o.get("buyerId") == uid or o.get("sellerId") == uid:
            offers.append(o)

    offers.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"offers": offers})


@market_bp.post("/offers")
@require_auth
def make_offer():
    """Submit a price offer on a Verified/Active land listing."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    ulpin = str(payload.get("ulpin") or "").strip().upper()
    offer_amount = _parse_float(payload.get("offerAmount") or payload.get("amount"))
    message = str(payload.get("message") or "").strip()

    if not ulpin:
        return jsonify({"error": "ULPIN is required to submit an offer."}), 400
    if offer_amount is None or offer_amount <= 0:
        return jsonify({"error": "Please enter a valid positive offer amount."}), 400

    _, parcel = _find_parcel_by_key(db, ulpin)
    if not parcel:
        return jsonify({"error": "Land parcel not found."}), 404
    if parcel.get("status") != "Verified":
        return jsonify({"error": "Offers can only be made on Verified parcels."}), 400

    seller_id = parcel.get("ownerId") or parcel.get("sellerId")
    if seller_id == uid:
        return jsonify({"error": "You cannot make an offer on your own parcel."}), 400

    now = utc_now_iso()
    offer = {
        "listingId": str(payload.get("listingId") or f"list_{ulpin}"),
        "ulpin": ulpin,
        "parcelTitle": parcel.get("title", ""),
        "buyerId": uid,
        "buyerName": g.user.get("name", "Buyer"),
        "sellerId": seller_id,
        "sellerName": parcel.get("contactName", "Seller"),
        "askingPrice": float(parcel.get("price") or 0),
        "offerAmount": offer_amount,
        "message": message or f"Offer for ULPIN {ulpin}",
        "status": "Pending",
        "createdAt": now,
    }
    _, offer_ref = db.collection("offers").add(offer)
    offer["id"] = offer_ref.id

    if seller_id:
        create_notification(
            db,
            seller_id,
            "New Land Purchase Offer",
            f"{offer['buyerName']} offered INR {int(offer_amount):,} for {ulpin}.",
            category="offer",
            ref_id=offer_ref.id,
        )
    log_activity(db, uid, "Submitted Offer", f"Offered INR {int(offer_amount):,} for {ulpin}.", category="offer", ref_id=offer_ref.id)
    return jsonify({"offer": offer}), 201


def _set_offer_status(db, offer_id: str, new_status: str):
    uid = g.user["uid"]
    doc_ref = db.collection("offers").document(offer_id)
    snap = doc_ref.get()
    if not snap.exists:
        return jsonify({"error": "Offer not found."}), 404
    offer = snap.to_dict() or {}
    if offer.get("sellerId") != uid and g.user.get("role") != "Admin":
        return jsonify({"error": "Only the seller or Admin can respond to this offer."}), 403
    if offer.get("status") != "Pending":
        return jsonify({"error": f"Offer is already {offer.get('status')}."}), 400

    now = utc_now_iso()
    doc_ref.update({"status": new_status, "respondedAt": now})
    offer["status"] = new_status
    offer["id"] = offer_id

    if offer.get("buyerId"):
        create_notification(
            db,
            offer["buyerId"],
            f"Offer {new_status}",
            f"Your offer of INR {int(offer.get('offerAmount', 0)):,} for {offer.get('ulpin')} was {new_status.lower()}.",
            category="offer",
            ref_id=offer_id,
        )
    log_activity(db, uid, f"{new_status} Offer", f"{new_status} offer on {offer.get('ulpin')}.", category="offer", ref_id=offer_id)
    return jsonify({"offer": offer})


@market_bp.post("/offers/<offer_id>/accept")
@require_auth
def accept_offer(offer_id: str):
    """Accept a buyer offer so the buyer can complete payment."""
    db = get_db()
    ensure_seed_data(db)
    return _set_offer_status(db, offer_id, "Accepted")


@market_bp.post("/offers/<offer_id>/reject")
@require_auth
def reject_offer(offer_id: str):
    """Reject a buyer offer."""
    db = get_db()
    ensure_seed_data(db)
    return _set_offer_status(db, offer_id, "Rejected")


@market_bp.post("/transactions/mock-pay")
@require_auth
def mock_pay_land():
    """Complete a mock purchase for a Buy Now listing or Accepted offer and transfer ULPIN ownership."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    ulpin = str(payload.get("ulpin") or "").strip().upper()
    offer_id = str(payload.get("offerId") or "").strip()

    offer_doc = None
    if offer_id:
        o_snap = db.collection("offers").document(offer_id).get()
        if not o_snap.exists:
            return jsonify({"error": "Offer not found."}), 404
        offer_doc = o_snap.to_dict() or {}
        if offer_doc.get("buyerId") != uid and g.user.get("role") != "Admin":
            return jsonify({"error": "Only the offer buyer can pay for this offer."}), 403
        if offer_doc.get("status") != "Accepted":
            return jsonify({"error": "Offer must be Accepted by the seller before payment."}), 400
        ulpin = offer_doc.get("ulpin") or ulpin

    if not ulpin:
        return jsonify({"error": "ULPIN is required to complete purchase."}), 400

    p_ref, parcel = _find_parcel_by_key(db, ulpin)
    if not parcel:
        return jsonify({"error": "Land parcel not found."}), 404
    if parcel.get("status") == "Sold":
        return jsonify({"error": "This parcel has already been sold."}), 400
    if parcel.get("status") != "Verified":
        return jsonify({"error": "Only Admin-Verified parcels can be purchased."}), 400

    seller_id = parcel.get("ownerId") or parcel.get("sellerId")
    if seller_id == uid:
        return jsonify({"error": "You already own this parcel."}), 400

    amount = float(offer_doc.get("offerAmount")) if offer_doc else float(payload.get("amount") or parcel.get("price") or 0)
    if amount <= 0:
        return jsonify({"error": "Invalid purchase amount."}), 400

    buyer_name = str(payload.get("buyerName") or g.user.get("name") or "Buyer").strip()
    buyer_phone = str(payload.get("buyerPhone") or "").strip() or "+91 90000 00000"
    now = utc_now_iso()
    receipt_no = f"RCPT-{uuid.uuid4().hex[:8].upper()}"

    tx = {
        "ulpin": ulpin,
        "parcelTitle": parcel.get("title", ""),
        "offerId": offer_id or None,
        "buyerId": uid,
        "buyerName": buyer_name,
        "buyerEmail": g.user.get("email", ""),
        "sellerId": seller_id,
        "sellerName": parcel.get("contactName", "Seller"),
        "amount": amount,
        "paymentMethod": str(payload.get("paymentMethod") or "Mock UPI / Escrow"),
        "paymentStatus": "Completed",
        "receiptNumber": receipt_no,
        "createdAt": now,
    }
    _, tx_ref = db.collection("transactions").add(tx)
    tx["id"] = tx_ref.id

    # Transfer ownership & mark Sold
    history_entry = {
        "ulpin": ulpin,
        "fromOwner": parcel.get("contactName", "Previous Owner"),
        "toOwner": buyer_name,
        "ownerName": buyer_name,
        "transferType": "Verified Sale & Ownership Transfer",
        "transferDate": now[:10],
        "transactionId": tx_ref.id,
        "status": "Transferred",
    }
    hist_id = f"{ulpin}_hist_{uuid.uuid4().hex[:8]}"
    db.collection("ownership_history").document(hist_id).set(history_entry)

    updated_history = list(parcel.get("ownerHistory") or [])
    updated_history.append(history_entry)

    p_ref.update(
        {
            "ownerId": uid,
            "sellerId": uid,
            "contactName": buyer_name,
            "contactPhone": buyer_phone,
            "sellerEmail": g.user.get("email", ""),
            "status": "Sold",
            "ownerHistory": updated_history,
            "updatedAt": now,
        }
    )

    # Close active listings and finalize offers for this ULPIN
    for snap in db.collection("land_listings").where("ulpin", "==", ulpin).stream():
        snap.reference.update({"status": "Closed", "soldTo": uid, "soldAt": now})
    if offer_id:
        db.collection("offers").document(offer_id).update({"status": "Completed", "transactionId": tx_ref.id})

    if seller_id:
        create_notification(
            db,
            seller_id,
            "Land Sold & Ownership Transferred",
            f"{buyer_name} completed payment of INR {int(amount):,} for {ulpin}.",
            category="payment",
            ref_id=tx_ref.id,
        )
    log_activity(db, uid, "Purchased Land Parcel", f"Acquired ULPIN {ulpin} for INR {int(amount):,} ({receipt_no}).", category="payment", ref_id=tx_ref.id)

    return jsonify({"transaction": tx, "ownershipTransfer": history_entry}), 201


@market_bp.get("/transactions")
@require_auth
def list_transactions():
    """List completed land transactions for current user (or all for Admin)."""
    db = get_db()
    ensure_seed_data(db)
    uid = g.user["uid"]
    is_admin = g.user.get("role") == "Admin"

    items = []
    for snap in db.collection("transactions").stream():
        t = snap.to_dict() or {}
        t["id"] = snap.id
        if is_admin or t.get("buyerId") == uid or t.get("sellerId") == uid:
            items.append(t)

    items.sort(key=lambda x: x.get("createdAt", ""), reverse=True)
    return jsonify({"transactions": items})


@market_bp.get("/transactions/<tx_id>/receipt")
@require_auth
def download_transaction_receipt(tx_id: str):
    """Stream a PDF transaction receipt for a completed land purchase."""
    db = get_db()
    ensure_seed_data(db)
    snap = db.collection("transactions").document(tx_id).get()
    if not snap.exists:
        return jsonify({"error": "Transaction not found."}), 404
    tx = snap.to_dict() or {}
    tx["id"] = snap.id

    uid = g.user["uid"]
    if g.user.get("role") != "Admin" and uid not in (tx.get("buyerId"), tx.get("sellerId")):
        return jsonify({"error": "Access denied for this receipt."}), 403

    pdf_buffer = generate_transaction_receipt_pdf(tx)
    filename = f"3Dulpin_Receipt_{tx.get('receiptNumber', tx_id)}.pdf".replace(" ", "_")
    return send_file(
        pdf_buffer,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=filename,
    )
