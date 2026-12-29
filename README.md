# 3Dulpin — Verified Digital Land Records & 3D Student Housing

**3Dulpin** is a full-stack SaaS platform solving two real-world trust problems in one place:
1. **Verified Digital Land Records**: Direct seller-to-buyer land & house listings with survey numbers, ownership history chains, document uploads, instant ReportLab PDF certificates, and zero brokers.
2. **3D Student Housing (Rooms, PGs & Hostels)**: Interactive 3D building & cutaway room inspection (Three.js), 3D extruded maps (Mapbox GL JS / MapLibre 3D), an explainable AI Ranking engine (`Best Match #1, #2, #3`), and Razorpay Test Mode booking with zero offline deposits and instant PDF receipts.

---

## Full Folder Structure

```text
MINI PROJECT/
├── .env.example                  # Environment variable template
├── .gitignore                    # Ignores .env, serviceAccountKey.json, venv
├── README.md                     # Setup & run guide
├── requirements.txt              # Python dependencies
├── app.py                        # Flask application entry point
├── config.py                     # Secure environment config loader
├── services/
│   ├── __init__.py
│   ├── firebase_service.py       # Firebase Admin SDK init, @require_auth, Firestore helpers
│   ├── ai_ranking_service.py     # Explainable AI Ranking & Haversine distance scoring
│   ├── pdf_service.py            # ReportLab PDF generators (Land Records & Booking Receipts)
│   └── payment_service.py        # Razorpay Test Mode order creation & HMAC verification
├── routes/
│   ├── __init__.py
│   ├── auth_routes.py            # /api/auth/profile
│   ├── land_routes.py            # /api/lands, inquiries, /pdf
│   ├── housing_routes.py         # /api/housing (search + AI ranking + create)
│   ├── booking_routes.py         # /api/bookings, /api/payments/create-order, /verify, /receipt
│   └── dashboard_routes.py       # /api/dashboard/summary, /api/saved/toggle, /api/notifications
├── templates/
│   ├── index.html                # Splash/Landing -> 3D Login & Register (Role picker)
│   └── dashboard.html            # Authenticated SaaS Dashboard & 3D Modals
└── static/
    ├── css/
    │   └── styles.css            # Design system (Navy/Teal/Indigo, Light/Dark modes, 8px grid)
    └── js/
        ├── firebase-client.js    # Firebase Auth (Email + Google) & Storage uploads
        ├── api-client.js         # Bearer token fetch wrapper & PDF downloader
        ├── three-login.js        # Animated 3D city/pins login backdrop + card tilt
        ├── three-building.js     # Interactive 3D Building, Room, PG, Hostel & Angadi Demo viewer
        ├── map-3d.js             # 3D Mapbox/MapLibre extruded map, GPS radius & Angadi College Demo
        ├── auth-page.js          # Splash -> Login/Register controller
        └── dashboard.js          # Dashboard SPA controller
```

---

## Step 1: Firebase Setup

1. Open [Firebase Console](https://console.firebase.google.com/) and create a new project (e.g. `3dulpin-app`).
2. **Enable Authentication**:
   - Go to **Build → Authentication → Sign-in method**.
   - Enable **Email/Password**.
   - Enable **Google** (select a support email and save).
3. **Create Firestore Database**:
   - Go to **Build → Firestore Database → Create database**.
   - Start in **Production mode** (recommended) and pick your closest region (e.g., `asia-south1`).
   - Since Flask Admin SDK handles all Firestore reads/writes using `serviceAccountKey.json`, you can lock down direct browser Firestore access in Rules:
     ```javascript
     rules_version = '2';
     service cloud.firestore {
       match /databases/{database}/documents {
         match /{document=**} {
           allow read, write: if false;
         }
       }
     }
     ```
4. **Enable Firebase Storage** (for Land photos/docs & Room/PG/Hostel photos):
   - Go to **Build → Storage → Get started**.
   - Update Storage Rules to allow authenticated users to upload & read property media:
     ```javascript
     rules_version = '2';
     service firebase.storage {
       match /b/{bucket}/o {
         match /{folder}/{userId}/{allPaths=**} {
           allow read: if request.auth != null;
           allow write: if request.auth != null && request.auth.uid == userId;
         }
       }
     }
     ```
5. **Get Web App Config**:
   - Go to **Project Settings (gear icon) → Your apps → Add app (`</>` Web)**.
   - Copy `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, and `appId` into `.env`.
6. **Download Service Account Key (Backend Admin SDK)**:
   - Go to **Project Settings → Service accounts → Generate new private key**.
   - Save the downloaded JSON file as `serviceAccountKey.json` in the project root (`MINI PROJECT/serviceAccountKey.json`).

---

## Step 2: Razorpay Test Mode & 3D Map Keys

1. **Razorpay Test Keys**:
   - Sign in to [Razorpay Dashboard](https://dashboard.razorpay.com/), switch to **Test Mode**, go to **Account & Settings → API Keys**, and generate a Test Key pair (`rzp_test_...`).
   - Add `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` to `.env`.
2. **Mapbox GL JS Token (Optional)**:
   - Paste your token into `MAPBOX_ACCESS_TOKEN` in `.env` to use Mapbox 3D Standard maps.
   - If left blank, **3Dulpin** automatically uses **MapLibre GL JS + OpenFreeMap** with full 3D extruded buildings and the **Angadi College 3D Campus Demo** out of the box.

---

## Step 3: Install & Run Locally

### Windows (PowerShell)
```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Edit .env with your Firebase & Razorpay keys, and place serviceAccountKey.json in the root folder
python app.py
```

### macOS / Linux
```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env with your Firebase & Razorpay keys, and place serviceAccountKey.json in the root folder
python3 app.py
```

Open your browser at **http://localhost:5000**.

---

## Key Features Included

- **Strict Auth Flow**: Splash/Landing → Login or Register (`Student`, `Seller`, `Buyer`, `Owner`) → Dashboard. Unauthenticated requests cannot access the dashboard or `/api/*` endpoints.
- **Interactive 3D Building, Room, PG & Hostel Viewer**: Every land record, house, room, PG, hostel, and the Angadi College Demo can be inspected in 3D exterior and cutaway interior room mode (rendering active facilities like AC, Wi-Fi, Food, Laundry, Security, and Parking).
- **AI Ranking Engine**: Scores student housing on facilities (`45%`), budget fit (`25%`), distance (`15%`), and rating (`15%`) with `Best Match #1/#2/#3` badges and explainable match reasons.
- **Real Data Only + Single Campus Demo**: Zero fake property listings in Firestore; includes the single clearly labeled **DEMO** 3D footprint showcase of **Angadi College** (`145,000 sq ft`, `4 Floors`).
- **ReportLab PDFs**: Instant downloadable **Digital Land Record** PDFs and **Booking Payment Receipt** PDFs.
