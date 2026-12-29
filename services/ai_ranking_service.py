"""Explainable AI Ranking & Priority-Aware 5-Star Rating Engine for Student Housing."""

import math
from typing import Any, Dict, List, Optional

STANDARD_FACILITIES = [
    "WiFi",
    "Mess",
    "AC",
    "Laundry",
    "CCTV",
    "Water",
    "Parking",
]

PRIORITY_WEIGHTS = {
    "balanced": {"facilities": 0.40, "budget": 0.25, "distance": 0.20, "rating": 0.15},
    "facilities": {"facilities": 0.58, "budget": 0.15, "distance": 0.15, "rating": 0.12},
    "budget": {"facilities": 0.22, "budget": 0.48, "distance": 0.18, "rating": 0.12},
    "distance": {"facilities": 0.22, "budget": 0.18, "distance": 0.48, "rating": 0.12},
    "rating": {"facilities": 0.25, "budget": 0.15, "distance": 0.15, "rating": 0.45},
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance between two coordinates in kilometers."""
    r = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return round(r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 2)


def _norm_fac(name: str) -> str:
    s = str(name or "").strip().lower().replace("-", "").replace(" ", "")
    if s == "food":
        return "mess"
    if s == "security":
        return "cctv"
    return s


def score_accommodation(
    listing: Dict[str, Any],
    budget: Optional[float] = None,
    user_lat: Optional[float] = None,
    user_lng: Optional[float] = None,
    radius_km: float = 15.0,
    priority: str = "balanced",
    priority_facilities: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Score and rate a Room/PG/Hostel (0-100 score & max 5.0 stars) by priority and facilities."""
    weights = PRIORITY_WEIGHTS.get(str(priority or "balanced").lower(), PRIORITY_WEIGHTS["balanced"])
    raw_facilities = listing.get("facilities") or []
    normalized = {_norm_fac(f): str(f).strip() for f in raw_facilities}

    matched_std = [fac for fac in STANDARD_FACILITIES if _norm_fac(fac) in normalized]
    req_facs = [f for f in (priority_facilities or []) if str(f).strip()]
    if req_facs:
        matched_priority = [f for f in req_facs if _norm_fac(f) in normalized]
        missing_priority = [f for f in req_facs if _norm_fac(f) not in normalized]
        fac_ratio = len(matched_priority) / len(req_facs)
        # Blend requested facility match (75%) + overall facility richness (25%)
        fac_pct = (fac_ratio * 75.0) + ((len(matched_std) / len(STANDARD_FACILITIES)) * 25.0)
    else:
        matched_priority = matched_std
        missing_priority = []
        fac_pct = (len(matched_std) / len(STANDARD_FACILITIES)) * 100.0

    # 2. Budget fit (0-100%)
    rent = float(listing.get("rent") or 0)
    if budget and budget > 0 and rent > 0:
        if rent <= budget:
            savings_ratio = max(0.0, (budget - rent) / budget)
            budget_pct = min(100.0, 88.0 + (12.0 * savings_ratio))
            budget_note = f"matches Rs {int(budget):,} budget (Rs {int(rent):,}/mo)"
        else:
            over_ratio = (rent - budget) / budget
            budget_pct = max(10.0, 85.0 * (1.0 - over_ratio * 1.6))
            budget_note = f"Rs {int(rent - budget):,} over Rs {int(budget):,} budget"
    else:
        # Lower rent gets slight affordability bonus when no budget set
        budget_pct = max(55.0, min(100.0, 100.0 - max(0.0, (rent - 1500.0) / 5000.0) * 35.0))
        budget_note = f"Rs {int(rent):,}/mo"

    # 3. Distance fit (0-100%)
    distance_km: Optional[float] = listing.get("distanceKm")
    lat = listing.get("lat")
    lng = listing.get("lng")
    if (
        user_lat is not None
        and user_lng is not None
        and lat is not None
        and lng is not None
    ):
        try:
            distance_km = haversine_km(
                float(user_lat), float(user_lng), float(lat), float(lng)
            )
        except (TypeError, ValueError):
            pass

    if distance_km is not None:
        effective_radius = max(float(radius_km or 15.0), 1.0)
        # Very close (<0.4km) scores near 100%, decays smoothly with distance
        dist_pct = max(15.0, 100.0 * (1.0 - min(distance_km, effective_radius) / effective_radius))
        dist_note = f"{distance_km} km from AITM"
    else:
        dist_pct = 70.0
        dist_note = "near campus"

    # 4. Base rating (0-100%)
    base_rating = max(1.0, min(5.0, float(listing.get("rating") or 4.2)))
    rating_pct = (base_rating / 5.0) * 100.0

    # Priority-weighted composite score (0-100)
    total_score = round(
        (fac_pct * weights["facilities"])
        + (budget_pct * weights["budget"])
        + (dist_pct * weights["distance"])
        + (rating_pct * weights["rating"]),
        1,
    )

    # AI Star Rating capped strictly at 5.0 stars max
    ai_stars = round(min(5.0, max(1.0, (total_score / 100.0) * 5.0)), 1)

    fac_preview = ", ".join(matched_priority[:4]) if matched_priority else "basic amenities"
    if len(matched_priority) > 4:
        fac_preview += f" +{len(matched_priority) - 4} more"

    enriched = dict(listing)
    enriched["distanceKm"] = distance_km
    enriched["matchedFacilities"] = matched_std
    enriched["matchedPriorityFacilities"] = matched_priority
    enriched["missingPriorityFacilities"] = missing_priority
    enriched["aiScore"] = total_score
    enriched["aiStarRating"] = ai_stars
    enriched["priorityMode"] = priority
    enriched["aiBreakdown"] = {
        "facilities": round(fac_pct, 1),
        "budget": round(budget_pct, 1),
        "distance": round(dist_pct, 1),
        "rating": round(rating_pct, 1),
    }
    enriched["_reasonParts"] = {
        "facMatched": len(matched_priority),
        "facTotal": len(req_facs) if req_facs else len(STANDARD_FACILITIES),
        "facPreview": fac_preview,
        "budgetNote": budget_note,
        "distNote": dist_note,
        "aiStars": ai_stars,
        "priority": priority,
    }
    return enriched


def rank_accommodations(
    listings: List[Dict[str, Any]],
    budget: Optional[float] = None,
    user_lat: Optional[float] = None,
    user_lng: Optional[float] = None,
    radius_km: float = 15.0,
    priority: str = "balanced",
    priority_facilities: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    """Rank accommodations and attach Best Match #1/#2/#3 badges + max 5-star AI ratings."""
    scored = [
        score_accommodation(
            item,
            budget=budget,
            user_lat=user_lat,
            user_lng=user_lng,
            radius_km=radius_km,
            priority=priority,
            priority_facilities=priority_facilities,
        )
        for item in listings
    ]

    scored.sort(
        key=lambda x: (
            -x["aiStarRating"],
            -x["aiScore"],
            -len(x.get("matchedPriorityFacilities", [])),
            float(x.get("rent") or 0),
        )
    )

    priority_labels = {
        "balanced": "Balanced AI",
        "facilities": "Facility Priority",
        "budget": "Budget Priority",
        "distance": "Proximity Priority",
        "rating": "Top Rating Priority",
    }
    p_label = priority_labels.get(str(priority or "balanced").lower(), "Balanced AI")

    for idx, item in enumerate(scored, start=1):
        parts = item.pop("_reasonParts")
        badge = f"Best Match #{idx}" if idx <= 3 else f"Rank #{idx}"
        item["rank"] = idx
        item["matchBadge"] = badge
        item["aiReason"] = (
            f"{badge} ({p_label} | {parts['aiStars']}/5.0 Score): "
            f"{parts['facMatched']}/{parts['facTotal']} facilities ({parts['facPreview']}), "
            f"{parts['budgetNote']}, {parts['distNote']}."
        )

    return scored
