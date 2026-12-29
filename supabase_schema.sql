-- =============================================================================
-- 3DULPIN - Finalized Supabase PostgreSQL Schema (Step 1)
-- Target Region: Mumbai (ap-south-1) | PostgreSQL 15+ / Supabase SQL Editor
--
-- Features:
--   * Normalized UUID primary/foreign keys linked to auth.users(id)
--   * Complete coverage for all 3DULPIN routes (Vault, Buy/Sell, PG/Hostel/Room,
--     Bookings, Razorpay Payments, Offers, Transfers, Reviews, Complaints, Logs)
--   * Separate ULPIN Land Vault (private) vs Direct Buy/Sell (no ULPIN column)
--   * Auth signup trigger (blocks public Admin escalation)
--   * Privilege-protection triggers (prevents self-approval & role tampering)
--   * Atomic housing booking RPC (prevents bed double-booking race conditions)
--   * Strict Row Level Security (RLS) on every table
--   * Dual Storage buckets: 3dulpin-media (public) & 3dulpin-documents (private)
--
-- Safe & idempotent to run in: Supabase Dashboard -> SQL Editor -> New Query.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- 1. USER ROLES
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.user_roles (
  id SMALLSERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT ''
);

INSERT INTO public.user_roles (code, name, description) VALUES
  ('ADMIN', 'Admin', 'Platform administrator with moderation, verification, and audit access'),
  ('LANDOWNER', 'Land Owner', 'ULPIN land vault holder and direct property seller'),
  ('PG_OWNER', 'PG Owner', 'Student PG, room, and hostel accommodation operator'),
  ('STUDENT', 'Student', 'Student tenant and direct property buyer')
ON CONFLICT (code) DO NOTHING;

-- =============================================================================
-- 2. USERS (1:1 profile linked to Supabase auth.users)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT 'User',
  phone TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  pin_code TEXT NOT NULL DEFAULT '',
  role_id SMALLINT NOT NULL REFERENCES public.user_roles(id),
  role_name TEXT NOT NULL DEFAULT 'Student'
    CHECK (role_name IN ('Student', 'Land Owner', 'PG Owner', 'Admin')),
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  blocked_reason TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  saved_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  saved_types JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role_name ON public.users (role_name);
CREATE INDEX IF NOT EXISTS idx_users_is_blocked ON public.users (is_blocked);

-- =============================================================================
-- 3. LAND LISTINGS (Private Digital ULPIN Land Vault)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.land_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ulpin CHAR(14) NOT NULL UNIQUE CHECK (ulpin ~ '^[A-Z0-9]{14}$'),
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  linked_uids UUID[] NOT NULL DEFAULT '{}',
  title TEXT NOT NULL,
  property_type TEXT NOT NULL DEFAULT 'Land' CHECK (property_type IN ('Land', 'House')),
  land_type TEXT NOT NULL DEFAULT 'Residential'
    CHECK (land_type IN ('Residential', 'Agricultural', 'Commercial', 'House', 'Land')),
  survey_number TEXT NOT NULL DEFAULT '',
  hissa TEXT NOT NULL DEFAULT '',
  khata_number TEXT NOT NULL DEFAULT '',
  certificate_no TEXT NOT NULL DEFAULT '',
  rtc_year TEXT NOT NULL DEFAULT '',
  village TEXT NOT NULL DEFAULT '',
  taluka TEXT NOT NULL DEFAULT '',
  hobli TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  locality TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  pin_code TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  scene_x DOUBLE PRECISION,
  scene_z DOUBLE PRECISION,
  boundaries JSONB NOT NULL DEFAULT '{}'::jsonb,
  area NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (area >= 0),
  area_unit TEXT NOT NULL DEFAULT 'sq ft',
  floors INTEGER NOT NULL DEFAULT 1 CHECK (floors >= 1),
  price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  contact_name TEXT NOT NULL DEFAULT '',
  contact_phone TEXT NOT NULL DEFAULT '',
  seller_email TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  digital_signature_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Verified', 'Disputed', 'Rejected', 'Sold')),
  approval_status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (approval_status IN ('Pending', 'Approved', 'Rejected')),
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_notes TEXT NOT NULL DEFAULT '',
  verified_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  is_reported BOOLEAN NOT NULL DEFAULT FALSE,
  report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  last_report_reason TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_land_listings_owner ON public.land_listings (owner_id);
CREATE INDEX IF NOT EXISTS idx_land_listings_linked_uids ON public.land_listings USING GIN (linked_uids);
CREATE INDEX IF NOT EXISTS idx_land_listings_status ON public.land_listings (status, approval_status);
CREATE INDEX IF NOT EXISTS idx_land_listings_district ON public.land_listings (district);

-- =============================================================================
-- 4. LAND DOCUMENTS (Deeds, 7/12 / RTC Extracts — stored in private bucket)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.land_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  land_id UUID NOT NULL REFERENCES public.land_listings(id) ON DELETE CASCADE,
  ulpin CHAR(14) NOT NULL,
  doc_name TEXT NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'Ownership Proof',
  storage_bucket TEXT NOT NULL DEFAULT '3dulpin-documents',
  storage_path TEXT NOT NULL DEFAULT '',
  file_url TEXT NOT NULL DEFAULT '',
  uploaded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_land_documents_land ON public.land_documents (land_id);
CREATE INDEX IF NOT EXISTS idx_land_documents_ulpin ON public.land_documents (ulpin);

