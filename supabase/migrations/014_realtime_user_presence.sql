-- ============================================================
-- MIGRATION 014: REALTIME USER PRESENCE (ZERO WAL / HEMAT DISK IO)
-- 1) Tabel UNLOGGED public.user_presence untuk melacak akun yang online
--    secara realtime (Super Admin, Admin, Kepala Sekolah, Guru, Siswa)
--    tanpa menulis WAL ke disk sehingga aman pada beban 300+ user serentak.
-- 2) Indeks & fillfactor=60 agar update heartbeat berjalan di RAM (HOT update).
-- 3) RLS strict (hanya service_role) + RPC atomik 1 round-trip.
-- ============================================================

CREATE UNLOGGED TABLE IF NOT EXISTS public.user_presence (
  user_id      TEXT PRIMARY KEY,
  nama         TEXT NOT NULL DEFAULT '',
  role         TEXT NOT NULL DEFAULT 'Siswa',
  kelas        TEXT NOT NULL DEFAULT '-',
  activity     TEXT NOT NULL DEFAULT 'Online',
  current_path TEXT NOT NULL DEFAULT '',
  exam_id      TEXT NOT NULL DEFAULT '',
  exam_subject TEXT NOT NULL DEFAULT '',
  device_label TEXT NOT NULL DEFAULT '',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  login_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
) WITH (fillfactor = 60);

CREATE INDEX IF NOT EXISTS idx_user_presence_last_seen
  ON public.user_presence (last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_presence_role_last_seen
  ON public.user_presence (role, last_seen_at DESC);

ALTER TABLE public.user_presence ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_presence'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.user_presence', pol.policyname);
  END LOOP;
END $$;

REVOKE ALL ON TABLE public.user_presence FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.user_presence TO service_role;

