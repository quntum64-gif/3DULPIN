"""Demo seed dataset for 3D ULPIN:
- 20 Digital Land Records (KA29BLG0000001 .. KA29BLG0000020) with Digital Government-style Certificate metadata
- 32 Student Accommodations near Angadi College (4 distinct rooms/PGs/hostels per budget: 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000), each with a unique owner & phone
- 10 Direct Property Sale Listings (without ULPIN) for the separate Sell Land / House marketplace
- 3 Role Users: Student, Land Owner, PG Owner
"""

import hashlib
import random
import re
import string

from config import Config
from services.supabase_service import is_supabase_ready, utc_now_iso
from services.local_store import upsert_seeded_local_account

ANGADI_COORDS = {"lat": 15.8135, "lng": 74.4879}
ULPIN_REGEX = re.compile(r"^[A-Z0-9]{14}$")

_seeded_once = False


def is_valid_ulpin(ulpin: str) -> bool:
    """Validate strict 14-character uppercase alphanumeric ULPIN."""
    return bool(ULPIN_REGEX.match(str(ulpin or "").strip().upper()))


def generate_ulpin(pin_code: str = "590009") -> str:
    """Generate a valid 14-character alphanumeric ULPIN (e.g. KA29590XXXXX01)."""
    pin_part = "".join(ch for ch in str(pin_code) if ch.isdigit())[:3] or "590"
    rand_part = "".join(random.choices(string.digits + string.ascii_uppercase, k=7))
    return f"KA29{pin_part}{rand_part}"[:14]


DEMO_USERS = [
    {
        "uid": "demo_student",
        "name": "Aarav Student",
        "email": "student@3dulpin.in",
        "password": "password123",
        "role": "Student",
        "phone": "9845000001",
        "city": "Belagavi",
        "pinCode": "590009",
    },
    {
        "uid": "demo_landowner",
        "name": "Rajesh Kulkarni",
        "email": "landowner@3dulpin.in",
        "password": "password123",
        "role": "Land Owner",
        "phone": "9845000002",
        "city": "Belagavi",
        "pinCode": "590009",
    },
    {
        "uid": "demo_pgowner",
        "name": "Meenakshi Patil",
        "email": "pgowner@3dulpin.in",
        "password": "password123",
        "role": "PG Owner",
        "phone": "9845000003",
        "city": "Belagavi",
        "pinCode": "590009",
    },
    {
        "uid": "demo_admin",
        "name": "Quantum Admin",
        "email": "admin@3dulpin.in",
        "password": "password123",
        "role": "Admin",
        "phone": "9845000004",
        "city": "Belagavi",
        "pinCode": "590009",
    },
]