-- =============================================================================
-- 5. PROPERTY LISTINGS (Direct Buy/Sell Marketplace — NO ULPIN column)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.property_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  seller_name TEXT NOT NULL DEFAULT '',
  seller_phone TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  property_type TEXT NOT NULL DEFAULT 'Land' CHECK (property_type IN ('Land', 'House')),
  land_type TEXT NOT NULL DEFAULT 'Residential',
  asking_price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (asking_price >= 0),
  area NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (area >= 0),
  area_unit TEXT NOT NULL DEFAULT 'sq ft',
  floors INTEGER NOT NULL DEFAULT 1 CHECK (floors >= 1),
  district TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  pin_code TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  description TEXT NOT NULL DEFAULT '',
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active', 'Reserved', 'Sold', 'Closed', 'Rejected')),
  approval_status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (approval_status IN ('Pending', 'Approved', 'Rejected')),
  buyer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL DEFAULT '',
  sold_at TIMESTAMPTZ,
  is_reported BOOLEAN NOT NULL DEFAULT FALSE,
  report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  last_report_reason TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_property_listings_seller ON public.property_listings (seller_id);
CREATE INDEX IF NOT EXISTS idx_property_listings_approval ON public.property_listings (approval_status, status, is_reported);
CREATE INDEX IF NOT EXISTS idx_property_listings_city ON public.property_listings (district, city);

-- =============================================================================
-- 6. SALE PURCHASES (Direct Buy/Sell Orders & Token Reservations)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.sale_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id UUID REFERENCES public.property_listings(id) ON DELETE SET NULL,
  buyer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  seller_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  property_title TEXT NOT NULL,
  property_type TEXT NOT NULL DEFAULT 'Land',
  city TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  area NUMERIC(12, 2) NOT NULL DEFAULT 0,
  area_unit TEXT NOT NULL DEFAULT 'sq ft',
  asking_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
  purchase_type TEXT NOT NULL DEFAULT 'Full Purchase',
  payment_method TEXT NOT NULL DEFAULT 'Escrow / UPI Test Mode',
  razorpay_order_id TEXT NOT NULL DEFAULT '',
  razorpay_payment_id TEXT NOT NULL DEFAULT '',
  receipt_number TEXT NOT NULL UNIQUE,
  buyer_name TEXT NOT NULL DEFAULT '',
  buyer_email TEXT NOT NULL DEFAULT '',
  buyer_phone TEXT NOT NULL DEFAULT '',
  seller_name TEXT NOT NULL DEFAULT '',
  seller_phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Reserved' CHECK (status IN ('Reserved', 'Sold', 'Cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sale_purchases_buyer ON public.sale_purchases (buyer_id);
CREATE INDEX IF NOT EXISTS idx_sale_purchases_seller ON public.sale_purchases (seller_id);

-- =============================================================================
-- 7. PG & HOSTEL LISTINGS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.pg_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  owner_phone TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  listing_kind TEXT NOT NULL DEFAULT 'PG' CHECK (listing_kind IN ('PG', 'Hostel')),
  building_type TEXT NOT NULL DEFAULT 'Private PG',
  monthly_rent NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (monthly_rent >= 0),
  floors INTEGER NOT NULL DEFAULT 2 CHECK (floors BETWEEN 1 AND 25),
  total_beds INTEGER NOT NULL DEFAULT 1 CHECK (total_beds >= 1),
  beds_available INTEGER NOT NULL DEFAULT 1 CHECK (beds_available >= 0),
  distance_km NUMERIC(6, 2),
  locality TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  pin_code TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  facilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  room_interior_features JSONB NOT NULL DEFAULT '[]'::jsonb,
  rating NUMERIC(3, 2) NOT NULL DEFAULT 4.5 CHECK (rating BETWEEN 1 AND 5),
  description TEXT NOT NULL DEFAULT '',
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  no_broker BOOLEAN NOT NULL DEFAULT TRUE,
  no_offline_deposit BOOLEAN NOT NULL DEFAULT TRUE,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Available', 'Full', 'Rejected')),
  approval_status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (approval_status IN ('Pending', 'Approved', 'Rejected')),
  is_reported BOOLEAN NOT NULL DEFAULT FALSE,
  report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  last_report_reason TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pg_listings_owner ON public.pg_listings (owner_id);
CREATE INDEX IF NOT EXISTS idx_pg_listings_approval ON public.pg_listings (approval_status, status, is_reported);
CREATE INDEX IF NOT EXISTS idx_pg_listings_rent ON public.pg_listings (monthly_rent);