CREATE POLICY service_role_only_user_presence
  ON public.user_presence
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- RPC atomik 1 round-trip untuk mencatat/memperbarui status online user.
-- Fast-path: coba UPDATE langsung di RAM (UNLOGGED HOT update) terlebih dahulu agar
-- heartbeat dari 300+ user tidak perlu membaca tabel users/exams berulang kali.
-- Jika baris belum ada (user baru login / baru ter-prune), baru lookup users/exams lalu INSERT.
CREATE OR REPLACE FUNCTION public.upsert_user_presence_v1(
  p_user_id TEXT,
  p_nama TEXT DEFAULT NULL,
  p_role TEXT DEFAULT NULL,
  p_kelas TEXT DEFAULT NULL,
  p_activity TEXT DEFAULT NULL,
  p_current_path TEXT DEFAULT NULL,
  p_exam_id TEXT DEFAULT NULL,
  p_exam_subject TEXT DEFAULT NULL,
  p_device_label TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid TEXT := TRIM(COALESCE(p_user_id, ''));
  v_nama TEXT := NULLIF(TRIM(COALESCE(p_nama, '')), '');
  v_role TEXT := NULLIF(TRIM(COALESCE(p_role, '')), '');
  v_kelas TEXT := NULLIF(TRIM(COALESCE(p_kelas, '')), '');
  v_activity TEXT := COALESCE(NULLIF(TRIM(COALESCE(p_activity, '')), ''), 'Online');
  v_path TEXT := TRIM(COALESCE(p_current_path, ''));
  v_exam_id TEXT := TRIM(COALESCE(p_exam_id, ''));
  v_exam_subject TEXT := TRIM(COALESCE(p_exam_subject, ''));
  v_device TEXT := TRIM(COALESCE(p_device_label, ''));
  v_now TIMESTAMPTZ := NOW();
  v_u RECORD;
BEGIN
  IF v_uid = '' THEN
    RETURN;
  END IF;

  -- Fast-path UPDATE: hindari query ke users/exams bila baris presence sudah ada.
  UPDATE public.user_presence AS up
  SET
    nama = COALESCE(v_nama, up.nama),
    role = COALESCE(v_role, up.role),
    kelas = COALESCE(v_kelas, up.kelas),
    activity = v_activity,
    current_path = CASE
      WHEN v_path <> '' THEN v_path
      ELSE up.current_path
    END,
    exam_id = CASE
      WHEN v_exam_id <> '' THEN v_exam_id
      WHEN v_path LIKE '/dashboard%' THEN ''
      ELSE up.exam_id
    END,
    exam_subject = CASE
      WHEN v_exam_subject <> '' THEN v_exam_subject
      WHEN v_path LIKE '/dashboard%' THEN ''
      WHEN v_exam_id <> '' AND up.exam_id = v_exam_id AND up.exam_subject <> '' THEN up.exam_subject
      WHEN v_exam_id <> '' THEN COALESCE(
        (SELECT NULLIF(TRIM(e.subject), '') FROM public.exams e WHERE e.exam_id = v_exam_id LIMIT 1),
        ''
      )
      ELSE up.exam_subject
    END,
    device_label = CASE
      WHEN v_device <> '' THEN v_device
      ELSE up.device_label
    END,
    last_seen_at = v_now,
    login_at = CASE
      WHEN up.last_seen_at < (v_now - INTERVAL '5 minutes') THEN v_now
      ELSE up.login_at
    END
  WHERE up.user_id = v_uid;

  IF FOUND THEN
    RETURN;
  END IF;

  IF v_nama IS NULL OR v_role IS NULL OR v_kelas IS NULL THEN
    SELECT u.nama, u.role, u.kelas
    INTO v_u
    FROM public.users u
    WHERE u.user_id = v_uid
    LIMIT 1;

    IF FOUND THEN
      v_nama := COALESCE(v_nama, NULLIF(TRIM(COALESCE(v_u.nama, '')), ''), v_uid);
      v_role := COALESCE(v_role, NULLIF(TRIM(COALESCE(v_u.role, '')), ''), 'Siswa');
      v_kelas := COALESCE(v_kelas, NULLIF(TRIM(COALESCE(v_u.kelas, '')), ''), '-');
    END IF;
  END IF;

  IF v_exam_id <> '' AND v_exam_subject = '' THEN
    SELECT COALESCE(TRIM(e.subject), '')
    INTO v_exam_subject
    FROM public.exams e
    WHERE e.exam_id = v_exam_id
    LIMIT 1;
    v_exam_subject := COALESCE(v_exam_subject, '');
  END IF;

  INSERT INTO public.user_presence (
    user_id,
    nama,
    role,
    kelas,
    activity,
    current_path,
    exam_id,
    exam_subject,
    device_label,
    last_seen_at,
    login_at
  )
  VALUES (
    v_uid,
    COALESCE(v_nama, v_uid),
    COALESCE(v_role, 'Siswa'),
    COALESCE(v_kelas, '-'),
    v_activity,
    v_path,
    v_exam_id,
    COALESCE(v_exam_subject, ''),
    v_device,
    v_now,
    v_now
  )
  ON CONFLICT (user_id) DO UPDATE SET
    nama = COALESCE(NULLIF(EXCLUDED.nama, ''), public.user_presence.nama),
    role = COALESCE(NULLIF(EXCLUDED.role, ''), public.user_presence.role),
    kelas = COALESCE(NULLIF(EXCLUDED.kelas, ''), public.user_presence.kelas),
    activity = EXCLUDED.activity,
    current_path = CASE
      WHEN EXCLUDED.current_path <> '' THEN EXCLUDED.current_path
      ELSE public.user_presence.current_path
    END,
    exam_id = CASE
      WHEN EXCLUDED.exam_id <> '' THEN EXCLUDED.exam_id
      WHEN EXCLUDED.current_path LIKE '/dashboard%' THEN ''
      ELSE public.user_presence.exam_id
    END,
    exam_subject = CASE
      WHEN EXCLUDED.exam_subject <> '' THEN EXCLUDED.exam_subject
      WHEN EXCLUDED.current_path LIKE '/dashboard%' THEN ''
      ELSE public.user_presence.exam_subject
    END,
    device_label = CASE
      WHEN EXCLUDED.device_label <> '' THEN EXCLUDED.device_label
      ELSE public.user_presence.device_label
    END,
    last_seen_at = v_now,
    login_at = CASE
      WHEN public.user_presence.last_seen_at < (v_now - INTERVAL '5 minutes') THEN v_now
      ELSE public.user_presence.login_at
    END;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_user_presence_v1(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_user_presence_v1(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- Fungsi pembersihan baris usang pada tabel presence agar ukuran tetap ringkas (~300 baris)
CREATE OR REPLACE FUNCTION public.prune_stale_user_presence_v1(p_max_age_seconds INTEGER DEFAULT 900)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted INTEGER := 0;
  v_safe_seconds INTEGER := GREATEST(COALESCE(p_max_age_seconds, 900), 180);
BEGIN
  DELETE FROM public.user_presence
  WHERE last_seen_at < (NOW() - make_interval(secs => v_safe_seconds));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_stale_user_presence_v1(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_stale_user_presence_v1(INTEGER) TO service_role;