# 20 Demo Digital Land Records with strict 14-char ULPINs + Digital Certificate Data
SEED_PARCELS = [
    {"ulpin": "KA29BLG0000001", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Savagaon Road Corner Residence Plot", "surveyNumber": "SY-101/A", "hissa": "1B", "village": "Savagaon", "taluka": "Belagavi Urban", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Savagaon Road", "pinCode": "590009", "landType": "Residential", "area": 2400, "areaUnit": "sq ft", "floors": 1, "price": 2400000, "status": "Verified", "lat": 15.8148, "lng": 74.4892, "sceneX": -24, "sceneZ": -18},
    {"ulpin": "KA29BLG0000002", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Angadi Cross Commercial Block", "surveyNumber": "SY-102/B", "hissa": "2A", "village": "Savagaon", "taluka": "Belagavi Urban", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Angadi Cross", "pinCode": "590009", "landType": "Commercial", "area": 3200, "areaUnit": "sq ft", "floors": 2, "price": 4800000, "status": "Verified", "lat": 15.8156, "lng": 74.4868, "sceneX": -26, "sceneZ": 6},
    {"ulpin": "KA29BLG0000003", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Tilakwadi Duplex Residence", "surveyNumber": "CTS-442/A", "hissa": "1", "village": "Tilakwadi", "taluka": "Belagavi Urban", "hobli": "Belagavi Central", "district": "Belagavi", "locality": "3rd Cross Tilakwadi", "pinCode": "590006", "landType": "House", "area": 2100, "areaUnit": "sq ft", "floors": 2, "price": 6800000, "status": "Verified", "lat": 15.8162, "lng": 74.4912, "sceneX": 24, "sceneZ": -16},
    {"ulpin": "KA29BLG0000004", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Savagaon Agricultural Parcel", "surveyNumber": "RS-88/2", "hissa": "3", "village": "Savagaon", "taluka": "Belagavi Rural", "hobli": "Kakati", "district": "Belagavi", "locality": "Savagaon Village", "pinCode": "590009", "landType": "Agricultural", "area": 43560, "areaUnit": "sq ft", "floors": 1, "price": 3900000, "status": "Verified", "lat": 15.8112, "lng": 74.4841, "sceneX": -32, "sceneZ": 22},
    {"ulpin": "KA29BLG0000005", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Udyambag Industrial Plot", "surveyNumber": "CTS-119/C", "hissa": "4", "village": "Udyambag", "taluka": "Belagavi Urban", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Udyambag Phase 1", "pinCode": "590008", "landType": "Commercial", "area": 4500, "areaUnit": "sq ft", "floors": 2, "price": 5500000, "status": "Verified", "lat": 15.8150, "lng": 74.4926, "sceneX": 30, "sceneZ": 8},
    {"ulpin": "KA29BLG0000006", "ownerId": "demo_pgowner", "contactName": "Meenakshi Patil", "contactPhone": "9845000003", "title": "Mandoli NA Residential Site", "surveyNumber": "SY-210/1", "hissa": "1A", "village": "Mandoli", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Mandoli Road", "pinCode": "590009", "landType": "Residential", "area": 1800, "areaUnit": "sq ft", "floors": 1, "price": 1950000, "status": "Verified", "lat": 15.8168, "lng": 74.4848, "sceneX": -14, "sceneZ": -28},
    {"ulpin": "KA29BLG0000007", "ownerId": "demo_pgowner", "contactName": "Meenakshi Patil", "contactPhone": "9845000003", "title": "Hindwadi Modern Villa", "surveyNumber": "CTS-718/A", "hissa": "2", "village": "Hindwadi", "taluka": "Belagavi Urban", "hobli": "Belagavi Central", "district": "Belagavi", "locality": "4th Main Hindwadi", "pinCode": "590011", "landType": "House", "area": 2600, "areaUnit": "sq ft", "floors": 2, "price": 7400000, "status": "Verified", "lat": 15.8120, "lng": 74.4920, "sceneX": 26, "sceneZ": 24},
    {"ulpin": "KA29BLG0000008", "ownerId": "demo_pgowner", "contactName": "Meenakshi Patil", "contactPhone": "9845000003", "title": "Benakanahalli Farm Estate", "surveyNumber": "RS-144/B", "hissa": "1", "village": "Benakanahalli", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Benakanahalli Cross", "pinCode": "590009", "landType": "Agricultural", "area": 32670, "areaUnit": "sq ft", "floors": 1, "price": 3100000, "status": "Verified", "lat": 15.8104, "lng": 74.4876, "sceneX": 4, "sceneZ": 30},
    {"ulpin": "KA29BLG0000009", "ownerId": "demo_student", "contactName": "Aarav Student", "contactPhone": "9845000001", "title": "Angadi Nagar West Family Plot", "surveyNumber": "SY-309/4", "hissa": "2B", "village": "Savagaon", "taluka": "Belagavi Urban", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Angadi Nagar", "pinCode": "590009", "landType": "Residential", "area": 1500, "areaUnit": "sq ft", "floors": 1, "price": 1650000, "status": "Verified", "lat": 15.8142, "lng": 74.4835, "sceneX": -34, "sceneZ": -4},
    {"ulpin": "KA29BLG0000010", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Peeranwadi Retail Corner", "surveyNumber": "SY-512/A", "hissa": "3A", "village": "Peeranwadi", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Peeranwadi Main Rd", "pinCode": "590014", "landType": "Commercial", "area": 2800, "areaUnit": "sq ft", "floors": 2, "price": 4200000, "status": "Verified", "lat": 15.8108, "lng": 74.4905, "sceneX": 14, "sceneZ": 28},
    {"ulpin": "KA29BLG0000011", "ownerId": "demo_landowner", "contactName": "Rajesh Kulkarni", "contactPhone": "9845000002", "title": "Savagaon Enclave Residential Site", "surveyNumber": "SY-610/P", "hissa": "1", "village": "Savagaon", "taluka": "Belagavi Urban", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Savagaon Enclave", "pinCode": "590009", "landType": "Residential", "area": 1600, "areaUnit": "sq ft", "floors": 1, "price": 1750000, "status": "Verified", "lat": 15.8175, "lng": 74.4882, "sceneX": 10, "sceneZ": -28},
    {"ulpin": "KA29BLG0000012", "ownerId": "demo_pgowner", "contactName": "Meenakshi Patil", "contactPhone": "9845000003", "title": "Mandoli Bypass Heritage House", "surveyNumber": "SY-611/P", "hissa": "2", "village": "Mandoli", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Mandoli Bypass", "pinCode": "590009", "landType": "House", "area": 1950, "areaUnit": "sq ft", "floors": 2, "price": 4600000, "status": "Verified", "lat": 15.8158, "lng": 74.4820, "sceneX": -20, "sceneZ": 28},
    {"ulpin": "KA29BLG0000013", "ownerId": "demo_landowner", "contactName": "Suresh Deshmukh", "contactPhone": "9845112201", "title": "Sulga Road Mango Orchard", "surveyNumber": "RS-221/P", "hissa": "4B", "village": "Sulga", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Sulga Road", "pinCode": "590009", "landType": "Agricultural", "area": 28000, "areaUnit": "sq ft", "floors": 1, "price": 2600000, "status": "Verified", "lat": 15.8096, "lng": 74.4854, "sceneX": -8, "sceneZ": 34},
    {"ulpin": "KA29BLG0000014", "ownerId": "demo_landowner", "contactName": "Vinayak Joshi", "contactPhone": "9845112202", "title": "Machhe Industrial Bypass Plot", "surveyNumber": "RS-90/D", "hissa": "1", "village": "Machhe", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Machhe Cross", "pinCode": "590014", "landType": "Commercial", "area": 2200, "areaUnit": "sq ft", "floors": 2, "price": 1800000, "status": "Verified", "lat": 15.8130, "lng": 74.4938, "sceneX": 34, "sceneZ": -6},
    {"ulpin": "KA29BLG0000015", "ownerId": "demo_student", "contactName": "Aarav Student", "contactPhone": "9845000001", "title": "Tilakwadi East Ancestral Plot", "surveyNumber": "CTS-99/S", "hissa": "3", "village": "Tilakwadi", "taluka": "Belagavi Urban", "hobli": "Belagavi Central", "district": "Belagavi", "locality": "Tilakwadi East", "pinCode": "590006", "landType": "Residential", "area": 1400, "areaUnit": "sq ft", "floors": 1, "price": 1500000, "status": "Verified", "lat": 15.8172, "lng": 74.4930, "sceneX": 32, "sceneZ": -24},
    {"ulpin": "KA29BLG0000016", "ownerId": "demo_landowner", "contactName": "Basavaraj Angadi", "contactPhone": "9845112203", "title": "Shahapur Weaver Colony Residence", "surveyNumber": "CTS-801/A", "hissa": "1A", "village": "Shahapur", "taluka": "Belagavi Urban", "hobli": "Belagavi Central", "district": "Belagavi", "locality": "Shahapur Main Road", "pinCode": "590003", "landType": "House", "area": 2300, "areaUnit": "sq ft", "floors": 3, "price": 5900000, "status": "Verified", "lat": 15.8380, "lng": 74.5140, "sceneX": 22, "sceneZ": -10},
    {"ulpin": "KA29BLG0000017", "ownerId": "demo_landowner", "contactName": "Kavita Deshpande", "contactPhone": "9845112204", "title": "Vadgaon Green Acres Farm", "surveyNumber": "RS-412/2", "hissa": "5", "village": "Vadgaon", "taluka": "Belagavi Rural", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Vadgaon Link Rd", "pinCode": "590005", "landType": "Agricultural", "area": 54450, "areaUnit": "sq ft", "floors": 1, "price": 4100000, "status": "Verified", "lat": 15.8290, "lng": 74.5190, "sceneX": -28, "sceneZ": 14},
    {"ulpin": "KA29BLG0000018", "ownerId": "demo_pgowner", "contactName": "Prakash Naik", "contactPhone": "9845112205", "title": "Camp Cantonment Heritage Villa", "surveyNumber": "CTS-152/B", "hissa": "2", "village": "Camp", "taluka": "Belagavi Urban", "hobli": "Belagavi North", "district": "Belagavi", "locality": "Camp Area", "pinCode": "590001", "landType": "House", "area": 3600, "areaUnit": "sq ft", "floors": 2, "price": 8900000, "status": "Verified", "lat": 15.8490, "lng": 74.5020, "sceneX": 16, "sceneZ": 18},
    {"ulpin": "KA29BLG0000019", "ownerId": "demo_landowner", "contactName": "Anand Savagaon", "contactPhone": "9845112206", "title": "Khasbagh Commercial Arcade Plot", "surveyNumber": "CTS-605/C", "hissa": "1", "village": "Khasbagh", "taluka": "Belagavi Urban", "hobli": "Belagavi South", "district": "Belagavi", "locality": "Khasbagh Bazaar", "pinCode": "590003", "landType": "Commercial", "area": 3100, "areaUnit": "sq ft", "floors": 3, "price": 6200000, "status": "Verified", "lat": 15.8340, "lng": 74.5210, "sceneX": -18, "sceneZ": -14},
    {"ulpin": "KA29BLG0000020", "ownerId": "demo_student", "contactName": "Aarav Student", "contactPhone": "9845000001", "title": "Bhagyanagar Duplex Family Home", "surveyNumber": "CTS-914/D", "hissa": "2C", "village": "Bhagyanagar", "taluka": "Belagavi Urban", "hobli": "Belagavi Central", "district": "Belagavi", "locality": "Bhagyanagar 2nd Cross", "pinCode": "590006", "landType": "House", "area": 2250, "areaUnit": "sq ft", "floors": 2, "price": 6400000, "status": "Verified", "lat": 15.8285, "lng": 74.4995, "sceneX": 12, "sceneZ": -26},
]

# 32 Student Accommodations: 4 distinct listings for EACH budget (1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000)
# Every single listing has a unique ownerName and unique ownerPhone!
SEED_HOUSING = [
    # --- BUDGET: Rs 1,500 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_08", "ownerId": "demo_pgowner", "ownerName": "Shankar Chougule", "ownerPhone": "9845201501", "title": "Green Garden Annex Room", "buildingType": "Independent Home", "type": "Room", "sharingType": "Triple", "rent": 1500, "floors": 1, "bedsAvailable": 3, "totalBeds": 6, "address": "Benakanahalli Approach, 700m from AITM", "locality": "Benakanahalli", "city": "Belagavi", "pinCode": "590009", "lat": 15.8105, "lng": 74.4860, "distanceKm": 0.70, "rating": 4.1, "facilities": ["Water", "Parking"], "verified": True},
    {"id": "house_13", "ownerId": "demo_pgowner", "ownerName": "Laxmi Biradar", "ownerPhone": "9845201502", "title": "Savagaon Student Budget Dorm", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Quad", "rent": 1500, "floors": 2, "bedsAvailable": 8, "totalBeds": 24, "address": "Lane 4, Savagaon Cross, Belagavi", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8122, "lng": 74.4851, "distanceKm": 0.48, "rating": 4.3, "facilities": ["WiFi", "Water", "CCTV"], "verified": True},
    {"id": "house_14", "ownerId": "demo_pgowner", "ownerName": "Rameshwar Gavade", "ownerPhone": "9845201503", "title": "Mandoli Shared Study Hall PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Triple", "rent": 1500, "floors": 2, "bedsAvailable": 4, "totalBeds": 12, "address": "Mandoli Main Road, Near Bus Stop", "locality": "Mandoli", "city": "Belagavi", "pinCode": "590009", "lat": 15.8161, "lng": 74.4844, "distanceKm": 0.65, "rating": 4.2, "facilities": ["WiFi", "Water", "Parking"], "verified": True},
    {"id": "house_15", "ownerId": "demo_pgowner", "ownerName": "Geeta Shirsat", "ownerPhone": "9845201504", "title": "Sulga Village Economy Room", "buildingType": "Independent Home", "type": "Room", "sharingType": "Double", "rent": 1500, "floors": 1, "bedsAvailable": 2, "totalBeds": 4, "address": "Sulga Cross, South Belagavi", "locality": "Sulga", "city": "Belagavi", "pinCode": "590009", "lat": 15.8098, "lng": 74.4884, "distanceKm": 0.85, "rating": 4.0, "facilities": ["Water", "CCTV", "Parking"], "verified": True},

    # --- BUDGET: Rs 2,000 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_05", "ownerId": "demo_pgowner", "ownerName": "Mahesh Desai", "ownerPhone": "9845202001", "title": "Campus Gate Solar PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Triple", "rent": 2000, "floors": 3, "bedsAvailable": 3, "totalBeds": 15, "address": "Lane 1, Savagaon Enclave, Belagavi", "locality": "Savagaon Enclave", "city": "Belagavi", "pinCode": "590009", "lat": 15.8118, "lng": 74.4888, "distanceKm": 0.42, "rating": 4.4, "facilities": ["WiFi", "Mess", "Water", "CCTV"], "verified": True},
    {"id": "house_07", "ownerId": "demo_pgowner", "ownerName": "Rajeshwari Kulkarni", "ownerPhone": "9845202002", "title": "Savagaon Courtyard Student Room", "buildingType": "Independent Home", "type": "Room", "sharingType": "Double", "rent": 2000, "floors": 2, "bedsAvailable": 3, "totalBeds": 6, "address": "2nd Cross, Savagaon Village", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8115, "lng": 74.4852, "distanceKm": 0.55, "rating": 4.3, "facilities": ["WiFi", "Water", "Parking"], "verified": True},
    {"id": "house_16", "ownerId": "demo_pgowner", "ownerName": "Deepak Halgekar", "ownerPhone": "9845202003", "title": "Angadi North Annex Hostel", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Triple", "rent": 2000, "floors": 3, "bedsAvailable": 7, "totalBeds": 30, "address": "Opposite AITM North Compound", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8147, "lng": 74.4867, "distanceKm": 0.28, "rating": 4.5, "facilities": ["WiFi", "Mess", "Water", "CCTV", "Laundry"], "verified": True},
    {"id": "house_17", "ownerId": "demo_pgowner", "ownerName": "Vanita Pawar", "ownerPhone": "9845202004", "title": "Udyambag Link Budget Stay", "buildingType": "Apartment", "type": "Room", "sharingType": "Triple", "rent": 2000, "floors": 3, "bedsAvailable": 5, "totalBeds": 12, "address": "Udyambag Link Cross, Belagavi", "locality": "Udyambag", "city": "Belagavi", "pinCode": "590008", "lat": 15.8154, "lng": 74.4922, "distanceKm": 0.78, "rating": 4.2, "facilities": ["WiFi", "Water", "Laundry", "Parking"], "verified": True},

    # --- BUDGET: Rs 2,500 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_01", "ownerId": "demo_pgowner", "ownerName": "Meenakshi Patil", "ownerPhone": "9845202501", "title": "Angadi Official Boys Hostel", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Triple", "rent": 2500, "floors": 5, "bedsAvailable": 14, "totalBeds": 60, "address": "Opposite Angadi Main Gate, Savagaon Rd", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8126, "lng": 74.4864, "distanceKm": 0.25, "rating": 4.7, "facilities": ["WiFi", "Mess", "CCTV", "Water", "Parking", "Laundry"], "verified": True},
    {"id": "house_04", "ownerId": "demo_pgowner", "ownerName": "Suresh Deshmukh", "ownerPhone": "9845202502", "title": "Savagaon Scholars Private PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Double", "rent": 2500, "floors": 3, "bedsAvailable": 5, "totalBeds": 18, "address": "Savagaon Road, 300m East of AITM", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8139, "lng": 74.4896, "distanceKm": 0.30, "rating": 4.8, "facilities": ["WiFi", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_09", "ownerId": "demo_pgowner", "ownerName": "Anand Gokhale", "ownerPhone": "9845202503", "title": "Tilakwadi Study Villa Room", "buildingType": "Independent Home", "type": "Room", "sharingType": "Double", "rent": 2500, "floors": 2, "bedsAvailable": 4, "totalBeds": 6, "address": "Mandoli Lane 3, 620m from AITM", "locality": "Mandoli", "city": "Belagavi", "pinCode": "590009", "lat": 15.8158, "lng": 74.4872, "distanceKm": 0.62, "rating": 4.6, "facilities": ["WiFi", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_18", "ownerId": "demo_pgowner", "ownerName": "Rohini Kadam", "ownerPhone": "9845202504", "title": "Student Comfort Ladies PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Double", "rent": 2500, "floors": 3, "bedsAvailable": 6, "totalBeds": 20, "address": "Forest Colony Cross, Savagaon Rd", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8132, "lng": 74.4859, "distanceKm": 0.35, "rating": 4.9, "facilities": ["WiFi", "Mess", "CCTV", "Water", "Laundry"], "verified": True},

    # --- BUDGET: Rs 3,000 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_02", "ownerId": "demo_pgowner", "ownerName": "Sunita Hegde", "ownerPhone": "9845203001", "title": "Lotus Official Girls Hostel", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Double", "rent": 3000, "floors": 4, "bedsAvailable": 6, "totalBeds": 48, "address": "Mandoli Cross, 380m from AITM", "locality": "Mandoli Cross", "city": "Belagavi", "pinCode": "590009", "lat": 15.8152, "lng": 74.4856, "distanceKm": 0.38, "rating": 4.8, "facilities": ["WiFi", "Mess", "CCTV", "Water", "Laundry"], "verified": True},
    {"id": "house_19", "ownerId": "demo_pgowner", "ownerName": "Nitin Suryavanshi", "ownerPhone": "9845203002", "title": "Savagaon Horizon PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Double", "rent": 3000, "floors": 3, "bedsAvailable": 4, "totalBeds": 16, "address": "Savagaon Main Street, Belagavi", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8141, "lng": 74.4901, "distanceKm": 0.40, "rating": 4.6, "facilities": ["WiFi", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_20", "ownerId": "demo_pgowner", "ownerName": "Padmini Bhat", "ownerPhone": "9845203003", "title": "Hindwadi Quiet Single Room", "buildingType": "Independent Home", "type": "Room", "sharingType": "Single", "rent": 3000, "floors": 2, "bedsAvailable": 2, "totalBeds": 4, "address": "2nd Cross, Hindwadi, Belagavi", "locality": "Hindwadi", "city": "Belagavi", "pinCode": "590011", "lat": 15.8169, "lng": 74.4908, "distanceKm": 0.72, "rating": 4.5, "facilities": ["WiFi", "Water", "Parking", "CCTV"], "verified": True},
    {"id": "house_21", "ownerId": "demo_pgowner", "ownerName": "Ashok Tendulkar", "ownerPhone": "9845203004", "title": "Belagavi Tech Residency Flats", "buildingType": "Apartment", "type": "PG", "sharingType": "Double", "rent": 3000, "floors": 4, "bedsAvailable": 5, "totalBeds": 20, "address": "Udyambag Circle, Belagavi", "locality": "Udyambag", "city": "Belagavi", "pinCode": "590008", "lat": 15.8136, "lng": 74.4925, "distanceKm": 0.68, "rating": 4.4, "facilities": ["WiFi", "Mess", "Water", "Parking", "Laundry"], "verified": True},

    # --- BUDGET: Rs 3,500 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_03", "ownerId": "demo_pgowner", "ownerName": "Vikramaditya Rao", "ownerPhone": "9845203501", "title": "Elite Engineers Hostel Block", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Double", "rent": 3500, "floors": 5, "bedsAvailable": 4, "totalBeds": 40, "address": "Angadi Campus Link Road", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8146, "lng": 74.4902, "distanceKm": 0.45, "rating": 4.7, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_11", "ownerId": "demo_pgowner", "ownerName": "Shruti Kamble", "ownerPhone": "9845203502", "title": "Apex Vista Student Apartments", "buildingType": "Apartment", "type": "Room", "sharingType": "Double", "rent": 3500, "floors": 6, "bedsAvailable": 3, "totalBeds": 24, "address": "Udyambag Link Circle, Belagavi", "locality": "Udyambag", "city": "Belagavi", "pinCode": "590008", "lat": 15.8148, "lng": 74.4932, "distanceKm": 0.85, "rating": 4.7, "facilities": ["WiFi", "AC", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_22", "ownerId": "demo_pgowner", "ownerName": "Ganesh Shetti", "ownerPhone": "9845203503", "title": "Savagaon Executive Twin PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Double", "rent": 3500, "floors": 3, "bedsAvailable": 3, "totalBeds": 14, "address": "Near AITM Library Road, Savagaon", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8128, "lng": 74.4876, "distanceKm": 0.22, "rating": 4.8, "facilities": ["WiFi", "Mess", "Laundry", "CCTV", "Water"], "verified": True},
    {"id": "house_23", "ownerId": "demo_pgowner", "ownerName": "Nandini Phadke", "ownerPhone": "9845203504", "title": "Tilakwadi Private Study Suite", "buildingType": "Independent Home", "type": "Room", "sharingType": "Single", "rent": 3500, "floors": 2, "bedsAvailable": 2, "totalBeds": 4, "address": "4th Cross, Tilakwadi, Belagavi", "locality": "Tilakwadi", "city": "Belagavi", "pinCode": "590006", "lat": 15.8170, "lng": 74.4915, "distanceKm": 0.88, "rating": 4.6, "facilities": ["WiFi", "AC", "Water", "Parking", "CCTV"], "verified": True},

    # --- BUDGET: Rs 4,000 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_06", "ownerId": "demo_pgowner", "ownerName": "Manjunath Swamy", "ownerPhone": "9845204001", "title": "Udyambag Metro Executive PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Single", "rent": 4000, "floors": 3, "bedsAvailable": 3, "totalBeds": 12, "address": "Udyambag Turn, Belagavi", "locality": "Udyambag", "city": "Belagavi", "pinCode": "590008", "lat": 15.8165, "lng": 74.4918, "distanceKm": 0.95, "rating": 4.6, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_24", "ownerId": "demo_pgowner", "ownerName": "Kiran Malashetti", "ownerPhone": "9845204002", "title": "AITM Premier AC Hostel Wing", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Single", "rent": 4000, "floors": 4, "bedsAvailable": 5, "totalBeds": 32, "address": "Savagaon Campus Avenue, Belagavi", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8131, "lng": 74.4891, "distanceKm": 0.28, "rating": 4.8, "facilities": ["WiFi", "AC", "Mess", "CCTV", "Water", "Laundry"], "verified": True},
    {"id": "house_25", "ownerId": "demo_pgowner", "ownerName": "Sujata Vernekar", "ownerPhone": "9845204003", "title": "Mandoli Comfort Private Studio", "buildingType": "Independent Home", "type": "Room", "sharingType": "Single", "rent": 4000, "floors": 2, "bedsAvailable": 2, "totalBeds": 5, "address": "Mandoli Enclave, Belagavi", "locality": "Mandoli", "city": "Belagavi", "pinCode": "590009", "lat": 15.8154, "lng": 74.4848, "distanceKm": 0.52, "rating": 4.7, "facilities": ["WiFi", "AC", "Laundry", "Water", "Parking"], "verified": True},
    {"id": "house_26", "ownerId": "demo_pgowner", "ownerName": "Harish Chavan", "ownerPhone": "9845204004", "title": "Bhagyanagar Scholars Flats", "buildingType": "Apartment", "type": "PG", "sharingType": "Single", "rent": 4000, "floors": 5, "bedsAvailable": 4, "totalBeds": 20, "address": "Bhagyanagar 1st Cross, Belagavi", "locality": "Bhagyanagar", "city": "Belagavi", "pinCode": "590006", "lat": 15.8178, "lng": 74.4895, "distanceKm": 0.80, "rating": 4.5, "facilities": ["WiFi", "Mess", "CCTV", "Water", "Parking"], "verified": True},

    # --- BUDGET: Rs 4,500 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_12", "ownerId": "demo_pgowner", "ownerName": "Pallavi Nadkarni", "ownerPhone": "9845204501", "title": "Emerald Crest Flats", "buildingType": "Apartment", "type": "PG", "sharingType": "Single", "rent": 4500, "floors": 8, "bedsAvailable": 4, "totalBeds": 32, "address": "Tilakwadi South Avenue, Belagavi", "locality": "Tilakwadi", "city": "Belagavi", "pinCode": "590006", "lat": 15.8174, "lng": 74.4910, "distanceKm": 1.15, "rating": 4.8, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water"], "verified": True},
    {"id": "house_27", "ownerId": "demo_pgowner", "ownerName": "Sanjay Mudhol", "ownerPhone": "9845204502", "title": "Savagaon Platinum AC PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Single", "rent": 4500, "floors": 4, "bedsAvailable": 3, "totalBeds": 16, "address": "Savagaon Circle, 350m from AITM", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8143, "lng": 74.4871, "distanceKm": 0.35, "rating": 4.9, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_28", "ownerId": "demo_pgowner", "ownerName": "Usha Angolkar", "ownerPhone": "9845204503", "title": "Scholars Suites Girls Hostel", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Single", "rent": 4500, "floors": 4, "bedsAvailable": 4, "totalBeds": 28, "address": "Near AITM East Gate, Belagavi", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8136, "lng": 74.4908, "distanceKm": 0.42, "rating": 4.8, "facilities": ["WiFi", "AC", "Mess", "CCTV", "Water", "Laundry"], "verified": True},
    {"id": "house_29", "ownerId": "demo_pgowner", "ownerName": "Vivek Shirodkar", "ownerPhone": "9845204504", "title": "Tilakwadi Luxury Studio Room", "buildingType": "Independent Home", "type": "Room", "sharingType": "Single", "rent": 4500, "floors": 2, "bedsAvailable": 2, "totalBeds": 3, "address": "5th Cross, Tilakwadi, Belagavi", "locality": "Tilakwadi", "city": "Belagavi", "pinCode": "590006", "lat": 15.8181, "lng": 74.4921, "distanceKm": 1.05, "rating": 4.7, "facilities": ["WiFi", "AC", "Laundry", "Water", "Parking", "CCTV"], "verified": True},

    # --- BUDGET: Rs 5,000 / mo (4 rooms/PGs/hostels) ---
    {"id": "house_10", "ownerId": "demo_pgowner", "ownerName": "Prashant Belgaumkar", "ownerPhone": "9845205001", "title": "Skyline Student Towers", "buildingType": "Apartment", "type": "PG", "sharingType": "Single", "rent": 5000, "floors": 7, "bedsAvailable": 8, "totalBeds": 36, "address": "Savagaon High Street, Belagavi", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8164, "lng": 74.4892, "distanceKm": 0.50, "rating": 4.9, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_30", "ownerId": "demo_pgowner", "ownerName": "Medha Parulekar", "ownerPhone": "9845205002", "title": "AITM Grand Executive Hostel", "buildingType": "College Hostel", "type": "Hostel", "sharingType": "Single", "rent": 5000, "floors": 5, "bedsAvailable": 6, "totalBeds": 30, "address": "Savagaon Main Road, Opp AITM", "locality": "Savagaon Road", "city": "Belagavi", "pinCode": "590009", "lat": 15.8124, "lng": 74.4882, "distanceKm": 0.24, "rating": 4.9, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_31", "ownerId": "demo_pgowner", "ownerName": "Nikhil Khot", "ownerPhone": "9845205003", "title": "Royal Crest Private PG", "buildingType": "Private PG", "type": "PG", "sharingType": "Single", "rent": 5000, "floors": 4, "bedsAvailable": 4, "totalBeds": 18, "address": "Hindwadi Main Circle, Belagavi", "locality": "Hindwadi", "city": "Belagavi", "pinCode": "590011", "lat": 15.8167, "lng": 74.4929, "distanceKm": 0.90, "rating": 4.8, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
    {"id": "house_32", "ownerId": "demo_pgowner", "ownerName": "Shobha Sawant", "ownerPhone": "9845205004", "title": "Savagaon Heritage Private Suite", "buildingType": "Independent Home", "type": "Room", "sharingType": "Single", "rent": 5000, "floors": 2, "bedsAvailable": 2, "totalBeds": 4, "address": "1st Cross, Savagaon Enclave", "locality": "Savagaon Enclave", "city": "Belagavi", "pinCode": "590009", "lat": 15.8140, "lng": 74.4855, "distanceKm": 0.45, "rating": 4.8, "facilities": ["WiFi", "AC", "Mess", "Laundry", "CCTV", "Water", "Parking"], "verified": True},
]

# Separate Property Sale Listings across Karnataka (NO ULPIN shown or required in the Selling Marketplace)
SEED_SALE_LISTINGS = [
    {"id": "sale_01", "sellerId": "demo_landowner", "sellerName": "Rajesh Kulkarni", "sellerPhone": "9845000002", "title": "Whitefield ITPL Corner Residential Villa Plot", "propertyType": "Land", "landType": "Residential", "askingPrice": 4850000, "area": 2400, "areaUnit": "sq ft", "floors": 1, "district": "Bengaluru", "city": "Bengaluru", "address": "ITPL Main Road, Whitefield", "pinCode": "560066", "lat": 12.9698, "lng": 77.7499, "description": "Clear-title corner residential plot in Whitefield with 40ft asphalt road, BESCOM power & Cauvery water line.", "status": "Active"},
    {"id": "sale_02", "sellerId": "demo_landowner", "sellerName": "Suresh Deshmukh", "sellerPhone": "9845112201", "title": "Vijayanagara Commercial Complex Site", "propertyType": "Land", "landType": "Commercial", "askingPrice": 6200000, "area": 3200, "areaUnit": "sq ft", "floors": 2, "district": "Mysuru", "city": "Mysuru", "address": "Vijayanagara 2nd Stage Ring Road", "pinCode": "570017", "lat": 12.3264, "lng": 76.6152, "description": "Prime MUDA-approved commercial corner plot ideal for retail plaza, showroom, or office complex.", "status": "Active"},
    {"id": "sale_03", "sellerId": "demo_landowner", "sellerName": "Basavaraj Patil", "sellerPhone": "9845112203", "title": "Vidyanagar 2-Storey Modern Duplex Villa", "propertyType": "House", "landType": "House", "askingPrice": 7400000, "area": 2200, "areaUnit": "sq ft", "floors": 2, "district": "Dharwad", "city": "Hubballi", "address": "Gokul Road, Vidyanagar, Hubballi", "pinCode": "580021", "lat": 15.3647, "lng": 75.1240, "description": "Newly built 4BHK modern duplex villa with solar water heater, terrace garden, and covered car parking.", "status": "Active"},
    {"id": "sale_04", "sellerId": "demo_landowner", "sellerName": "Kavita Shetty", "sellerPhone": "9845112204", "title": "Kadri Hills NA Residential Layout Plot", "propertyType": "Land", "landType": "Residential", "askingPrice": 3150000, "area": 2000, "areaUnit": "sq ft", "floors": 1, "district": "Dakshina Kannada", "city": "Mangaluru", "address": "Bejai-Kadri Main Road, Mangaluru", "pinCode": "575004", "lat": 12.8856, "lng": 74.8428, "description": "Elevated coastal residential layout plot near Kadri Park with boundary compound and gated entry.", "status": "Active"},
    {"id": "sale_05", "sellerId": "demo_pgowner", "sellerName": "Meenakshi Hegde", "sellerPhone": "9845000003", "title": "Gopala 3-Floor Executive Apartment Building", "propertyType": "House", "landType": "House", "askingPrice": 8500000, "area": 3800, "areaUnit": "sq ft", "floors": 3, "district": "Shivamogga", "city": "Shivamogga", "address": "Gopala Gowda Extension, 100ft Road", "pinCode": "577205", "lat": 13.9299, "lng": 75.5681, "description": "Ready 3-storey residential building with rooftop solar array, rainwater harvesting, and parking bay.", "status": "Active"},
    {"id": "sale_06", "sellerId": "demo_landowner", "sellerName": "Vinayak Pai", "sellerPhone": "9845112202", "title": "Manipal Green Orchard & Farmhouse Land", "propertyType": "Land", "landType": "Agricultural", "askingPrice": 3600000, "area": 43560, "areaUnit": "sq ft", "floors": 1, "district": "Udupi", "city": "Udupi", "address": "End Point Road, Manipal-Udupi", "pinCode": "576104", "lat": 13.3525, "lng": 74.7868, "description": "1-acre fertile green orchard & farmhouse parcel with borewell irrigation, farm cottage, and approach road.", "status": "Active"},
]


def _enrich_parcel(item: dict, now: str) -> dict:
    ulpin = item["ulpin"]
    idx_num = ulpin[-4:]
    sig_hash = hashlib.sha256(f"{ulpin}:{item['surveyNumber']}:{item['contactName']}".encode()).hexdigest()[:16].upper()
    return {
        **item,
        "certificateNo": f"KA-BGM-ULPIN-2026-{idx_num}",
        "khataNumber": f"KH-{int(idx_num) + 100}",
        "rtcYear": "2025-2026",
        "digitalSignatureHash": f"SHA256:{sig_hash}",
        "boundaries": {
            "north": "20ft Municipal Approach Road",
            "south": f"Survey {item['surveyNumber']} Sub-Plot",
            "east": "Demarcated Stone Boundary",
            "west": f"{item.get('locality', 'Belagavi')} Lane",
        },
        "address": item["locality"],
        "city": item["district"],
        "propertyType": "House" if item["landType"] == "House" else "Land",
        "sellerId": item["ownerId"],
        "sellerEmail": next((u["email"] for u in DEMO_USERS if u["uid"] == item["ownerId"]), "landowner@3dulpin.in"),
        "description": f"Digitized {item['landType']} parcel ({item['area']} {item['areaUnit']}) in {item['village']}, {item['taluka']}.",
        "verified": True,
        "isDemo": True,
        "photos": [],
        "documents": [f"/api/lands/{ulpin}/pdf"],
        "ownerHistory": [
            {
                "ownerName": f"Prior Holder ({item['surveyNumber']})",
                "transferType": "Registered Sale Deed",
                "date": "2020-05-12",
                "status": "Transferred",
            },
            {
                "ownerName": item["contactName"],
                "transferType": "Current Registered Holder",
                "date": now,
                "status": "Verified",
            },
        ],
        "createdAt": now,
    }


def _default_housing_photo(item: dict, slot_idx: int = 0) -> str:
    """Return a room-interior-only image matched to budget without repeating within a 4-room budget tier."""
    rent = float(item.get("rent", 0) or 0)

    if rent <= 1500:
        pool = [
            "/static/images/housing/room_simple_budget.jpg",
            "/static/images/housing/hostel_dorm.jpg",
            "/static/images/housing/room_single.jpg",
            "/static/images/housing/room_shared.jpg",
        ]
    elif rent <= 2000:
        pool = [
            "/static/images/housing/room_shared.jpg",
            "/static/images/housing/room_simple_budget.jpg",
            "/static/images/housing/hostel_dorm.jpg",
            "/static/images/housing/room_single.jpg",
        ]
    elif rent <= 3000:
        pool = [
            "/static/images/housing/room_mid_pg.jpg",
            "/static/images/housing/room_single.jpg",
            "/static/images/housing/room_shared.jpg",
            "/static/images/housing/hostel_dorm.jpg",
        ]
    elif rent <= 3500:
        pool = [
            "/static/images/housing/room_ac_studio.jpg",
            "/static/images/housing/room_mid_pg.jpg",
            "/static/images/housing/room_high_ac.jpg",
            "/static/images/housing/room_single.jpg",
        ]
    elif rent <= 4500:
        pool = [
            "/static/images/housing/room_modern_ac_desk.jpg",
            "/static/images/housing/room_high_ac.jpg",
            "/static/images/housing/room_ac_studio.jpg",
            "/static/images/housing/room_luxury_suite.jpg",
        ]
    else:
        pool = [
            "/static/images/housing/room_luxury_suite.jpg",
            "/static/images/housing/room_modern_ac_desk.jpg",
            "/static/images/housing/room_high_ac.jpg",
            "/static/images/housing/room_ac_studio.jpg",
        ]
    return pool[slot_idx % len(pool)]


def _room_interior_features(item: dict) -> list[str]:
    """List physical in-room features matched to budget tier, rating, and facilities."""
    rent = float(item.get("rent", 0) or 0)
    rating = float(item.get("rating", 4.2) or 4.2)
    facs = {str(f).lower() for f in (item.get("facilities") or [])}
    sharing = str(item.get("sharingType") or "Shared")

    if rent <= 2000:
        feats = [f"{sharing} Metal Bed Frame", "Basic Study Table & Chair", "Ceiling Fan"]
        if "wifi" in facs:
            feats.append("Shared Wi-Fi Access")
        return feats

    if rent <= 3500:
        feats = [f"{sharing} Wooden Bed(s)", "Study Desk & Bookshelf", "Steel Almirah Wardrobe"]
        if "ac" in facs:
            feats.append("Split AC Unit")
        elif "wifi" in facs:
            feats.append("In-Room Wi-Fi Router")
        return feats

    feats = ["Split AC Unit" if "ac" in facs else "High-Speed Ceiling Fan", "Executive Study Desk & Lamp", "Modern Full Wardrobe"]
    if rating >= 4.8 or rent >= 5000:
        feats.append("Private Lounge Chair & Balcony Glass")
    else:
        feats.append("Attached Bathroom Access")
    return feats


def ensure_seed_data(db) -> None:
    """Seed demo data only when explicitly enabled (never seeds default Admin passwords in production)."""
    global _seeded_once
    if _seeded_once:
        return

    if not Config.ENABLE_DEMO_SEED:
        _seeded_once = True
        return

    now = utc_now_iso()
    use_local_auth = not is_supabase_ready()

    # 1. Seed Demo Users (never seed default admin@3dulpin.in/password123 in production or Supabase mode)
    existing_users = {s.id for s in db.collection("users").stream()}
    user_batch = {}
    for u in DEMO_USERS:
        if u.get("role") == "Admin" and (Config.IS_PRODUCTION or not use_local_auth):
            continue
        if use_local_auth:
            upsert_seeded_local_account(u["uid"], u["email"], u["password"], u["name"], u["role"])
        if u["uid"] not in existing_users:
            user_batch[u["uid"]] = {
                "uid": u["uid"],
                "name": u["name"],
                "email": u["email"],
                "role": u["role"],
                "phone": u["phone"],
                "city": u["city"],
                "pinCode": u["pinCode"],
                "savedIds": [],
                "isDemo": True,
                "createdAt": now,
                "updatedAt": now,
            }
    if user_batch:
        col = db.collection("users")
        if hasattr(col, "bulk_set"):
            col.bulk_set(user_batch)
        else:
            for k, v in user_batch.items():
                col.document(k).set(v)

    for s in db.collection("users").stream():
        d = s.to_dict() or {}
        raw_role = str(d.get("role", ""))
        if s.id == "demo_admin" and raw_role != "Admin":
            s.reference.update({"role": "Admin"})
        elif raw_role in ("Buyer/Student", "Buyer"):
            s.reference.update({"role": "Student"})
        elif raw_role == "Seller":
            s.reference.update({"role": "Land Owner"})

    # 2. Seed / Top-up all 20 Digital ULPIN Land Records
    existing_lands = {s.id: (s.to_dict() or {}) for s in db.collection("lands").stream()}
    land_batch = {}
    hist_batch = {}
    doc_batch = {}

    for idx, item in enumerate(SEED_PARCELS, start=1):
        ulpin = item["ulpin"]
        existing = existing_lands.get(ulpin)
        if not existing or not existing.get("certificateNo"):
            parcel = _enrich_parcel(item, now)
            if existing and existing.get("ownerId") not in ("demo_seller", "demo_buyer"):
                parcel["ownerId"] = existing.get("ownerId", parcel["ownerId"])
            land_batch[ulpin] = parcel
            doc_batch[f"doc_{idx:02d}"] = {
                "ulpin": ulpin,
                "docType": "Digital Land Certificate (Demo)",
                "fileName": f"{ulpin}_certificate.pdf",
                "fileUrl": f"/api/lands/{ulpin}/pdf",
                "uploadedBy": parcel["ownerId"],
                "createdAt": now,
            }
            hist_batch[f"hist_{idx:02d}_1"] = {
                "ulpin": ulpin,
                "fromName": "State Land Registry",
                "toName": item["contactName"],
                "transferType": "Digital ULPIN Registration",
                "price": item["price"],
                "recordedAt": now,
            }

    if land_batch:
        for col_name, batch in [
            ("lands", land_batch),
            ("land_documents", doc_batch),
            ("ownership_history", hist_batch),
        ]:
            col = db.collection(col_name)
            if hasattr(col, "bulk_set"):
                col.bulk_set(batch)
            else:
                for k, v in batch.items():
                    col.document(k).set(v)

    # 3. Seed Separate Property Sale Listings across Karnataka (NO ULPIN in sale marketplace)
    existing_sales = {s.id: (s.to_dict() or {}) for s in db.collection("sale_listings").stream()}
    sale_batch = {}
    for s_item in SEED_SALE_LISTINGS:
        doc_id = s_item["id"]
        existing = existing_sales.get(doc_id)
        needs_location_refresh = bool(
            existing
            and existing.get("isDemo")
            and (
                "Belagavi" in str(existing.get("city", ""))
                or "AITM" in str(existing.get("address", ""))
                or "Angadi" in str(existing.get("title", ""))
            )
        )
        if not existing or needs_location_refresh:
            doc = dict(s_item)
            doc.pop("id")
            doc["isDemo"] = True
            doc["photos"] = existing.get("photos", []) if existing else []
            doc["createdAt"] = existing.get("createdAt", now) if existing else now
            sale_batch[doc_id] = doc
    if sale_batch:
        s_col = db.collection("sale_listings")
        if hasattr(s_col, "bulk_set"):
            s_col.bulk_set(sale_batch)
        else:
            for k, v in sale_batch.items():
                s_col.document(k).set(v)

    # 4. Seed / Top-up all 32 Housing Listings (4 per budget tier, unique owners & room-interior photos)
    existing_housing = {s.id: (s.to_dict() or {}) for s in db.collection("accommodations").stream()}
    acc_batch = {}
    budget_slot_counter = {}
    for item in SEED_HOUSING:
        doc_id = item["id"]
        rent_key = int(item.get("rent", 0))
        slot_idx = budget_slot_counter.get(rent_key, 0)
        budget_slot_counter[rent_key] = slot_idx + 1

        existing = existing_housing.get(doc_id)
        if not existing or existing.get("isDemo"):
            doc = dict(item)
            doc.pop("id")
            doc["ownerEmail"] = f"{doc_id}@3dulpin.in"
            doc["status"] = "Full" if doc["bedsAvailable"] == 0 else "Active"
            doc["noOfflineDeposit"] = True
            doc["noBroker"] = True
            doc["isDemo"] = True
            doc["roomInteriorFeatures"] = _room_interior_features(item)
            doc["photos"] = [_default_housing_photo(item, slot_idx)]
            doc["createdAt"] = existing.get("createdAt", now) if existing else now
            acc_batch[doc_id] = doc

    if acc_batch:
        acc_col = db.collection("accommodations")
        if hasattr(acc_col, "bulk_set"):
            acc_col.bulk_set(acc_batch)
        else:
            for k, v in acc_batch.items():
                acc_col.document(k).set(v)

    _seeded_once = True
