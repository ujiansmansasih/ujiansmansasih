-- ============================================================
-- MIGRATION 015: TELEMETRI PERANGKAT & LOKASI PENGGUNA (ZERO WAL)
-- 1) Tabel UNLOGGED public.user_device_telemetry untuk menyimpan informasi
--    merk/type HP/laptop, sistem operasi/browser, IP, koordinat GPS,
--    alamat lokasi, dan status geofence sekolah untuk seluruh user.
-- 2) RLS strict (service_role only) + RPC atomik 1 round-trip.
-- ============================================================

CREATE UNLOGGED TABLE IF NOT EXISTS public.user_device_telemetry (
  user_id            TEXT PRIMARY KEY,
  nama               TEXT NOT NULL DEFAULT '',
  role               TEXT NOT NULL DEFAULT 'Siswa',
  kelas              TEXT NOT NULL DEFAULT '-',
  device_category    TEXT NOT NULL DEFAULT 'HP',
  device_brand       TEXT NOT NULL DEFAULT '-',
  device_model       TEXT NOT NULL DEFAULT '-',
  os_name            TEXT NOT NULL DEFAULT '-',
  browser_name       TEXT NOT NULL DEFAULT '-',
  is_exam_browser    BOOLEAN NOT NULL DEFAULT FALSE,
  is_standalone      BOOLEAN NOT NULL DEFAULT FALSE,
  ip_address         TEXT NOT NULL DEFAULT '',
  network_city       TEXT NOT NULL DEFAULT '',
  latitude           DOUBLE PRECISION NULL,
  longitude          DOUBLE PRECISION NULL,
  accuracy_meters    DOUBLE PRECISION NULL,
  distance_meters    DOUBLE PRECISION NULL,
  is_mock_location   BOOLEAN NOT NULL DEFAULT FALSE,
  location_permission TEXT NOT NULL DEFAULT 'unknown',
  geofence_status    TEXT NOT NULL DEFAULT 'unconfigured',
  address_text       TEXT NOT NULL DEFAULT '',
  current_path       TEXT NOT NULL DEFAULT '',
  exam_id            TEXT NOT NULL DEFAULT '',
  user_agent         TEXT NOT NULL DEFAULT '',
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
) WITH (fillfactor = 60);

CREATE INDEX IF NOT EXISTS idx_user_device_telemetry_updated_at
  ON public.user_device_telemetry (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_device_telemetry_geofence
  ON public.user_device_telemetry (geofence_status, updated_at DESC);

ALTER TABLE public.user_device_telemetry ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_device_telemetry'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.user_device_telemetry', pol.policyname);
  END LOOP;
END $$;

REVOKE ALL ON TABLE public.user_device_telemetry FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.user_device_telemetry TO service_role;

