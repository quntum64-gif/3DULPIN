"""Razorpay Test & Demo Mode integration for order creation and signature verification."""

import hashlib
import hmac
import uuid
from typing import Dict

from config import Config


def is_razorpay_configured() -> bool:
    """Return True when real Razorpay test/live API credentials exist."""
    key_id = (Config.RAZORPAY_KEY_ID or "").strip()
    key_secret = (Config.RAZORPAY_KEY_SECRET or "").strip()
    return bool(
        key_id
        and key_secret
        and not key_id.endswith("your_key_id")
        and not key_secret.endswith("your_key_secret")
    )


def create_order(amount_inr: float, receipt_ref: str, notes: Dict[str, str]) -> dict:
    """Create a Razorpay order in INR, or a Demo Mode order when keys are not configured."""
    amount_paise = int(round(float(amount_inr) * 100))
    if amount_paise < 100:
        raise ValueError("Payment amount must be at least Rs 1.")

    if not is_razorpay_configured():
        return {
            "id": f"order_demo_{uuid.uuid4().hex[:12]}",
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt_ref[:40],
            "status": "created",
            "demoMode": True,
            "notes": notes,
        }

    import razorpay

    client = razorpay.Client(auth=(Config.RAZORPAY_KEY_ID, Config.RAZORPAY_KEY_SECRET))
    order = client.order.create(
        {
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt_ref[:40],
            "payment_capture": 1,
            "notes": notes,
        }
    )
    order["demoMode"] = False
    return order


def verify_signature(order_id: str, payment_id: str, signature: str) -> bool:
    """Verify Razorpay payment signature (or Demo Mode token when running without keys)."""
    if (
        not is_razorpay_configured()
        and str(order_id).startswith("order_demo_")
        and str(payment_id).startswith("pay_demo_")
        and str(signature).startswith("sig_demo_")
    ):
        return True

    if not Config.RAZORPAY_KEY_SECRET:
        return False
    payload = f"{order_id}|{payment_id}".encode("utf-8")
    expected = hmac.new(
        Config.RAZORPAY_KEY_SECRET.encode("utf-8"),
        payload,
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, signature or "")