-- =============================================================================
-- 8. ROOM LISTINGS (Standalone Rooms or Units inside a PG/Hostel)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.room_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pg_id UUID REFERENCES public.pg_listings(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  owner_phone TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  sharing_type TEXT NOT NULL DEFAULT 'Single',
  monthly_rent NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (monthly_rent >= 0),
  floors INTEGER NOT NULL DEFAULT 1 CHECK (floors BETWEEN 1 AND 25),
  total_beds INTEGER NOT NULL DEFAULT 1 CHECK (total_beds >= 1),
  beds_available INTEGER NOT NULL DEFAULT 1 CHECK (beds_available >= 0),
  distance_km NUMERIC(6, 2),
  locality TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  pin_code TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  facilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  room_interior_features JSONB NOT NULL DEFAULT '[]'::jsonb,
  rating NUMERIC(3, 2) NOT NULL DEFAULT 4.5 CHECK (rating BETWEEN 1 AND 5),
  description TEXT NOT NULL DEFAULT '',
  photos JSONB NOT NULL DEFAULT '[]'::jsonb,
  no_broker BOOLEAN NOT NULL DEFAULT TRUE,
  no_offline_deposit BOOLEAN NOT NULL DEFAULT TRUE,
  verified BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Available', 'Full', 'Rejected')),
  approval_status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (approval_status IN ('Pending', 'Approved', 'Rejected')),
  is_reported BOOLEAN NOT NULL DEFAULT FALSE,
  report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  last_report_reason TEXT NOT NULL DEFAULT '',
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_room_listings_owner ON public.room_listings (owner_id);
CREATE INDEX IF NOT EXISTS idx_room_listings_pg ON public.room_listings (pg_id);
CREATE INDEX IF NOT EXISTS idx_room_listings_approval ON public.room_listings (approval_status, status, is_reported);
CREATE INDEX IF NOT EXISTS idx_room_listings_rent ON public.room_listings (monthly_rent);

-- =============================================================================
-- 9. ULPIN OFFERS, TRANSACTIONS & OWNERSHIP HISTORY
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  land_id UUID REFERENCES public.land_listings(id) ON DELETE CASCADE,
  ulpin CHAR(14) NOT NULL,
  parcel_title TEXT NOT NULL DEFAULT '',
  buyer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL DEFAULT '',
  buyer_email TEXT NOT NULL DEFAULT '',
  seller_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  seller_name TEXT NOT NULL DEFAULT '',
  asking_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  offer_amount NUMERIC(14, 2) NOT NULL CHECK (offer_amount > 0),
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Accepted', 'Rejected', 'Completed')),
  transaction_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  responded_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_offers_land ON public.offers (land_id);
CREATE INDEX IF NOT EXISTS idx_offers_buyer ON public.offers (buyer_id);
CREATE INDEX IF NOT EXISTS idx_offers_seller ON public.offers (seller_id);

CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  land_id UUID REFERENCES public.land_listings(id) ON DELETE SET NULL,
  ulpin CHAR(14) NOT NULL,
  parcel_title TEXT NOT NULL DEFAULT '',
  offer_id UUID REFERENCES public.offers(id) ON DELETE SET NULL,
  buyer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL DEFAULT '',
  buyer_email TEXT NOT NULL DEFAULT '',
  seller_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  seller_name TEXT NOT NULL DEFAULT '',
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'Escrow / UPI Test Mode',
  payment_status TEXT NOT NULL DEFAULT 'Completed'
    CHECK (payment_status IN ('Pending', 'Completed', 'Failed', 'Refunded')),
  receipt_number TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_transactions_ulpin ON public.transactions (ulpin);
CREATE INDEX IF NOT EXISTS idx_transactions_buyer ON public.transactions (buyer_id);
CREATE INDEX IF NOT EXISTS idx_transactions_seller ON public.transactions (seller_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_offers_transaction_id'
  ) THEN
    ALTER TABLE public.offers
      ADD CONSTRAINT fk_offers_transaction_id
      FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.ownership_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  land_id UUID NOT NULL REFERENCES public.land_listings(id) ON DELETE CASCADE,
  ulpin CHAR(14) NOT NULL,
  from_owner TEXT NOT NULL DEFAULT '',
  to_owner TEXT NOT NULL DEFAULT '',
  transfer_type TEXT NOT NULL DEFAULT 'Registered Transfer',
  transfer_price NUMERIC(14, 2),
  transfer_date DATE,
  transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'Transferred',
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ownership_history_land ON public.ownership_history (land_id);
CREATE INDEX IF NOT EXISTS idx_ownership_history_ulpin ON public.ownership_history (ulpin);

-- =============================================================================
-- 10. BOOKINGS & PAYMENTS (Student PG / Hostel / Room Bookings)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  pg_id UUID REFERENCES public.pg_listings(id) ON DELETE SET NULL,
  room_id UUID REFERENCES public.room_listings(id) ON DELETE SET NULL,
  accommodation_title TEXT NOT NULL DEFAULT '',
  accommodation_type TEXT NOT NULL DEFAULT 'PG',
  accommodation_address TEXT NOT NULL DEFAULT '',
  student_name TEXT NOT NULL DEFAULT '',
  student_email TEXT NOT NULL DEFAULT '',
  student_phone TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  owner_phone TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL DEFAULT '',
  move_in_date DATE,
  months INTEGER NOT NULL DEFAULT 1 CHECK (months BETWEEN 1 AND 12),
  monthly_rent NUMERIC(10, 2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  offline_deposit NUMERIC(10, 2) NOT NULL DEFAULT 0,
  razorpay_order_id TEXT NOT NULL DEFAULT '',
  razorpay_payment_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('pending', 'confirmed', 'cancelled', 'completed')),
  payment_status TEXT NOT NULL DEFAULT 'Paid'
    CHECK (payment_status IN ('Pending', 'Paid', 'Failed', 'Refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_booking_single_target CHECK (NOT (pg_id IS NOT NULL AND room_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_bookings_student ON public.bookings (student_id);
CREATE INDEX IF NOT EXISTS idx_bookings_owner ON public.bookings (owner_id);
CREATE INDEX IF NOT EXISTS idx_bookings_pg ON public.bookings (pg_id);
CREATE INDEX IF NOT EXISTS idx_bookings_room ON public.bookings (room_id);

CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  sale_purchase_id UUID REFERENCES public.sale_purchases(id) ON DELETE SET NULL,
  student_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  accommodation_title TEXT NOT NULL DEFAULT '',
  amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  gateway TEXT NOT NULL DEFAULT 'Razorpay Test Mode',
  razorpay_order_id TEXT NOT NULL DEFAULT '',
  razorpay_payment_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'captured'
    CHECK (status IN ('created', 'captured', 'failed', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_booking ON public.payments (booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_student ON public.payments (student_id);
CREATE INDEX IF NOT EXISTS idx_payments_owner ON public.payments (owner_id);

-- =============================================================================
-- 11. INQUIRIES, REVIEWS, COMPLAINTS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  land_id UUID REFERENCES public.land_listings(id) ON DELETE SET NULL,
  property_id UUID REFERENCES public.property_listings(id) ON DELETE SET NULL,
  ulpin CHAR(14),
  land_title TEXT NOT NULL DEFAULT '',
  survey_number TEXT NOT NULL DEFAULT '',
  buyer_name TEXT NOT NULL DEFAULT '',
  buyer_email TEXT NOT NULL DEFAULT '',
  buyer_phone TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inquiries_sender ON public.inquiries (sender_id);
CREATE INDEX IF NOT EXISTS idx_inquiries_owner ON public.inquiries (owner_id);

CREATE TABLE IF NOT EXISTS public.reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL DEFAULT '',
  target_type TEXT NOT NULL CHECK (target_type IN ('pg', 'room', 'property', 'land')),
  pg_id UUID REFERENCES public.pg_listings(id) ON DELETE CASCADE,
  room_id UUID REFERENCES public.room_listings(id) ON DELETE CASCADE,
  property_id UUID REFERENCES public.property_listings(id) ON DELETE CASCADE,
  land_id UUID REFERENCES public.land_listings(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reviews_author ON public.reviews (author_id);
CREATE INDEX IF NOT EXISTS idx_reviews_pg ON public.reviews (pg_id);
CREATE INDEX IF NOT EXISTS idx_reviews_room ON public.reviews (room_id);

CREATE TABLE IF NOT EXISTS public.complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reporter_name TEXT NOT NULL DEFAULT '',
  reporter_email TEXT NOT NULL DEFAULT '',
  target_type TEXT NOT NULL CHECK (target_type IN ('land', 'property', 'pg', 'room', 'user', 'general')),
  target_id TEXT NOT NULL DEFAULT '',
  target_title TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'Medium' CHECK (severity IN ('Low', 'Medium', 'High')),
  status TEXT NOT NULL DEFAULT 'Open'
    CHECK (status IN ('Open', 'Under Review', 'Resolved', 'Dismissed')),
  resolution_note TEXT NOT NULL DEFAULT '',
  resolved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_complaints_status ON public.complaints (status);
CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON public.complaints (reporter_id);

-- =============================================================================
-- 12. USER ACTIVITIES, NOTIFICATIONS & ADMIN AUDIT LOGS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  ref_id TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activities_user_created ON public.activities (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'info',
  ref_id TEXT NOT NULL DEFAULT '',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications (user_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS public.admin_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  admin_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON public.admin_activity_logs (created_at DESC);

-- =============================================================================
-- 13. TEMPORARY MIGRATION BRIDGE (service_role only; retire after route port)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.app_documents (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (collection, id)
);

CREATE INDEX IF NOT EXISTS idx_app_documents_collection ON public.app_documents (collection);
CREATE INDEX IF NOT EXISTS idx_app_documents_data_gin ON public.app_documents USING GIN (data);

-- =============================================================================
-- 14. HELPER FUNCTIONS, TRIGGERS & ATOMIC BOOKING RPC
-- =============================================================================
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_land_listings_updated_at ON public.land_listings;
CREATE TRIGGER trg_land_listings_updated_at
  BEFORE UPDATE ON public.land_listings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_property_listings_updated_at ON public.property_listings;
CREATE TRIGGER trg_property_listings_updated_at
  BEFORE UPDATE ON public.property_listings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_pg_listings_updated_at ON public.pg_listings;
CREATE TRIGGER trg_pg_listings_updated_at
  BEFORE UPDATE ON public.pg_listings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_room_listings_updated_at ON public.room_listings;
CREATE TRIGGER trg_room_listings_updated_at
  BEFORE UPDATE ON public.room_listings
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_app_documents_updated_at ON public.app_documents;
CREATE TRIGGER trg_app_documents_updated_at
  BEFORE UPDATE ON public.app_documents
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Helper: true only when caller is an active (unblocked) Admin user
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users
    WHERE id = auth.uid()
      AND role_name = 'Admin'
      AND is_blocked = FALSE
  );
$$;

-- Helper: true ONLY for server-side service_role, DB admin/SQL Editor, or active Admin user
CREATE OR REPLACE FUNCTION public.is_privileged_context()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(current_setting('request.jwt.claim.role', TRUE), '') = 'service_role'
      OR (current_setting('request.jwt.claims', TRUE) IS NOT NULL
          AND (current_setting('request.jwt.claims', TRUE)::jsonb ->> 'role') = 'service_role')
      OR current_user IN ('postgres', 'supabase_admin', 'service_role')
      OR public.is_admin();
$$;

-- Auto-create public.users profile on Supabase Auth signup (never grants Admin)
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_role TEXT;
  v_safe_role TEXT;
  v_role_id SMALLINT;
  v_name TEXT;
  v_phone TEXT;
BEGIN
  v_raw_role := LOWER(TRIM(COALESCE(NEW.raw_user_meta_data->>'role', 'student')));
  IF v_raw_role IN ('land owner', 'landowner', 'land_owner') THEN
    v_safe_role := 'Land Owner';
  ELSIF v_raw_role IN ('pg owner', 'pgowner', 'pg_owner') THEN
    v_safe_role := 'PG Owner';
  ELSE
    v_safe_role := 'Student';
  END IF;

  SELECT id INTO v_role_id FROM public.user_roles WHERE name = v_safe_role LIMIT 1;
  IF v_role_id IS NULL THEN
    SELECT id INTO v_role_id FROM public.user_roles WHERE code = 'STUDENT' LIMIT 1;
  END IF;

  v_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    SPLIT_PART(COALESCE(NEW.email, 'user'), '@', 1)
  );
  v_phone := TRIM(COALESCE(NEW.raw_user_meta_data->>'phone', ''));

  INSERT INTO public.users (id, email, full_name, phone, role_id, role_name)
  VALUES (NEW.id, NEW.email, v_name, v_phone, v_role_id, v_safe_role)
  ON CONFLICT (email) DO UPDATE SET
    id = EXCLUDED.id,
    full_name = EXCLUDED.full_name
  WHERE public.users.id = EXCLUDED.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- Prevent non-admin users from escalating roles, unblocking themselves, or changing email
CREATE OR REPLACE FUNCTION public.protect_user_privileged_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT public.is_privileged_context() THEN
    IF NEW.role_id IS DISTINCT FROM OLD.role_id
       OR NEW.role_name IS DISTINCT FROM OLD.role_name
       OR NEW.is_blocked IS DISTINCT FROM OLD.is_blocked
       OR NEW.blocked_reason IS DISTINCT FROM OLD.blocked_reason
       OR NEW.is_demo IS DISTINCT FROM OLD.is_demo
       OR NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Only an administrator can modify role, account status, or email.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_privileged_columns ON public.users;
CREATE TRIGGER trg_protect_user_privileged_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.protect_user_privileged_columns();

-- Prevent non-admin users from self-approving or self-verifying listings
CREATE OR REPLACE FUNCTION public.prevent_listing_self_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT public.is_privileged_context() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.approval_status := 'Pending';
      NEW.is_reported := FALSE;
      NEW.report_count := 0;
      NEW.last_report_reason := '';
      IF TG_TABLE_NAME = 'land_listings' THEN
        NEW.status := 'Pending';
        NEW.verified := FALSE;
        NEW.verified_by := NULL;
        NEW.verified_at := NULL;
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      NEW.approval_status := OLD.approval_status;
      NEW.is_reported := OLD.is_reported;
      NEW.report_count := OLD.report_count;
      NEW.last_report_reason := OLD.last_report_reason;
      IF TG_TABLE_NAME = 'land_listings' THEN
        NEW.status := OLD.status;
        NEW.verified := OLD.verified;
        NEW.verified_by := OLD.verified_by;
        NEW.verified_at := OLD.verified_at;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_land_no_self_approval ON public.land_listings;
CREATE TRIGGER trg_land_no_self_approval
  BEFORE INSERT OR UPDATE ON public.land_listings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_listing_self_approval();

DROP TRIGGER IF EXISTS trg_property_no_self_approval ON public.property_listings;
CREATE TRIGGER trg_property_no_self_approval
  BEFORE INSERT OR UPDATE ON public.property_listings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_listing_self_approval();

DROP TRIGGER IF EXISTS trg_pg_no_self_approval ON public.pg_listings;
CREATE TRIGGER trg_pg_no_self_approval
  BEFORE INSERT OR UPDATE ON public.pg_listings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_listing_self_approval();

DROP TRIGGER IF EXISTS trg_room_no_self_approval ON public.room_listings;
CREATE TRIGGER trg_room_no_self_approval
  BEFORE INSERT OR UPDATE ON public.room_listings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_listing_self_approval();

-- Atomic Booking RPC (server-side service_role only) to prevent double-booking beds
CREATE OR REPLACE FUNCTION public.create_housing_booking_atomic(
  p_student_id UUID,
  p_student_name TEXT,
  p_student_email TEXT,
  p_student_phone TEXT,
  p_target_kind TEXT, -- 'pg' or 'room'
  p_target_id UUID,
  p_move_in_date DATE,
  p_months INTEGER,
  p_gateway TEXT,
  p_razorpay_order_id TEXT,
  p_razorpay_payment_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id UUID;
  v_owner_name TEXT;
  v_owner_phone TEXT;
  v_owner_email TEXT;
  v_title TEXT;
  v_type TEXT;
  v_address TEXT;
  v_rent NUMERIC(10, 2);
  v_beds INTEGER;
  v_new_beds INTEGER;
  v_amount NUMERIC(12, 2);
  v_booking_id UUID;
  v_payment_id UUID;
  v_pg_id UUID := NULL;
  v_room_id UUID := NULL;
BEGIN
  IF p_months < 1 OR p_months > 12 THEN
    RAISE EXCEPTION 'Booking duration must be between 1 and 12 months.';
  END IF;

  IF p_target_kind = 'pg' THEN
    SELECT owner_id, owner_name, owner_phone, owner_email, title, listing_kind,
           CONCAT_WS(', ', address, city, pin_code), monthly_rent, beds_available
      INTO v_owner_id, v_owner_name, v_owner_phone, v_owner_email, v_title, v_type,
           v_address, v_rent, v_beds
      FROM public.pg_listings
      WHERE id = p_target_id
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PG/Hostel listing not found.';
    END IF;
    v_pg_id := p_target_id;
  ELSIF p_target_kind = 'room' THEN
    SELECT owner_id, owner_name, owner_phone, owner_email, title, 'Room',
           CONCAT_WS(', ', address, city, pin_code), monthly_rent, beds_available
      INTO v_owner_id, v_owner_name, v_owner_phone, v_owner_email, v_title, v_type,
           v_address, v_rent, v_beds
      FROM public.room_listings
      WHERE id = p_target_id
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Room listing not found.';
    END IF;
    v_room_id := p_target_id;
  ELSE
    RAISE EXCEPTION 'Invalid target kind: %. Expected pg or room.', p_target_kind;
  END IF;

  IF v_beds <= 0 THEN
    RAISE EXCEPTION 'No beds currently available for this listing.';
  END IF;

  v_new_beds := v_beds - 1;
  v_amount := ROUND(v_rent * p_months, 2);

  IF p_target_kind = 'pg' THEN
    UPDATE public.pg_listings
      SET beds_available = v_new_beds,
          status = CASE WHEN v_new_beds = 0 THEN 'Full' ELSE status END
      WHERE id = p_target_id;
  ELSE
    UPDATE public.room_listings
      SET beds_available = v_new_beds,
          status = CASE WHEN v_new_beds = 0 THEN 'Full' ELSE status END
      WHERE id = p_target_id;
  END IF;

  INSERT INTO public.bookings (
    student_id, owner_id, pg_id, room_id, accommodation_title, accommodation_type,
    accommodation_address, student_name, student_email, student_phone,
    owner_name, owner_phone, owner_email, move_in_date, months, monthly_rent,
    amount_paid, offline_deposit, razorpay_order_id, razorpay_payment_id,
    status, payment_status
  ) VALUES (
    p_student_id, v_owner_id, v_pg_id, v_room_id, v_title, v_type,
    v_address, p_student_name, p_student_email, p_student_phone,
    v_owner_name, v_owner_phone, v_owner_email, p_move_in_date, p_months, v_rent,
    v_amount, 0, p_razorpay_order_id, p_razorpay_payment_id,
    'confirmed', 'Paid'
  ) RETURNING id INTO v_booking_id;

  INSERT INTO public.payments (
    booking_id, student_id, owner_id, accommodation_title, amount, currency,
    gateway, razorpay_order_id, razorpay_payment_id, status
  ) VALUES (
    v_booking_id, p_student_id, v_owner_id, v_title, v_amount, 'INR',
    COALESCE(NULLIF(p_gateway, ''), 'Razorpay Test Mode'),
    p_razorpay_order_id, p_razorpay_payment_id, 'captured'
  ) RETURNING id INTO v_payment_id;

  RETURN jsonb_build_object(
    'booking_id', v_booking_id,
    'payment_id', v_payment_id,
    'amount', v_amount,
    'beds_remaining', v_new_beds
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_housing_booking_atomic(
  UUID, TEXT, TEXT, TEXT, TEXT, UUID, DATE, INTEGER, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_housing_booking_atomic(
  UUID, TEXT, TEXT, TEXT, TEXT, UUID, DATE, INTEGER, TEXT, TEXT, TEXT
) TO service_role;

-- =============================================================================
-- 15. ROW LEVEL SECURITY (RLS) POLICIES
-- =============================================================================
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.land_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.land_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.property_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pg_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_listings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_documents ENABLE ROW LEVEL SECURITY;

-- user_roles
DROP POLICY IF EXISTS "Public read roles" ON public.user_roles;
CREATE POLICY "Public read roles" ON public.user_roles
  FOR SELECT USING (TRUE);

-- users
DROP POLICY IF EXISTS "Users read own or admin" ON public.users;
CREATE POLICY "Users read own or admin" ON public.users
  FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Users update own profile" ON public.users;
CREATE POLICY "Users update own profile" ON public.users
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- land_listings (STRICT PRIVATE ULPIN VAULT: own, linked, demo sample, or Admin)
DROP POLICY IF EXISTS "Private read own or linked lands" ON public.land_listings;
CREATE POLICY "Private read own or linked lands" ON public.land_listings
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR auth.uid() = ANY(linked_uids)
    OR is_demo = TRUE
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Authenticated insert own land" ON public.land_listings;
CREATE POLICY "Authenticated insert own land" ON public.land_listings
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owner update own land" ON public.land_listings;
CREATE POLICY "Owner update own land" ON public.land_listings
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owner delete own land" ON public.land_listings;
CREATE POLICY "Owner delete own land" ON public.land_listings
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin());

-- land_documents
DROP POLICY IF EXISTS "Read own or linked land documents" ON public.land_documents;
CREATE POLICY "Read own or linked land documents" ON public.land_documents
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.land_listings l
      WHERE l.id = land_id
        AND (l.owner_id = auth.uid() OR auth.uid() = ANY(l.linked_uids) OR l.is_demo = TRUE OR public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Owner insert land documents" ON public.land_documents;
CREATE POLICY "Owner insert land documents" ON public.land_documents
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.land_listings l
      WHERE l.id = land_id AND (l.owner_id = auth.uid() OR public.is_admin())
    )
  );

-- ownership_history
DROP POLICY IF EXISTS "Read own or linked ownership history" ON public.ownership_history;
CREATE POLICY "Read own or linked ownership history" ON public.ownership_history
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.land_listings l
      WHERE l.id = land_id
        AND (l.owner_id = auth.uid() OR auth.uid() = ANY(l.linked_uids) OR l.is_demo = TRUE OR public.is_admin())
    )
  );

-- property_listings (Direct Buy/Sell — no ULPIN)
DROP POLICY IF EXISTS "Read approved or own properties" ON public.property_listings;
CREATE POLICY "Read approved or own properties" ON public.property_listings
  FOR SELECT
  USING (
    (approval_status = 'Approved' AND status <> 'Rejected')
    OR seller_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Seller insert own property" ON public.property_listings;
CREATE POLICY "Seller insert own property" ON public.property_listings
  FOR INSERT TO authenticated
  WITH CHECK (seller_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Seller update own property" ON public.property_listings;
CREATE POLICY "Seller update own property" ON public.property_listings
  FOR UPDATE TO authenticated
  USING (seller_id = auth.uid() OR public.is_admin())
  WITH CHECK (seller_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Seller delete own property" ON public.property_listings;
CREATE POLICY "Seller delete own property" ON public.property_listings
  FOR DELETE TO authenticated
  USING (seller_id = auth.uid() OR public.is_admin());

-- sale_purchases (read by buyer, seller, or Admin; writes via server service_role)
DROP POLICY IF EXISTS "Read own sale purchases" ON public.sale_purchases;
CREATE POLICY "Read own sale purchases" ON public.sale_purchases
  FOR SELECT TO authenticated
  USING (buyer_id = auth.uid() OR seller_id = auth.uid() OR public.is_admin());

-- pg_listings
DROP POLICY IF EXISTS "Read approved or own pgs" ON public.pg_listings;
CREATE POLICY "Read approved or own pgs" ON public.pg_listings
  FOR SELECT
  USING (
    (approval_status = 'Approved' AND status <> 'Rejected')
    OR owner_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Owner insert own pg" ON public.pg_listings;
CREATE POLICY "Owner insert own pg" ON public.pg_listings
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owner update own pg" ON public.pg_listings;
CREATE POLICY "Owner update own pg" ON public.pg_listings
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owner delete own pg" ON public.pg_listings;
CREATE POLICY "Owner delete own pg" ON public.pg_listings
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin());

-- room_listings
DROP POLICY IF EXISTS "Read approved or own rooms" ON public.room_listings;
CREATE POLICY "Read approved or own rooms" ON public.room_listings
  FOR SELECT
  USING (
    (approval_status = 'Approved' AND status <> 'Rejected')
    OR owner_id = auth.uid()
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Owner insert own room" ON public.room_listings;
CREATE POLICY "Owner insert own room" ON public.room_listings
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owner update own room" ON public.room_listings;
CREATE POLICY "Owner update own room" ON public.room_listings
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin())
  WITH CHECK (owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Owner delete own room" ON public.room_listings;
CREATE POLICY "Owner delete own room" ON public.room_listings
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid() OR public.is_admin());

-- offers
DROP POLICY IF EXISTS "Read own offers" ON public.offers;
CREATE POLICY "Read own offers" ON public.offers
  FOR SELECT TO authenticated
  USING (buyer_id = auth.uid() OR seller_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Buyer create offer" ON public.offers;
CREATE POLICY "Buyer create offer" ON public.offers
  FOR INSERT TO authenticated
  WITH CHECK (buyer_id = auth.uid());

DROP POLICY IF EXISTS "Seller respond to offer" ON public.offers;
CREATE POLICY "Seller respond to offer" ON public.offers
  FOR UPDATE TO authenticated
  USING (seller_id = auth.uid() OR public.is_admin())
  WITH CHECK (seller_id = auth.uid() OR public.is_admin());

-- transactions (read by buyer, seller, or Admin; writes via server service_role)
DROP POLICY IF EXISTS "Read own transactions" ON public.transactions;
CREATE POLICY "Read own transactions" ON public.transactions
  FOR SELECT TO authenticated
  USING (buyer_id = auth.uid() OR seller_id = auth.uid() OR public.is_admin());

-- bookings & payments (read by student, owner, or Admin; writes via atomic RPC / server)
DROP POLICY IF EXISTS "Read own bookings" ON public.bookings;
CREATE POLICY "Read own bookings" ON public.bookings
  FOR SELECT TO authenticated
  USING (student_id = auth.uid() OR owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Read own payments" ON public.payments;
CREATE POLICY "Read own payments" ON public.payments
  FOR SELECT TO authenticated
  USING (student_id = auth.uid() OR owner_id = auth.uid() OR public.is_admin());

-- inquiries
DROP POLICY IF EXISTS "Read own inquiries" ON public.inquiries;
CREATE POLICY "Read own inquiries" ON public.inquiries
  FOR SELECT TO authenticated
  USING (sender_id = auth.uid() OR owner_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Authenticated send inquiry" ON public.inquiries;
CREATE POLICY "Authenticated send inquiry" ON public.inquiries
  FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid());

-- reviews
DROP POLICY IF EXISTS "Public read reviews" ON public.reviews;
CREATE POLICY "Public read reviews" ON public.reviews
  FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Author insert review" ON public.reviews;
CREATE POLICY "Author insert review" ON public.reviews
  FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid());

DROP POLICY IF EXISTS "Author update own review" ON public.reviews;
CREATE POLICY "Author update own review" ON public.reviews
  FOR UPDATE TO authenticated
  USING (author_id = auth.uid() OR public.is_admin())
  WITH CHECK (author_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Author delete own review" ON public.reviews;
CREATE POLICY "Author delete own review" ON public.reviews
  FOR DELETE TO authenticated
  USING (author_id = auth.uid() OR public.is_admin());

-- complaints
DROP POLICY IF EXISTS "Read own complaints or admin" ON public.complaints;
CREATE POLICY "Read own complaints or admin" ON public.complaints
  FOR SELECT TO authenticated
  USING (reporter_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Authenticated submit complaint" ON public.complaints;
CREATE POLICY "Authenticated submit complaint" ON public.complaints
  FOR INSERT TO authenticated
  WITH CHECK (reporter_id = auth.uid());

DROP POLICY IF EXISTS "Admin resolve complaint" ON public.complaints;
CREATE POLICY "Admin resolve complaint" ON public.complaints
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- activities
DROP POLICY IF EXISTS "Users read own activities" ON public.activities;
CREATE POLICY "Users read own activities" ON public.activities
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

-- notifications
DROP POLICY IF EXISTS "Users read own notifications" ON public.notifications;
CREATE POLICY "Users read own notifications" ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Users mark own notifications read" ON public.notifications;
CREATE POLICY "Users mark own notifications read" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- admin_activity_logs (Admin SELECT only; INSERT strictly server service_role)
DROP POLICY IF EXISTS "Admin read audit logs" ON public.admin_activity_logs;
CREATE POLICY "Admin read audit logs" ON public.admin_activity_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- Note: public.app_documents has RLS enabled with ZERO client/anon policies;
-- only server-side SUPABASE_SERVICE_ROLE_KEY may access it until retired.

-- =============================================================================
-- 16. SUPABASE STORAGE BUCKETS & FOLDER-SCOPED RLS POLICIES
-- Path convention: <category>/<auth_uid>/<timestamp>_<filename>
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('3dulpin-media', '3dulpin-media', TRUE, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('3dulpin-documents', '3dulpin-documents', FALSE, 10485760, ARRAY['application/pdf', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Public media bucket (PG/Hostel/Room photos, Sale Property images, avatars)
DROP POLICY IF EXISTS "Public read 3dulpin-media" ON storage.objects;
CREATE POLICY "Public read 3dulpin-media"
  ON storage.objects FOR SELECT
  USING (bucket_id = '3dulpin-media');

DROP POLICY IF EXISTS "Users upload own folder 3dulpin-media" ON storage.objects;
CREATE POLICY "Users upload own folder 3dulpin-media"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = '3dulpin-media'
    AND (storage.foldername(name))[2] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users update own folder 3dulpin-media" ON storage.objects;
CREATE POLICY "Users update own folder 3dulpin-media"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = '3dulpin-media'
    AND ((storage.foldername(name))[2] = auth.uid()::text OR public.is_admin())
  )
  WITH CHECK (
    bucket_id = '3dulpin-media'
    AND ((storage.foldername(name))[2] = auth.uid()::text OR public.is_admin())
  );

DROP POLICY IF EXISTS "Users delete own folder 3dulpin-media" ON storage.objects;
CREATE POLICY "Users delete own folder 3dulpin-media"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = '3dulpin-media'
    AND ((storage.foldername(name))[2] = auth.uid()::text OR public.is_admin())
  );

-- Private documents bucket (ULPIN deeds, 7/12 / RTC extracts, certificates)
DROP POLICY IF EXISTS "Owner or admin read 3dulpin-documents" ON storage.objects;
CREATE POLICY "Owner or admin read 3dulpin-documents"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = '3dulpin-documents'
    AND ((storage.foldername(name))[2] = auth.uid()::text OR public.is_admin())
  );

DROP POLICY IF EXISTS "Owner upload own folder 3dulpin-documents" ON storage.objects;
CREATE POLICY "Owner upload own folder 3dulpin-documents"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = '3dulpin-documents'
    AND (storage.foldername(name))[2] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Owner or admin delete 3dulpin-documents" ON storage.objects;
CREATE POLICY "Owner or admin delete 3dulpin-documents"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = '3dulpin-documents'
    AND ((storage.foldername(name))[2] = auth.uid()::text OR public.is_admin())
  );

-- Clean up old broad policy names from previous draft if present
DROP POLICY IF EXISTS "Public read 3dulpin-uploads" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated upload 3dulpin-uploads" ON storage.objects;

-- =============================================================================
-- 17. EXPLICIT ROLE GRANTS (Required on newer Supabase projects; RLS enforces rows)
-- =============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Backend server-side service_role gets full access (bypasses RLS)
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Client roles get minimal table privileges; Row Level Security enforces per-row access
GRANT SELECT ON public.user_roles, public.property_listings, public.pg_listings, public.room_listings, public.reviews TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.users,
  public.land_listings,
  public.land_documents,
  public.ownership_history,
  public.property_listings,
  public.sale_purchases,
  public.pg_listings,
  public.room_listings,
  public.offers,
  public.transactions,
  public.bookings,
  public.payments,
  public.inquiries,
  public.reviews,
  public.complaints,
  public.activities,
  public.notifications,
  public.admin_activity_logs
TO authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Never grant client roles access to internal migration bridge
REVOKE ALL ON public.app_documents FROM anon, authenticated;

-- Ensure future tables/sequences created in public also grant service_role
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