CREATE POLICY service_role_only_user_device_telemetry
  ON public.user_device_telemetry
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.upsert_user_device_telemetry_v1(
  p_user_id TEXT,
  p_nama TEXT DEFAULT NULL,
  p_role TEXT DEFAULT NULL,
  p_kelas TEXT DEFAULT NULL,
  p_device_category TEXT DEFAULT NULL,
  p_device_brand TEXT DEFAULT NULL,
  p_device_model TEXT DEFAULT NULL,
  p_os_name TEXT DEFAULT NULL,
  p_browser_name TEXT DEFAULT NULL,
  p_is_exam_browser BOOLEAN DEFAULT FALSE,
  p_is_standalone BOOLEAN DEFAULT FALSE,
  p_ip_address TEXT DEFAULT NULL,
  p_network_city TEXT DEFAULT NULL,
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL,
  p_accuracy_meters DOUBLE PRECISION DEFAULT NULL,
  p_distance_meters DOUBLE PRECISION DEFAULT NULL,
  p_is_mock_location BOOLEAN DEFAULT FALSE,
  p_location_permission TEXT DEFAULT NULL,
  p_geofence_status TEXT DEFAULT NULL,
  p_address_text TEXT DEFAULT NULL,
  p_current_path TEXT DEFAULT NULL,
  p_exam_id TEXT DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid TEXT := TRIM(COALESCE(p_user_id, ''));
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_uid = '' THEN
    RETURN;
  END IF;

  INSERT INTO public.user_device_telemetry (
    user_id,
    nama,
    role,
    kelas,
    device_category,
    device_brand,
    device_model,
    os_name,
    browser_name,
    is_exam_browser,
    is_standalone,
    ip_address,
    network_city,
    latitude,
    longitude,
    accuracy_meters,
    distance_meters,
    is_mock_location,
    location_permission,
    geofence_status,
    address_text,
    current_path,
    exam_id,
    user_agent,
    updated_at
  )
  VALUES (
    v_uid,
    COALESCE(NULLIF(TRIM(COALESCE(p_nama, '')), ''), v_uid),
    COALESCE(NULLIF(TRIM(COALESCE(p_role, '')), ''), 'Siswa'),
    COALESCE(NULLIF(TRIM(COALESCE(p_kelas, '')), ''), '-'),
    COALESCE(NULLIF(TRIM(COALESCE(p_device_category, '')), ''), 'HP'),
    COALESCE(NULLIF(TRIM(COALESCE(p_device_brand, '')), ''), '-'),
    COALESCE(NULLIF(TRIM(COALESCE(p_device_model, '')), ''), '-'),
    COALESCE(NULLIF(TRIM(COALESCE(p_os_name, '')), ''), '-'),
    COALESCE(NULLIF(TRIM(COALESCE(p_browser_name, '')), ''), '-'),
    COALESCE(p_is_exam_browser, FALSE),
    COALESCE(p_is_standalone, FALSE),
    COALESCE(TRIM(COALESCE(p_ip_address, '')), ''),
    COALESCE(TRIM(COALESCE(p_network_city, '')), ''),
    p_latitude,
    p_longitude,
    p_accuracy_meters,
    p_distance_meters,
    COALESCE(p_is_mock_location, FALSE),
    COALESCE(NULLIF(TRIM(COALESCE(p_location_permission, '')), ''), 'unknown'),
    COALESCE(NULLIF(TRIM(COALESCE(p_geofence_status, '')), ''), 'unconfigured'),
    COALESCE(TRIM(COALESCE(p_address_text, '')), ''),
    COALESCE(TRIM(COALESCE(p_current_path, '')), ''),
    COALESCE(TRIM(COALESCE(p_exam_id, '')), ''),
    COALESCE(TRIM(COALESCE(p_user_agent, '')), ''),
    v_now
  )
  ON CONFLICT (user_id) DO UPDATE SET
    nama = COALESCE(NULLIF(TRIM(COALESCE(p_nama, '')), ''), public.user_device_telemetry.nama),
    role = COALESCE(NULLIF(TRIM(COALESCE(p_role, '')), ''), public.user_device_telemetry.role),
    kelas = COALESCE(NULLIF(TRIM(COALESCE(p_kelas, '')), ''), public.user_device_telemetry.kelas),
    device_category = COALESCE(NULLIF(TRIM(COALESCE(p_device_category, '')), ''), public.user_device_telemetry.device_category),
    device_brand = COALESCE(NULLIF(TRIM(COALESCE(p_device_brand, '')), ''), public.user_device_telemetry.device_brand),
    device_model = COALESCE(NULLIF(TRIM(COALESCE(p_device_model, '')), ''), public.user_device_telemetry.device_model),
    os_name = COALESCE(NULLIF(TRIM(COALESCE(p_os_name, '')), ''), public.user_device_telemetry.os_name),
    browser_name = COALESCE(NULLIF(TRIM(COALESCE(p_browser_name, '')), ''), public.user_device_telemetry.browser_name),
    is_exam_browser = COALESCE(p_is_exam_browser, public.user_device_telemetry.is_exam_browser),
    is_standalone = COALESCE(p_is_standalone, public.user_device_telemetry.is_standalone),
    ip_address = CASE WHEN TRIM(COALESCE(p_ip_address, '')) <> '' THEN TRIM(p_ip_address) ELSE public.user_device_telemetry.ip_address END,
    network_city = CASE WHEN TRIM(COALESCE(p_network_city, '')) <> '' THEN TRIM(p_network_city) ELSE public.user_device_telemetry.network_city END,
    latitude = COALESCE(p_latitude, public.user_device_telemetry.latitude),
    longitude = COALESCE(p_longitude, public.user_device_telemetry.longitude),
    accuracy_meters = COALESCE(p_accuracy_meters, public.user_device_telemetry.accuracy_meters),
    distance_meters = COALESCE(p_distance_meters, public.user_device_telemetry.distance_meters),
    is_mock_location = COALESCE(p_is_mock_location, FALSE),
    location_permission = COALESCE(NULLIF(TRIM(COALESCE(p_location_permission, '')), ''), public.user_device_telemetry.location_permission),
    geofence_status = COALESCE(NULLIF(TRIM(COALESCE(p_geofence_status, '')), ''), public.user_device_telemetry.geofence_status),
    address_text = CASE WHEN TRIM(COALESCE(p_address_text, '')) <> '' THEN TRIM(p_address_text) ELSE public.user_device_telemetry.address_text END,
    current_path = CASE WHEN TRIM(COALESCE(p_current_path, '')) <> '' THEN TRIM(p_current_path) ELSE public.user_device_telemetry.current_path END,
    exam_id = CASE WHEN TRIM(COALESCE(p_exam_id, '')) <> '' THEN TRIM(p_exam_id) ELSE public.user_device_telemetry.exam_id END,
    user_agent = CASE WHEN TRIM(COALESCE(p_user_agent, '')) <> '' THEN TRIM(p_user_agent) ELSE public.user_device_telemetry.user_agent END,
    updated_at = v_now;
END $$;
