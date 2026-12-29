"""Booking & Razorpay Test Mode payment routes with PDF receipt generation."""

from flask import Blueprint, g, jsonify, request, send_file

from config import Config
from services.supabase_service import (
    create_notification,
    get_db,
    log_activity,
    require_auth,
    utc_now_iso,
)
from services.payment_service import create_order, verify_signature
from services.pdf_service import generate_booking_receipt_pdf

booking_bp = Blueprint("booking_api", __name__, url_prefix="/api")


@booking_bp.get("/bookings")
@require_auth
def list_bookings():
    """Fetch bookings and payments where current user is the student or the owner."""
    db = get_db()
    uid = g.user["uid"]

    bookings_map = {}
    for snap in db.collection("bookings").where("studentId", "==", uid).stream():
        data = snap.to_dict()
        data["id"] = snap.id
        data["viewerRole"] = "student"
        bookings_map[snap.id] = data

    for snap in db.collection("bookings").where("ownerId", "==", uid).stream():
        data = snap.to_dict()
        data["id"] = snap.id
        data["viewerRole"] = "owner" if snap.id not in bookings_map else "self"
        bookings_map[snap.id] = data

    bookings = sorted(
        bookings_map.values(),
        key=lambda x: x.get("createdAt", ""),
        reverse=True,
    )

    payments_map = {}
    for snap in db.collection("payments").where("studentId", "==", uid).stream():
        p = snap.to_dict()
        p["id"] = snap.id
        payments_map[snap.id] = p
    for snap in db.collection("payments").where("ownerId", "==", uid).stream():
        p = snap.to_dict()
        p["id"] = snap.id
        payments_map[snap.id] = p

    payments = sorted(
        payments_map.values(),
        key=lambda x: x.get("createdAt", ""),
        reverse=True,
    )
    return jsonify({"bookings": bookings, "payments": payments})


@booking_bp.post("/payments/create-order")
@require_auth
def create_booking_order():
    """Create a Razorpay Test Mode order for a Room/PG/Hostel booking."""
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    accommodation_id = str(payload.get("accommodationId") or "").strip()
    move_in_date = str(payload.get("moveInDate") or "").strip()
    months = int(payload.get("months") or 1)

    if not accommodation_id:
        return jsonify({"error": "Accommodation ID is required."}), 400
    if not move_in_date:
        return jsonify({"error": "Move-in date is required."}), 400
    if months < 1 or months > 12:
        return jsonify({"error": "Booking duration must be between 1 and 12 months."}), 400

    snap = db.collection("accommodations").document(accommodation_id).get()
    if not snap.exists:
        return jsonify({"error": "Selected Room/PG/Hostel no longer exists."}), 404

    listing = snap.to_dict()
    monthly_rent = float(listing.get("rent") or 0)
    total_amount = round(monthly_rent * months, 2)

    try:
        order = create_order(
            amount_inr=total_amount,
            receipt_ref=f"3d_{accommodation_id[:10]}_{uid[:8]}",
            notes={
                "accommodationId": accommodation_id,
                "studentId": uid,
                "ownerId": str(listing.get("ownerId", "")),
                "months": str(months),
            },
        )
    except Exception as exc:
        return jsonify({"error": str(exc)}), 400

    return jsonify(
        {
            "order": order,
            "demoMode": bool(order.get("demoMode")),
            "razorpayKeyId": Config.RAZORPAY_KEY_ID or "rzp_test_demo_3dulpin",
            "summary": {
                "accommodationId": accommodation_id,
                "accommodationTitle": listing.get("title", ""),
                "accommodationType": listing.get("type", "Room"),
                "monthlyRent": monthly_rent,
                "months": months,
                "amount": total_amount,
                "moveInDate": move_in_date,
                "offlineDeposit": 0,
            },
        }
    )


