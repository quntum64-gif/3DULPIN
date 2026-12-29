"""Normalized Supabase PostgreSQL relational adapter for 3DULPIN.

Maps every Flask collection call directly onto the real normalized PostgreSQL
tables in supabase_schema.sql (no app_documents JSONB wrapper, no demo seeding).
"""

import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

_CACHE_TTL_SEC = 45.0


def _is_uuid(val: Any) -> bool:
    if not val:
        return False
    try:
        uuid.UUID(str(val).strip())
        return True
    except (ValueError, AttributeError, TypeError):
        return False


def _opt_uuid(val: Any) -> Optional[str]:
    text = str(val or "").strip()
    return text if _is_uuid(text) else None


def _opt_float(val: Any, default: Optional[float] = None) -> Optional[float]:
    if val is None or val == "":
        return default
    try:
        return float(val)
    except (TypeError, ValueError):
        return default


def _opt_int(val: Any, default: int = 0) -> int:
    if val is None or val == "":
        return default
    try:
        return int(float(val))
    except (TypeError, ValueError):
        return default


def _opt_date(val: Any) -> Optional[str]:
    text = str(val or "").strip()
    if len(text) >= 10 and text[4] == "-" and text[7] == "-":
        return text[:10]
    return None


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clean_doc_for_table(row: Dict[str, Any], keep_none: bool = False) -> Dict[str, Any]:
    if keep_none:
        return dict(row)
    return {k: v for k, v in row.items() if v is not None}