@booking_bp.post("/payments/verify")
@require_auth
def verify_booking_payment():
    """Verify Razorpay payment signature and confirm booking in Supabase/store."""
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    order_id = str(payload.get("razorpay_order_id") or "").strip()
    payment_id = str(payload.get("razorpay_payment_id") or "").strip()
    signature = str(payload.get("razorpay_signature") or "").strip()
    accommodation_id = str(payload.get("accommodationId") or "").strip()
    move_in_date = str(payload.get("moveInDate") or "").strip()
    months = int(payload.get("months") or 1)
    student_name = str(payload.get("studentName") or g.user.get("name") or "Student").strip()
    student_phone = str(payload.get("studentPhone") or "").strip()

    if not order_id or not payment_id or not signature:
        return jsonify({"error": "Incomplete Razorpay payment verification payload."}), 400

    if not verify_signature(order_id, payment_id, signature):
        return jsonify({"error": "Razorpay payment signature verification failed."}), 400

    acc_snap = db.collection("accommodations").document(accommodation_id).get()
    if not acc_snap.exists:
        return jsonify({"error": "Accommodation not found."}), 404

    listing = acc_snap.to_dict()
    monthly_rent = float(listing.get("rent") or 0)
    amount = round(monthly_rent * months, 2)
    now = utc_now_iso()

    booking_doc = {
        "accommodationId": accommodation_id,
        "accommodationTitle": listing.get("title", ""),
        "accommodationType": listing.get("type", "PG"),
        "accommodationAddress": f"{listing.get('address', '')}, {listing.get('city', '')} - {listing.get('pinCode', '')}",
        "studentId": uid,
        "studentName": student_name,
        "studentEmail": g.user.get("email", ""),
        "studentPhone": student_phone,
        "ownerId": listing.get("ownerId", ""),
        "ownerName": listing.get("ownerName", ""),
        "ownerPhone": listing.get("ownerPhone", ""),
        "ownerEmail": listing.get("ownerEmail", ""),
        "moveInDate": move_in_date,
        "months": months,
        "monthlyRent": monthly_rent,
        "amount": amount,
        "offlineDeposit": 0,
        "razorpayOrderId": order_id,
        "razorpayPaymentId": payment_id,
        "status": "confirmed",
        "createdAt": now,
    }

    _, booking_ref = db.collection("bookings").add(booking_doc)
    booking_doc["id"] = booking_ref.id

    payment_doc = {
        "bookingId": booking_ref.id,
        "accommodationId": accommodation_id,
        "accommodationTitle": listing.get("title", ""),
        "studentId": uid,
        "studentName": student_name,
        "ownerId": listing.get("ownerId", ""),
        "amount": amount,
        "currency": "INR",
        "gateway": "Razorpay Test Mode",
        "razorpayOrderId": order_id,
        "razorpayPaymentId": payment_id,
        "status": "captured",
        "createdAt": now,
    }
    db.collection("payments").add(payment_doc)

    # Notify owner of confirmed online booking (no offline deposit needed)
    if listing.get("ownerId"):
        create_notification(
            db,
            listing["ownerId"],
            "New Confirmed Room Booking",
            f"{student_name} booked '{listing.get('title')}' for {months} mo (Rs {int(amount):,} paid online).",
            category="booking",
            ref_id=booking_ref.id,
        )

    create_notification(
        db,
        uid,
        "Booking Confirmed",
        f"Your booking for '{listing.get('title')}' is confirmed. Receipt is ready to download.",
        category="booking",
        ref_id=booking_ref.id,
    )

    log_activity(
        db,
        uid,
        "Confirmed Housing Booking",
        f"Booked '{listing.get('title')}' (Rs {int(amount):,} via Razorpay).",
        category="booking",
        ref_id=booking_ref.id,
    )

    return jsonify({"booking": booking_doc}), 201