def _row_to_user(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "uid": row.get("id", ""),
        "id": row.get("id", ""),
        "email": row.get("email", ""),
        "name": row.get("full_name", "User"),
        "phone": row.get("phone", ""),
        "city": row.get("city", ""),
        "pinCode": row.get("pin_code", ""),
        "role": row.get("role_name", "Student"),
        "blocked": bool(row.get("is_blocked", False)),
        "isBlocked": bool(row.get("is_blocked", False)),
        "blockedReason": row.get("blocked_reason", ""),
        "photoUrl": row.get("avatar_url", ""),
        "savedIds": row.get("saved_ids") if isinstance(row.get("saved_ids"), list) else [],
        "savedTypes": row.get("saved_types") if isinstance(row.get("saved_types"), dict) else {},
        "isDemo": bool(row.get("is_demo", False)),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def _row_to_land(row: Dict[str, Any]) -> Dict[str, Any]:
    ulpin = str(row.get("ulpin") or "").strip().upper()
    return {
        "id": row.get("id", ""),
        "ulpin": ulpin,
        "ownerId": row.get("owner_id") or "",
        "sellerId": row.get("owner_id") or "",
        "linkedUids": row.get("linked_uids") if isinstance(row.get("linked_uids"), list) else [],
        "title": row.get("title", ""),
        "propertyType": row.get("property_type", "Land"),
        "landType": row.get("land_type", "Residential"),
        "surveyNumber": row.get("survey_number", ""),
        "hissa": row.get("hissa", ""),
        "khataNumber": row.get("khata_number", ""),
        "certificateNo": row.get("certificate_no", ""),
        "rtcYear": row.get("rtc_year", ""),
        "village": row.get("village", ""),
        "taluka": row.get("taluka", ""),
        "hobli": row.get("hobli", ""),
        "district": row.get("district", ""),
        "locality": row.get("locality", ""),
        "address": row.get("address", ""),
        "city": row.get("district", "") or row.get("village", ""),
        "pinCode": row.get("pin_code", ""),
        "lat": row.get("lat"),
        "lng": row.get("lng"),
        "sceneX": row.get("scene_x"),
        "sceneZ": row.get("scene_z"),
        "boundaries": row.get("boundaries") if isinstance(row.get("boundaries"), dict) else {},
        "area": float(row.get("area") or 0),
        "areaUnit": row.get("area_unit", "sq ft"),
        "floors": int(row.get("floors") or 1),
        "price": float(row.get("price") or 0),
        "contactName": row.get("contact_name", ""),
        "contactPhone": row.get("contact_phone", ""),
        "sellerEmail": row.get("seller_email", ""),
        "description": row.get("description", ""),
        "photos": row.get("photos") if isinstance(row.get("photos"), list) else [],
        "documents": [],
        "digitalSignatureHash": row.get("digital_signature_hash", ""),
        "status": row.get("status", "Pending"),
        "approvalStatus": row.get("approval_status", "Pending"),
        "verified": bool(row.get("verified", False)) or row.get("status") == "Verified",
        "verificationNotes": row.get("verification_notes", ""),
        "verifiedBy": row.get("verified_by") or "",
        "verifiedAt": row.get("verified_at") or "",
        "reported": bool(row.get("is_reported", False)),
        "reportCount": int(row.get("report_count") or 0),
        "lastReportReason": row.get("last_report_reason", ""),
        "isDemo": bool(row.get("is_demo", False)),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def _row_to_sale_listing(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row.get("id", ""),
        "sellerId": row.get("seller_id") or "",
        "sellerName": row.get("seller_name", ""),
        "sellerPhone": row.get("seller_phone", ""),
        "title": row.get("title", ""),
        "propertyType": row.get("property_type", "Land"),
        "landType": row.get("land_type", "Residential"),
        "askingPrice": float(row.get("asking_price") or 0),
        "price": float(row.get("asking_price") or 0),
        "area": float(row.get("area") or 0),
        "areaUnit": row.get("area_unit", "sq ft"),
        "floors": int(row.get("floors") or 1),
        "district": row.get("district", ""),
        "city": row.get("city", ""),
        "address": row.get("address", ""),
        "pinCode": row.get("pin_code", ""),
        "lat": row.get("lat"),
        "lng": row.get("lng"),
        "description": row.get("description", ""),
        "photos": row.get("photos") if isinstance(row.get("photos"), list) else [],
        "status": row.get("status", "Active"),
        "approvalStatus": row.get("approval_status", "Pending"),
        "buyerId": row.get("buyer_id") or "",
        "buyerName": row.get("buyer_name", ""),
        "soldAt": row.get("sold_at") or "",
        "reported": bool(row.get("is_reported", False)),
        "reportCount": int(row.get("report_count") or 0),
        "lastReportReason": row.get("last_report_reason", ""),
        "isDemo": bool(row.get("is_demo", False)),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def _row_to_accommodation(row: Dict[str, Any], is_room: bool) -> Dict[str, Any]:
    return {
        "id": row.get("id", ""),
        "pgId": row.get("pg_id") or "" if is_room else "",
        "ownerId": row.get("owner_id") or "",
        "ownerName": row.get("owner_name", ""),
        "ownerPhone": row.get("owner_phone", ""),
        "ownerEmail": row.get("owner_email", ""),
        "title": row.get("title", ""),
        "type": "Room" if is_room else row.get("listing_kind", "PG"),
        "buildingType": row.get("sharing_type", "Room") if is_room else row.get("building_type", "Private PG"),
        "sharingType": row.get("sharing_type", "Single") if is_room else "",
        "rent": float(row.get("monthly_rent") or 0),
        "floors": int(row.get("floors") or 1),
        "totalBeds": int(row.get("total_beds") or 1),
        "bedsAvailable": int(row.get("beds_available") or 0),
        "distanceKm": float(row.get("distance_km")) if row.get("distance_km") is not None else None,
        "locality": row.get("locality", ""),
        "address": row.get("address", ""),
        "city": row.get("city", ""),
        "pinCode": row.get("pin_code", ""),
        "lat": row.get("lat"),
        "lng": row.get("lng"),
        "facilities": row.get("facilities") if isinstance(row.get("facilities"), list) else [],
        "roomInteriorFeatures": row.get("room_interior_features") if isinstance(row.get("room_interior_features"), list) else [],
        "rating": float(row.get("rating") or 4.5),
        "description": row.get("description", ""),
        "photos": row.get("photos") if isinstance(row.get("photos"), list) else [],
        "noBroker": bool(row.get("no_broker", True)),
        "noOfflineDeposit": bool(row.get("no_offline_deposit", True)),
        "verified": bool(row.get("verified", False)),
        "status": row.get("status", "Active"),
        "approvalStatus": row.get("approval_status", "Pending"),
        "reported": bool(row.get("is_reported", False)),
        "reportCount": int(row.get("report_count") or 0),
        "lastReportReason": row.get("last_report_reason", ""),
        "isDemo": bool(row.get("is_demo", False)),
        "createdAt": row.get("created_at") or "",
        "updatedAt": row.get("updated_at") or "",
    }


def _row_to_booking(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row.get("id", ""),
        "accommodationId": row.get("pg_id") or row.get("room_id") or "",
        "pgId": row.get("pg_id") or "",
        "roomId": row.get("room_id") or "",
        "accommodationTitle": row.get("accommodation_title", ""),
        "accommodationType": row.get("accommodation_type", "PG"),
        "accommodationAddress": row.get("accommodation_address", ""),
        "studentId": row.get("student_id") or "",
        "studentName": row.get("student_name", ""),
        "studentEmail": row.get("student_email", ""),
        "studentPhone": row.get("student_phone", ""),
        "ownerId": row.get("owner_id") or "",
        "ownerName": row.get("owner_name", ""),
        "ownerPhone": row.get("owner_phone", ""),
        "ownerEmail": row.get("owner_email", ""),
        "moveInDate": row.get("move_in_date") or "",
        "months": int(row.get("months") or 1),
        "monthlyRent": float(row.get("monthly_rent") or 0),
        "amount": float(row.get("amount_paid") or 0),
        "offlineDeposit": float(row.get("offline_deposit") or 0),
        "razorpayOrderId": row.get("razorpay_order_id", ""),
        "razorpayPaymentId": row.get("razorpay_payment_id", ""),
        "status": row.get("status", "confirmed"),
        "paymentStatus": row.get("payment_status", "Paid"),
        "createdAt": row.get("created_at") or "",
    }


def _row_to_payment(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row.get("id", ""),
        "bookingId": row.get("booking_id") or "",
        "salePurchaseId": row.get("sale_purchase_id") or "",
        "accommodationTitle": row.get("accommodation_title", ""),
        "studentId": row.get("student_id") or "",
        "ownerId": row.get("owner_id") or "",
        "amount": float(row.get("amount") or 0),
        "currency": row.get("currency", "INR"),
        "gateway": row.get("gateway", "Razorpay Test Mode"),
        "razorpayOrderId": row.get("razorpay_order_id", ""),
        "razorpayPaymentId": row.get("razorpay_payment_id", ""),
        "status": row.get("status", "captured"),
        "createdAt": row.get("created_at") or "",
    }


def _row_to_generic_map(col: str, row: Dict[str, Any]) -> Dict[str, Any]:
    if col == "users":
        return _row_to_user(row)
    if col == "lands":
        return _row_to_land(row)
    if col == "sale_listings":
        return _row_to_sale_listing(row)
    if col == "bookings":
        return _row_to_booking(row)
    if col == "payments":
        return _row_to_payment(row)
    if col == "land_documents":
        return {
            "id": row.get("id", ""),
            "landId": row.get("land_id", ""),
            "ulpin": str(row.get("ulpin") or "").strip().upper(),
            "docName": row.get("doc_name", ""),
            "fileName": row.get("doc_name", ""),
            "docType": row.get("doc_type", ""),
            "storageBucket": row.get("storage_bucket", "3dulpin-documents"),
            "storagePath": row.get("storage_path", ""),
            "fileUrl": row.get("file_url", ""),
            "uploadedBy": row.get("uploaded_by") or "",
            "uploadedAt": row.get("uploaded_at") or "",
            "createdAt": row.get("uploaded_at") or "",
        }
    if col == "ownership_history":
        return {
            "id": row.get("id", ""),
            "landId": row.get("land_id", ""),
            "ulpin": str(row.get("ulpin") or "").strip().upper(),
            "fromOwner": row.get("from_owner", ""),
            "toOwner": row.get("to_owner", ""),
            "ownerName": row.get("to_owner", ""),
            "transferType": row.get("transfer_type", ""),
            "price": float(row.get("transfer_price") or 0) if row.get("transfer_price") is not None else 0,
            "transferDate": row.get("transfer_date") or "",
            "transactionId": row.get("transaction_id") or "",
            "status": row.get("status", "Transferred"),
            "recordedAt": row.get("recorded_at") or "",
        }
    if col == "sale_purchases":
        return {
            "id": row.get("id", ""),
            "listingId": row.get("listing_id") or "",
            "buyerId": row.get("buyer_id") or "",
            "sellerId": row.get("seller_id") or "",
            "propertyTitle": row.get("property_title", ""),
            "propertyType": row.get("property_type", "Land"),
            "city": row.get("city", ""),
            "address": row.get("address", ""),
            "area": float(row.get("area") or 0),
            "areaUnit": row.get("area_unit", "sq ft"),
            "askingPrice": float(row.get("asking_price") or 0),
            "amountPaid": float(row.get("amount_paid") or 0),
            "purchaseType": row.get("purchase_type", ""),
            "paymentMethod": row.get("payment_method", ""),
            "razorpayOrderId": row.get("razorpay_order_id", ""),
            "razorpayPaymentId": row.get("razorpay_payment_id", ""),
            "receiptNumber": row.get("receipt_number", ""),
            "buyerName": row.get("buyer_name", ""),
            "buyerEmail": row.get("buyer_email", ""),
            "buyerPhone": row.get("buyer_phone", ""),
            "sellerName": row.get("seller_name", ""),
            "sellerPhone": row.get("seller_phone", ""),
            "status": row.get("status", "Reserved"),
            "createdAt": row.get("created_at") or "",
        }
    if col == "offers":
        return {
            "id": row.get("id", ""),
            "landId": row.get("land_id") or "",
            "ulpin": str(row.get("ulpin") or "").strip().upper(),
            "parcelTitle": row.get("parcel_title", ""),
            "buyerId": row.get("buyer_id") or "",
            "buyerName": row.get("buyer_name", ""),
            "buyerEmail": row.get("buyer_email", ""),
            "sellerId": row.get("seller_id") or "",
            "sellerName": row.get("seller_name", ""),
            "askingPrice": float(row.get("asking_price") or 0),
            "offerAmount": float(row.get("offer_amount") or 0),
            "message": row.get("message", ""),
            "status": row.get("status", "Pending"),
            "transactionId": row.get("transaction_id") or "",
            "createdAt": row.get("created_at") or "",
            "respondedAt": row.get("responded_at") or "",
        }
    if col == "transactions":
        return {
            "id": row.get("id", ""),
            "landId": row.get("land_id") or "",
            "ulpin": str(row.get("ulpin") or "").strip().upper(),
            "parcelTitle": row.get("parcel_title", ""),
            "offerId": row.get("offer_id") or "",
            "buyerId": row.get("buyer_id") or "",
            "buyerName": row.get("buyer_name", ""),
            "buyerEmail": row.get("buyer_email", ""),
            "sellerId": row.get("seller_id") or "",
            "sellerName": row.get("seller_name", ""),
            "amount": float(row.get("amount") or 0),
            "paymentMethod": row.get("payment_method", ""),
            "paymentStatus": row.get("payment_status", "Completed"),
            "receiptNumber": row.get("receipt_number", ""),
            "createdAt": row.get("created_at") or "",
        }
    if col == "inquiries":
        return {
            "id": row.get("id", ""),
            "buyerId": row.get("sender_id") or "",
            "senderId": row.get("sender_id") or "",
            "sellerId": row.get("owner_id") or "",
            "ownerId": row.get("owner_id") or "",
            "landId": row.get("land_id") or "",
            "listingId": row.get("property_id") or "",
            "ulpin": str(row.get("ulpin") or "").strip().upper() if row.get("ulpin") else "",
            "landTitle": row.get("land_title", ""),
            "surveyNumber": row.get("survey_number", ""),
            "buyerName": row.get("buyer_name", ""),
            "buyerEmail": row.get("buyer_email", ""),
            "buyerPhone": row.get("buyer_phone", ""),
            "message": row.get("message", ""),
            "createdAt": row.get("created_at") or "",
        }
    if col == "reviews":
        target_id = row.get("pg_id") or row.get("room_id") or row.get("property_id") or row.get("land_id") or ""
        return {
            "id": row.get("id", ""),
            "authorId": row.get("author_id") or "",
            "authorName": row.get("author_name", ""),
            "targetType": row.get("target_type", "pg"),
            "targetId": target_id,
            "rating": int(row.get("rating") or 5),
            "comment": row.get("comment", ""),
            "createdAt": row.get("created_at") or "",
        }
    if col == "complaints":
        return {
            "id": row.get("id", ""),
            "reporterId": row.get("reporter_id") or "",
            "reporterName": row.get("reporter_name", ""),
            "reporterEmail": row.get("reporter_email", ""),
            "targetType": row.get("target_type", "general"),
            "targetId": row.get("target_id", ""),
            "targetTitle": row.get("target_title", ""),
            "subject": row.get("subject", ""),
            "description": row.get("description", ""),
            "severity": row.get("severity", "Medium"),
            "status": row.get("status", "Open"),
            "resolutionNote": row.get("resolution_note", ""),
            "resolvedBy": row.get("resolved_by") or "",
            "createdAt": row.get("created_at") or "",
            "resolvedAt": row.get("resolved_at") or "",
        }
    if col == "activities":
        return {
            "id": row.get("id", ""),
            "uid": row.get("user_id") or "",
            "title": row.get("title", ""),
            "description": row.get("description", ""),
            "category": row.get("category", "general"),
            "refId": row.get("ref_id", ""),
            "createdAt": row.get("created_at") or "",
        }
    if col == "notifications":
        return {
            "id": row.get("id", ""),
            "uid": row.get("user_id") or "",
            "title": row.get("title", ""),
            "message": row.get("message", ""),
            "category": row.get("category", "info"),
            "refId": row.get("ref_id", ""),
            "read": bool(row.get("is_read", False)),
            "createdAt": row.get("created_at") or "",
        }
    if col == "admin_activity_logs":
        return {
            "id": row.get("id", ""),
            "adminId": row.get("admin_id") or "",
            "adminEmail": row.get("admin_email", ""),
            "action": row.get("action", ""),
            "targetType": row.get("target_type", ""),
            "targetId": row.get("target_id", ""),
            "details": row.get("details", ""),
            "ipAddress": row.get("ip_address", ""),
            "createdAt": row.get("created_at") or "",
        }
    return dict(row)


_TABLE_BY_COL = {
    "users": "users",
    "lands": "land_listings",
    "land_documents": "land_documents",
    "ownership_history": "ownership_history",
    "sale_listings": "property_listings",
    "sale_purchases": "sale_purchases",
    "offers": "offers",
    "transactions": "transactions",
    "bookings": "bookings",
    "payments": "payments",
    "inquiries": "inquiries",
    "reviews": "reviews",
    "complaints": "complaints",
    "activities": "activities",
    "notifications": "notifications",
    "admin_activity_logs": "admin_activity_logs",
}


class RelationalSnapshot:
    def __init__(self, doc_id: str, data: Optional[Dict[str, Any]], ref: "RelationalDocRef"):
        self.id = str(doc_id)
        self._data = dict(data) if isinstance(data, dict) else None
        self.reference = ref

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> Dict[str, Any]:
        return dict(self._data) if self._data is not None else {}


class RelationalDocRef:
    def __init__(self, db: "SupabaseRelationalDB", col: str, doc_id: str):
        self._db = db
        self._col = col
        self.id = str(doc_id)

    def get(self) -> RelationalSnapshot:
        data = self._db._get_doc(self._col, self.id)
        return RelationalSnapshot(self.id, data, self)

    def set(self, data: Dict[str, Any], merge: bool = False) -> None:
        self._db._upsert_doc(self._col, self.id, data, merge=merge)

    def update(self, updates: Dict[str, Any]) -> None:
        self._db._update_doc(self._col, self.id, updates)

    def delete(self) -> None:
        self._db._delete_doc(self._col, self.id)


class RelationalQuery:
    def __init__(
        self,
        db: "SupabaseRelationalDB",
        col: str,
        filters: Optional[List[Tuple[str, str, Any]]] = None,
    ):
        self._db = db
        self._col = col
        self._filters = filters or []

    def where(self, field: str, op: str, value: Any) -> "RelationalQuery":
        return RelationalQuery(self._db, self._col, [*self._filters, (field, op, value)])

    def stream(self) -> List[RelationalSnapshot]:
        items = self._db._list_docs(self._col)
        out: List[RelationalSnapshot] = []
        for doc_id, data in items:
            matched = True
            for field, op, value in self._filters:
                actual = data.get(field)
                if op == "==" and actual != value:
                    matched = False
                    break
                if op == "!=" and actual == value:
                    matched = False
                    break
            if matched:
                out.append(RelationalSnapshot(doc_id, data, RelationalDocRef(self._db, self._col, doc_id)))
        return out


class RelationalCollectionRef(RelationalQuery):
    def document(self, doc_id: Optional[str] = None) -> RelationalDocRef:
        return RelationalDocRef(self._db, self._col, doc_id or str(uuid.uuid4()))

    def add(self, data: Dict[str, Any]) -> Tuple[float, RelationalDocRef]:
        doc_id = str(uuid.uuid4())
        ref = self.document(doc_id)
        ref.set(data)
        return datetime.now(timezone.utc).timestamp(), ref

    def bulk_set(self, items: Dict[str, Dict[str, Any]]) -> None:
        for doc_id, doc_data in items.items():
            self._db._upsert_doc(self._col, str(doc_id), doc_data, merge=False)


class SupabaseRelationalDB:
    """Drop-in Flask DB adapter backed directly by normalized PostgreSQL tables."""

    def __init__(self, client_or_getter: Any):
        self._client_or_getter = client_or_getter
        self._role_ids: Dict[str, int] = {}
        self._cache_lock = threading.Lock()
        self._list_cache: Dict[str, Tuple[float, List[Tuple[str, Dict[str, Any]]]]] = {}
        self._doc_cache: Dict[Tuple[str, str], Tuple[float, Optional[Dict[str, Any]]]] = {}

    def _invalidate(self, col: str) -> None:
        with self._cache_lock:
            self._list_cache.pop(col, None)
            stale = [k for k in self._doc_cache if k[0] == col]
            for k in stale:
                self._doc_cache.pop(k, None)

    def invalidate_all(self) -> None:
        """Clear all in-memory table/doc caches (used by Admin reads for live sync)."""
        with self._cache_lock:
            self._list_cache.clear()
            self._doc_cache.clear()

    @property
    def _client(self) -> Any:
        return self._client_or_getter() if callable(self._client_or_getter) else self._client_or_getter

    def collection(self, name: str) -> RelationalCollectionRef:
        return RelationalCollectionRef(self, name)

    def _get_role_id(self, role_name: str) -> int:
        if not self._role_ids:
            rows = self._client.table("user_roles").select("id,name,code").execute().data or []
            for r in rows:
                self._role_ids[r["name"]] = int(r["id"])
                self._role_ids[r["code"]] = int(r["id"])
        return self._role_ids.get(role_name) or self._role_ids.get("Student") or 4

    def _resolve_land_uuid(self, ulpin_or_id: str) -> Optional[str]:
        val = str(ulpin_or_id or "").strip()
        if not val:
            return None
        if _is_uuid(val):
            return val
        rows = (
            self._client.table("land_listings")
            .select("id")
            .eq("ulpin", val.upper())
            .limit(1)
            .execute()
            .data
            or []
        )
        return rows[0]["id"] if rows else None

    def _detect_acc_table(self, doc_id: str) -> Optional[str]:
        if not _is_uuid(doc_id):
            return None
        if self._client.table("pg_listings").select("id").eq("id", doc_id).limit(1).execute().data:
            return "pg_listings"
        if self._client.table("room_listings").select("id").eq("id", doc_id).limit(1).execute().data:
            return "room_listings"
        return None

    def _list_docs(self, col: str) -> List[Tuple[str, Dict[str, Any]]]:
        if col == "land_listings":
            # Legacy ULPIN-sale listing collection; intentionally empty in relational mode
            return []

        now_ts = time.monotonic()
        with self._cache_lock:
            cached = self._list_cache.get(col)
            if cached and (now_ts - cached[0]) < _CACHE_TTL_SEC:
                return cached[1]

        if col == "accommodations":
            out: List[Tuple[str, Dict[str, Any]]] = []
            for r in self._client.table("pg_listings").select("*").execute().data or []:
                out.append((r["id"], _row_to_accommodation(r, is_room=False)))
            for r in self._client.table("room_listings").select("*").execute().data or []:
                out.append((r["id"], _row_to_accommodation(r, is_room=True)))
            with self._cache_lock:
                self._list_cache[col] = (now_ts, out)
            return out

        table = _TABLE_BY_COL.get(col)
        if not table:
            return []
        rows = self._client.table(table).select("*").execute().data or []
        results: List[Tuple[str, Dict[str, Any]]] = []
        for r in rows:
            doc = _row_to_generic_map(col, r)
            doc_id = doc["ulpin"] if col == "lands" else str(r.get("id", ""))
            results.append((doc_id, doc))
        with self._cache_lock:
            self._list_cache[col] = (now_ts, results)
        return results

    def _get_doc(self, col: str, doc_id: str) -> Optional[Dict[str, Any]]:
        if col == "land_listings":
            return None

        cache_key = (col, str(doc_id).upper() if col == "lands" and not _is_uuid(doc_id) else str(doc_id))
        now_ts = time.monotonic()
        with self._cache_lock:
            cached = self._doc_cache.get(cache_key)
            if cached and (now_ts - cached[0]) < _CACHE_TTL_SEC:
                return cached[1]

        result: Optional[Dict[str, Any]] = None
        if col == "accommodations":
            if _is_uuid(doc_id):
                r1 = self._client.table("pg_listings").select("*").eq("id", doc_id).limit(1).execute().data or []
                if r1:
                    result = _row_to_accommodation(r1[0], is_room=False)
                else:
                    r2 = self._client.table("room_listings").select("*").eq("id", doc_id).limit(1).execute().data or []
                    if r2:
                        result = _row_to_accommodation(r2[0], is_room=True)
        else:
            table = _TABLE_BY_COL.get(col)
            if table:
                if col == "lands":
                    q = (
                        self._client.table("land_listings").select("*").eq("id", doc_id)
                        if _is_uuid(doc_id)
                        else self._client.table("land_listings").select("*").eq("ulpin", doc_id.upper())
                    )
                    rows = q.limit(1).execute().data or []
                    result = _row_to_land(rows[0]) if rows else None
                elif _is_uuid(doc_id):
                    rows = self._client.table(table).select("*").eq("id", doc_id).limit(1).execute().data or []
                    result = _row_to_generic_map(col, rows[0]) if rows else None

        with self._cache_lock:
            self._doc_cache[cache_key] = (now_ts, result)
        return result

    def _to_db_row(self, col: str, doc_id: str, data: Dict[str, Any]) -> Tuple[Optional[str], Dict[str, Any]]:
        now = _now_iso()
        if col == "users":
            if not _is_uuid(doc_id):
                return None, {}
            role_name = str(data.get("role") or "Student").strip()
            if role_name not in ("Student", "Land Owner", "PG Owner", "Admin"):
                role_name = "Student"
            row = {
                "id": doc_id,
                "email": str(data.get("email") or "").strip().lower(),
                "full_name": str(data.get("name") or "User").strip(),
                "phone": str(data.get("phone") or "").strip(),
                "city": str(data.get("city") or "").strip(),
                "pin_code": str(data.get("pinCode") or "").strip(),
                "role_id": self._get_role_id(role_name),
                "role_name": role_name,
                "is_blocked": bool(data.get("blocked", data.get("isBlocked", False))),
                "blocked_reason": str(data.get("blockedReason") or ""),
                "avatar_url": str(data.get("photoUrl") or ""),
                "saved_ids": data.get("savedIds") if isinstance(data.get("savedIds"), list) else [],
                "saved_types": data.get("savedTypes") if isinstance(data.get("savedTypes"), dict) else {},
                "is_demo": bool(data.get("isDemo", False)),
                "updated_at": data.get("updatedAt") or now,
            }
            return "users", _clean_doc_for_table(row)

        if col == "lands":
            ulpin = str(data.get("ulpin") or (doc_id if not _is_uuid(doc_id) else "")).strip().upper()
            linked = [u for u in (data.get("linkedUids") or []) if _is_uuid(u)]
            row = {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "ulpin": ulpin,
                "owner_id": _opt_uuid(data.get("ownerId") or data.get("sellerId")),
                "linked_uids": linked,
                "title": str(data.get("title") or ulpin),
                "property_type": "House" if str(data.get("propertyType", "")).lower() == "house" else "Land",
                "land_type": str(data.get("landType") or "Residential"),
                "survey_number": str(data.get("surveyNumber") or ""),
                "hissa": str(data.get("hissa") or ""),
                "khata_number": str(data.get("khataNumber") or ""),
                "certificate_no": str(data.get("certificateNo") or ""),
                "rtc_year": str(data.get("rtcYear") or ""),
                "village": str(data.get("village") or ""),
                "taluka": str(data.get("taluka") or ""),
                "hobli": str(data.get("hobli") or ""),
                "district": str(data.get("district") or ""),
                "locality": str(data.get("locality") or ""),
                "address": str(data.get("address") or ""),
                "pin_code": str(data.get("pinCode") or ""),
                "lat": _opt_float(data.get("lat")),
                "lng": _opt_float(data.get("lng")),
                "scene_x": _opt_float(data.get("sceneX")),
                "scene_z": _opt_float(data.get("sceneZ")),
                "boundaries": data.get("boundaries") if isinstance(data.get("boundaries"), dict) else {},
                "area": _opt_float(data.get("area"), 0.0),
                "area_unit": str(data.get("areaUnit") or "sq ft"),
                "floors": max(1, _opt_int(data.get("floors"), 1)),
                "price": _opt_float(data.get("price"), 0.0),
                "contact_name": str(data.get("contactName") or ""),
                "contact_phone": str(data.get("contactPhone") or ""),
                "seller_email": str(data.get("sellerEmail") or ""),
                "description": str(data.get("description") or ""),
                "photos": data.get("photos") if isinstance(data.get("photos"), list) else [],
                "digital_signature_hash": str(data.get("digitalSignatureHash") or ""),
                "status": str(data.get("status") or "Pending"),
                "approval_status": str(data.get("approvalStatus") or ("Approved" if data.get("status") == "Verified" else "Pending")),
                "verified": bool(data.get("verified", data.get("status") == "Verified")),
                "verification_notes": str(data.get("verificationNotes") or ""),
                "verified_by": _opt_uuid(data.get("verifiedBy")),
                "is_reported": bool(data.get("reported", False)),
                "report_count": _opt_int(data.get("reportCount"), 0),
                "last_report_reason": str(data.get("lastReportReason") or ""),
                "is_demo": bool(data.get("isDemo", False)),
                "updated_at": data.get("updatedAt") or now,
            }
            return "land_listings", row

        if col == "land_documents":
            ulpin = str(data.get("ulpin") or "").strip().upper()
            land_uuid = _opt_uuid(data.get("landId")) or self._resolve_land_uuid(ulpin)
            if not land_uuid:
                return None, {}
            return "land_documents", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "land_id": land_uuid,
                "ulpin": ulpin,
                "doc_name": str(data.get("docName") or data.get("fileName") or "Document"),
                "doc_type": str(data.get("docType") or "Ownership Proof"),
                "storage_bucket": str(data.get("storageBucket") or "3dulpin-documents"),
                "storage_path": str(data.get("storagePath") or ""),
                "file_url": str(data.get("fileUrl") or ""),
                "uploaded_by": _opt_uuid(data.get("uploadedBy")),
            }

        if col == "ownership_history":
            ulpin = str(data.get("ulpin") or "").strip().upper()
            land_uuid = _opt_uuid(data.get("landId")) or self._resolve_land_uuid(ulpin)
            if not land_uuid:
                return None, {}
            return "ownership_history", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "land_id": land_uuid,
                "ulpin": ulpin,
                "from_owner": str(data.get("fromOwner") or data.get("fromName") or ""),
                "to_owner": str(data.get("toOwner") or data.get("toName") or data.get("ownerName") or ""),
                "transfer_type": str(data.get("transferType") or "Registered Transfer"),
                "transfer_price": _opt_float(data.get("price")),
                "transfer_date": _opt_date(data.get("transferDate")),
                "transaction_id": _opt_uuid(data.get("transactionId")),
                "status": str(data.get("status") or "Transferred"),
            }

        if col == "sale_listings":
            row = {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "seller_id": _opt_uuid(data.get("sellerId")),
                "seller_name": str(data.get("sellerName") or ""),
                "seller_phone": str(data.get("sellerPhone") or ""),
                "title": str(data.get("title") or "Property"),
                "property_type": "House" if str(data.get("propertyType", "")).lower() == "house" else "Land",
                "land_type": str(data.get("landType") or "Residential"),
                "asking_price": _opt_float(data.get("askingPrice", data.get("price")), 0.0),
                "area": _opt_float(data.get("area"), 0.0),
                "area_unit": str(data.get("areaUnit") or "sq ft"),
                "floors": max(1, _opt_int(data.get("floors"), 1)),
                "district": str(data.get("district") or ""),
                "city": str(data.get("city") or ""),
                "address": str(data.get("address") or ""),
                "pin_code": str(data.get("pinCode") or ""),
                "lat": _opt_float(data.get("lat")),
                "lng": _opt_float(data.get("lng")),
                "description": str(data.get("description") or ""),
                "photos": data.get("photos") if isinstance(data.get("photos"), list) else [],
                "status": str(data.get("status") or "Active"),
                "approval_status": str(data.get("approvalStatus") or "Pending"),
                "buyer_id": _opt_uuid(data.get("buyerId")),
                "buyer_name": str(data.get("buyerName") or ""),
                "sold_at": data.get("soldAt") or None,
                "is_reported": bool(data.get("reported", False)),
                "report_count": _opt_int(data.get("reportCount"), 0),
                "last_report_reason": str(data.get("lastReportReason") or ""),
                "is_demo": bool(data.get("isDemo", False)),
                "updated_at": data.get("updatedAt") or now,
            }
            return "property_listings", row

        if col == "accommodations":
            is_room = str(data.get("type") or "PG").strip().lower() == "room"
            table = "room_listings" if is_room else "pg_listings"
            common = {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "owner_id": _opt_uuid(data.get("ownerId")),
                "owner_name": str(data.get("ownerName") or ""),
                "owner_phone": str(data.get("ownerPhone") or ""),
                "owner_email": str(data.get("ownerEmail") or ""),
                "title": str(data.get("title") or "Accommodation"),
                "monthly_rent": _opt_float(data.get("rent"), 0.0),
                "floors": max(1, min(25, _opt_int(data.get("floors"), 1 if is_room else 2))),
                "total_beds": max(1, _opt_int(data.get("totalBeds", data.get("bedsAvailable")), 1)),
                "beds_available": max(0, _opt_int(data.get("bedsAvailable"), 1)),
                "distance_km": _opt_float(data.get("distanceKm")),
                "locality": str(data.get("locality") or ""),
                "address": str(data.get("address") or ""),
                "city": str(data.get("city") or ""),
                "pin_code": str(data.get("pinCode") or ""),
                "lat": _opt_float(data.get("lat")),
                "lng": _opt_float(data.get("lng")),
                "facilities": data.get("facilities") if isinstance(data.get("facilities"), list) else [],
                "room_interior_features": data.get("roomInteriorFeatures") if isinstance(data.get("roomInteriorFeatures"), list) else [],
                "rating": max(1.0, min(5.0, _opt_float(data.get("rating"), 4.5) or 4.5)),
                "description": str(data.get("description") or ""),
                "photos": data.get("photos") if isinstance(data.get("photos"), list) else [],
                "no_broker": bool(data.get("noBroker", True)),
                "no_offline_deposit": bool(data.get("noOfflineDeposit", True)),
                "verified": bool(data.get("verified", False)),
                "status": str(data.get("status") or "Active"),
                "approval_status": str(data.get("approvalStatus") or "Pending"),
                "is_reported": bool(data.get("reported", False)),
                "report_count": _opt_int(data.get("reportCount"), 0),
                "last_report_reason": str(data.get("lastReportReason") or ""),
                "is_demo": bool(data.get("isDemo", False)),
                "updated_at": data.get("updatedAt") or now,
            }
            if is_room:
                common["pg_id"] = _opt_uuid(data.get("pgId"))
                common["sharing_type"] = str(data.get("sharingType") or data.get("buildingType") or "Single")
            else:
                common["listing_kind"] = "Hostel" if str(data.get("type") or "").lower() == "hostel" else "PG"
                common["building_type"] = str(data.get("buildingType") or "Private PG")
            return table, common

        if col == "sale_purchases":
            return "sale_purchases", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "listing_id": _opt_uuid(data.get("listingId")),
                "buyer_id": _opt_uuid(data.get("buyerId")),
                "seller_id": _opt_uuid(data.get("sellerId")),
                "property_title": str(data.get("propertyTitle") or "Property"),
                "property_type": str(data.get("propertyType") or "Land"),
                "city": str(data.get("city") or ""),
                "address": str(data.get("address") or ""),
                "area": _opt_float(data.get("area"), 0.0),
                "area_unit": str(data.get("areaUnit") or "sq ft"),
                "asking_price": _opt_float(data.get("askingPrice"), 0.0),
                "amount_paid": _opt_float(data.get("amountPaid"), 0.0),
                "purchase_type": str(data.get("purchaseType") or "Full Purchase"),
                "payment_method": str(data.get("paymentMethod") or "Escrow / UPI Test Mode"),
                "razorpay_order_id": str(data.get("razorpayOrderId") or ""),
                "razorpay_payment_id": str(data.get("razorpayPaymentId") or ""),
                "receipt_number": str(data.get("receiptNumber") or f"SALE-{uuid.uuid4().hex[:8].upper()}"),
                "buyer_name": str(data.get("buyerName") or ""),
                "buyer_email": str(data.get("buyerEmail") or ""),
                "buyer_phone": str(data.get("buyerPhone") or ""),
                "seller_name": str(data.get("sellerName") or ""),
                "seller_phone": str(data.get("sellerPhone") or ""),
                "status": "Sold" if data.get("status") == "Sold" else "Reserved",
            }

        if col == "offers":
            ulpin = str(data.get("ulpin") or "").strip().upper()
            return "offers", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "land_id": _opt_uuid(data.get("landId")) or self._resolve_land_uuid(ulpin),
                "ulpin": ulpin,
                "parcel_title": str(data.get("parcelTitle") or ""),
                "buyer_id": _opt_uuid(data.get("buyerId")),
                "buyer_name": str(data.get("buyerName") or ""),
                "buyer_email": str(data.get("buyerEmail") or ""),
                "seller_id": _opt_uuid(data.get("sellerId")),
                "seller_name": str(data.get("sellerName") or ""),
                "asking_price": _opt_float(data.get("askingPrice"), 0.0),
                "offer_amount": _opt_float(data.get("offerAmount"), 1.0),
                "message": str(data.get("message") or ""),
                "status": str(data.get("status") or "Pending"),
                "transaction_id": _opt_uuid(data.get("transactionId")),
                "responded_at": data.get("respondedAt") or None,
            }

        if col == "transactions":
            ulpin = str(data.get("ulpin") or "").strip().upper()
            return "transactions", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "land_id": _opt_uuid(data.get("landId")) or self._resolve_land_uuid(ulpin),
                "ulpin": ulpin,
                "parcel_title": str(data.get("parcelTitle") or ""),
                "offer_id": _opt_uuid(data.get("offerId")),
                "buyer_id": _opt_uuid(data.get("buyerId")),
                "buyer_name": str(data.get("buyerName") or ""),
                "buyer_email": str(data.get("buyerEmail") or ""),
                "seller_id": _opt_uuid(data.get("sellerId")),
                "seller_name": str(data.get("sellerName") or ""),
                "amount": _opt_float(data.get("amount"), 1.0),
                "payment_method": str(data.get("paymentMethod") or "Escrow / UPI Test Mode"),
                "payment_status": str(data.get("paymentStatus") or "Completed"),
                "receipt_number": str(data.get("receiptNumber") or f"RCPT-{uuid.uuid4().hex[:8].upper()}"),
            }

        if col == "bookings":
            acc_id = str(data.get("accommodationId") or "")
            acc_table = self._detect_acc_table(acc_id)
            pg_id = _opt_uuid(data.get("pgId")) or (acc_id if acc_table == "pg_listings" else None)
            room_id = _opt_uuid(data.get("roomId")) or (acc_id if acc_table == "room_listings" else None)
            return "bookings", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "student_id": _opt_uuid(data.get("studentId")),
                "owner_id": _opt_uuid(data.get("ownerId")),
                "pg_id": pg_id,
                "room_id": room_id,
                "accommodation_title": str(data.get("accommodationTitle") or ""),
                "accommodation_type": str(data.get("accommodationType") or "PG"),
                "accommodation_address": str(data.get("accommodationAddress") or ""),
                "student_name": str(data.get("studentName") or ""),
                "student_email": str(data.get("studentEmail") or ""),
                "student_phone": str(data.get("studentPhone") or ""),
                "owner_name": str(data.get("ownerName") or ""),
                "owner_phone": str(data.get("ownerPhone") or ""),
                "owner_email": str(data.get("ownerEmail") or ""),
                "move_in_date": _opt_date(data.get("moveInDate")),
                "months": max(1, min(12, _opt_int(data.get("months"), 1))),
                "monthly_rent": _opt_float(data.get("monthlyRent"), 0.0),
                "amount_paid": _opt_float(data.get("amount"), 0.0),
                "offline_deposit": _opt_float(data.get("offlineDeposit"), 0.0),
                "razorpay_order_id": str(data.get("razorpayOrderId") or ""),
                "razorpay_payment_id": str(data.get("razorpayPaymentId") or ""),
                "status": str(data.get("status") or "confirmed"),
                "payment_status": str(data.get("paymentStatus") or "Paid"),
            }

        if col == "payments":
            return "payments", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "booking_id": _opt_uuid(data.get("bookingId")),
                "sale_purchase_id": _opt_uuid(data.get("salePurchaseId")),
                "student_id": _opt_uuid(data.get("studentId")),
                "owner_id": _opt_uuid(data.get("ownerId")),
                "accommodation_title": str(data.get("accommodationTitle") or ""),
                "amount": _opt_float(data.get("amount"), 0.0),
                "currency": str(data.get("currency") or "INR"),
                "gateway": str(data.get("gateway") or "Razorpay Test Mode"),
                "razorpay_order_id": str(data.get("razorpayOrderId") or ""),
                "razorpay_payment_id": str(data.get("razorpayPaymentId") or ""),
                "status": str(data.get("status") or "captured"),
            }

        if col == "inquiries":
            ulpin = str(data.get("ulpin") or "").strip().upper() or None
            return "inquiries", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "sender_id": _opt_uuid(data.get("buyerId") or data.get("senderId")),
                "owner_id": _opt_uuid(data.get("sellerId") or data.get("ownerId")),
                "land_id": _opt_uuid(data.get("landId")) or (self._resolve_land_uuid(ulpin) if ulpin else None),
                "property_id": _opt_uuid(data.get("listingId") or data.get("propertyId")),
                "ulpin": ulpin,
                "land_title": str(data.get("landTitle") or ""),
                "survey_number": str(data.get("surveyNumber") or ""),
                "buyer_name": str(data.get("buyerName") or ""),
                "buyer_email": str(data.get("buyerEmail") or ""),
                "buyer_phone": str(data.get("buyerPhone") or ""),
                "message": str(data.get("message") or ""),
            }

        if col == "reviews":
            ttype = str(data.get("targetType") or "pg").lower()
            tid = _opt_uuid(data.get("targetId"))
            return "reviews", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "author_id": _opt_uuid(data.get("authorId")),
                "author_name": str(data.get("authorName") or ""),
                "target_type": ttype if ttype in ("pg", "room", "property", "land") else "pg",
                "pg_id": tid if ttype == "pg" else None,
                "room_id": tid if ttype == "room" else None,
                "property_id": tid if ttype == "property" else None,
                "land_id": tid if ttype == "land" else None,
                "rating": max(1, min(5, _opt_int(data.get("rating"), 5))),
                "comment": str(data.get("comment") or ""),
            }

        if col == "complaints":
            return "complaints", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "reporter_id": _opt_uuid(data.get("reporterId")),
                "reporter_name": str(data.get("reporterName") or ""),
                "reporter_email": str(data.get("reporterEmail") or ""),
                "target_type": str(data.get("targetType") or "general").lower(),
                "target_id": str(data.get("targetId") or ""),
                "target_title": str(data.get("targetTitle") or ""),
                "subject": str(data.get("subject") or ""),
                "description": str(data.get("description") or ""),
                "severity": str(data.get("severity") or "Medium"),
                "status": str(data.get("status") or "Open"),
                "resolution_note": str(data.get("resolutionNote") or ""),
                "resolved_by": _opt_uuid(data.get("resolvedBy")),
                "resolved_at": data.get("resolvedAt") or None,
            }

        if col == "activities":
            uid = _opt_uuid(data.get("uid") or data.get("userId"))
            if not uid:
                return None, {}
            return "activities", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "user_id": uid,
                "title": str(data.get("title") or ""),
                "description": str(data.get("description") or ""),
                "category": str(data.get("category") or "general"),
                "ref_id": str(data.get("refId") or ""),
            }

        if col == "notifications":
            uid = _opt_uuid(data.get("uid") or data.get("userId"))
            if not uid:
                return None, {}
            return "notifications", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "user_id": uid,
                "title": str(data.get("title") or ""),
                "message": str(data.get("message") or ""),
                "category": str(data.get("category") or "info"),
                "ref_id": str(data.get("refId") or ""),
                "is_read": bool(data.get("read", False)),
            }

        if col == "admin_activity_logs":
            return "admin_activity_logs", {
                "id": doc_id if _is_uuid(doc_id) else str(uuid.uuid4()),
                "admin_id": _opt_uuid(data.get("adminId")),
                "admin_email": str(data.get("adminEmail") or ""),
                "action": str(data.get("action") or ""),
                "target_type": str(data.get("targetType") or ""),
                "target_id": str(data.get("targetId") or ""),
                "details": str(data.get("details") or ""),
                "ip_address": str(data.get("ipAddress") or ""),
            }

        return None, {}

    def _upsert_doc(self, col: str, doc_id: str, data: Dict[str, Any], merge: bool = False) -> None:
        if merge:
            existing = self._get_doc(col, doc_id)
            if existing is not None:
                merged = dict(existing)
                merged.update(data)
                data = merged
        table, row = self._to_db_row(col, doc_id, data)
        if not table or not row:
            return
        conflict_col = "ulpin" if table == "land_listings" else "id"
        if conflict_col == "ulpin" and "id" in row:
            existing_land = self._get_doc("lands", row["ulpin"])
            if existing_land and _is_uuid(existing_land.get("id")):
                row["id"] = existing_land["id"]
        self._client.table(table).upsert(row, on_conflict=conflict_col).execute()
        self._invalidate(col)

    def _update_doc(self, col: str, doc_id: str, updates: Dict[str, Any]) -> None:
        existing = self._get_doc(col, doc_id)
        if existing is None:
            return
        merged = dict(existing)
        merged.update(updates)
        # Keep the real PostgreSQL UUID PK when updating land_listings looked up by ULPIN
        pk = existing.get("id") or doc_id
        if col == "accommodations":
            table = self._detect_acc_table(pk)
            if not table:
                return
            _, row = self._to_db_row(col, pk, merged)
            row.pop("id", None)
            self._client.table(table).update(row).eq("id", pk).execute()
            self._invalidate(col)
            return
        table, row = self._to_db_row(col, pk, merged)
        if not table or not row:
            return
        row.pop("id", None)
        self._client.table(table).update(row).eq("id", pk).execute()
        self._invalidate(col)

    def _delete_doc(self, col: str, doc_id: str) -> None:
        if col == "accommodations":
            table = self._detect_acc_table(doc_id)
            if table:
                self._client.table(table).delete().eq("id", doc_id).execute()
                self._invalidate(col)
            return
        table = _TABLE_BY_COL.get(col)
        if not table:
            return
        if col == "lands" and not _is_uuid(doc_id):
            self._client.table("land_listings").delete().eq("ulpin", doc_id.upper()).execute()
            self._invalidate(col)
            return
        if _is_uuid(doc_id):
            self._client.table(table).delete().eq("id", doc_id).execute()
            self._invalidate(col)