@booking_bp.post("/bookings/mock-book")
@require_auth
def mock_book_housing():
    """Confirm an instant online student housing booking (decrements bedsAvailable)."""
    import uuid
    db = get_db()
    uid = g.user["uid"]
    payload = request.get_json(silent=True) or {}

    accommodation_id = str(payload.get("accommodationId") or "").strip()
    move_in_date = str(payload.get("moveInDate") or "").strip() or "2026-06-01"
    months = int(payload.get("months") or 1)
    student_name = str(payload.get("studentName") or g.user.get("name") or "Student").strip()
    student_phone = str(payload.get("studentPhone") or "").strip() or "+91 90000 00000"

    if not accommodation_id:
        return jsonify({"error": "Accommodation ID is required."}), 400
    if months < 1 or months > 12:
        return jsonify({"error": "Booking duration must be between 1 and 12 months."}), 400

    acc_ref = db.collection("accommodations").document(accommodation_id)
    acc_snap = acc_ref.get()
    if not acc_snap.exists:
        return jsonify({"error": "Accommodation not found."}), 404

    listing = acc_snap.to_dict() or {}
    beds = int(listing.get("bedsAvailable") or 0)
    if beds <= 0:
        return jsonify({"error": "No beds currently available in this PG/Hostel."}), 400

    monthly_rent = float(listing.get("rent") or 0)
    amount = round(monthly_rent * months, 2)
    now = utc_now_iso()
    order_id = f"MOCK-ORD-{uuid.uuid4().hex[:8].upper()}"
    payment_id = f"MOCK-PAY-{uuid.uuid4().hex[:8].upper()}"

    new_beds = max(0, beds - 1)
    acc_ref.update({
        "bedsAvailable": new_beds,
        "status": "Full" if new_beds == 0 else listing.get("status", "Available"),
        "updatedAt": now,
    })

    booking_doc = {
        "accommodationId": accommodation_id,
        "accommodationTitle": listing.get("title", ""),
        "accommodationType": listing.get("type", "PG"),
        "accommodationAddress": f"{listing.get('address', '')}, {listing.get('city', '')} - {listing.get('pinCode', '')}",
        "studentId": uid,
        "studentName": student_name,
        "studentEmail": g.user.get("email", ""),
        "studentPhone": student_phone,
        "ownerId": listing.get("ownerId", ""),
        "ownerName": listing.get("ownerName", ""),
        "ownerPhone": listing.get("ownerPhone", ""),
        "ownerEmail": listing.get("ownerEmail", ""),
        "moveInDate": move_in_date,
        "months": months,
        "monthlyRent": monthly_rent,
        "amount": amount,
        "offlineDeposit": 0,
        "razorpayOrderId": order_id,
        "razorpayPaymentId": payment_id,
        "status": "confirmed",
        "createdAt": now,
    }
    _, booking_ref = db.collection("bookings").add(booking_doc)
    booking_doc["id"] = booking_ref.id

    db.collection("payments").add({
        "bookingId": booking_ref.id,
        "accommodationId": accommodation_id,
        "accommodationTitle": listing.get("title", ""),
        "studentId": uid,
        "studentName": student_name,
        "ownerId": listing.get("ownerId", ""),
        "amount": amount,
        "currency": "INR",
        "gateway": "Instant Student Escrow (Demo)",
        "razorpayOrderId": order_id,
        "razorpayPaymentId": payment_id,
        "status": "captured",
        "createdAt": now,
    })

    if listing.get("ownerId"):
        create_notification(
            db,
            listing["ownerId"],
            "New Confirmed Room Booking",
            f"{student_name} booked '{listing.get('title')}' for {months} mo (Rs {int(amount):,}).",
            category="booking",
            ref_id=booking_ref.id,
        )
    log_activity(
        db,
        uid,
        "Confirmed Housing Booking",
        f"Booked '{listing.get('title')}' (Rs {int(amount):,}, {new_beds} beds left).",
        category="booking",
        ref_id=booking_ref.id,
    )
    return jsonify({"booking": booking_doc, "bedsRemaining": new_beds}), 201


@booking_bp.get("/bookings/<booking_id>/receipt")
@require_auth
def download_booking_receipt(booking_id: str):
    """Stream a PDF receipt for a confirmed booking."""
    db = get_db()
    uid = g.user["uid"]
    snap = db.collection("bookings").document(booking_id).get()
    if not snap.exists:
        return jsonify({"error": "Booking not found."}), 404

    booking = snap.to_dict()
    booking["id"] = snap.id
    if g.user.get("role") != "Admin" and booking.get("studentId") != uid and booking.get("ownerId") != uid:
        return jsonify({"error": "Access denied to this booking receipt."}), 403

    pdf_buffer = generate_booking_receipt_pdf(booking)
    return send_file(
        pdf_buffer,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"3Dulpin_Receipt_{booking_id}.pdf",
    )
