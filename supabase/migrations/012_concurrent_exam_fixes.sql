-- ============================================================
-- MIGRATION 012: CONCURRENT EXAM BUG FIXES & SINGLE-ROUND-TRIP INIT RPC
-- 1) Perbaiki race condition deadline antara sync vs submit (selaraskan grace 15 detik
--    agar sync di detik ke-0 habis waktu tidak menimpa/mengunci jawaban lama sebelum
--    auto-submit siswa yang membawa jawaban terbaru masuk).
-- 2) Gunakan UUID acak pada pembuatan response_id di RPC agar bebas kolisi 23505 saat
--    ratusan siswa memulai ujian di milidetik yang sama.
-- 3) Tambah RPC init_student_exam_session_v1 (gabung verifikasi sesi + inisialisasi
--    response atomik + baca snapshot audit distribusi soal dalam 1 round-trip DB).
-- 4) Tambah indeks FK supervisi_ujian(assessor_user_id) & bersihkan indeks duplikat question_bank.
-- ============================================================

-- 1. Indeks FK yang direkomendasikan Supabase Performance Advisor
CREATE INDEX IF NOT EXISTS idx_supervisi_ujian_assessor_user_id
  ON public.supervisi_ujian (assessor_user_id);

-- 2. Bersihkan 3 indeks identik/duplikat pada question_bank (menyisakan idx_qbank_*)
DO $$
BEGIN
  IF to_regclass('public.idx_qbank_kelas') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.idx_bank_kelas;
  END IF;
  IF to_regclass('public.idx_qbank_subject') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.idx_bank_subject;
  END IF;
  IF to_regclass('public.idx_qbank_type') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.idx_bank_type;
  END IF;
END $$;

-- 3. Perbarui sync_student_response_v1:
--    - ID response bebas kolisi (memakai gen_random_uuid)
--    - Selaraskan batas auto-expire sync dengan grace submit 15 detik agar tidak mengunci
--      jawaban lama saat auto-submit siswa sedang dalam perjalanan (jitter 0-10 detik).
CREATE OR REPLACE FUNCTION public.sync_student_response_v1(
  p_user_id TEXT,
  p_token TEXT,
  p_exam_id TEXT,
  p_answers JSONB,
  p_duration_minutes INTEGER,
  p_exam_end_date TIMESTAMPTZ
)
RETURNS TABLE (
  outcome TEXT,
  response_id TEXT,
  existing_answers JSONB
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user RECORD;
  v_resp RECORD;
  v_now TIMESTAMPTZ := NOW();
  v_safe_answers JSONB := CASE
    WHEN p_answers IS NOT NULL AND jsonb_typeof(p_answers) = 'object' THEN p_answers
    ELSE '{}'::jsonb
  END;
  v_safe_duration INTEGER := GREATEST(COALESCE(p_duration_minutes, 0), 0);
  v_duration_deadline TIMESTAMPTZ;
  v_deadline TIMESTAMPTZ;
  v_status_lower TEXT;
  v_new_response_id TEXT;
BEGIN
  SELECT u.user_id, u.role, u.session_token, u.is_active
  INTO v_user
  FROM public.users u
  WHERE u.user_id = TRIM(COALESCE(p_user_id, ''))
  LIMIT 1;

  IF NOT FOUND
     OR COALESCE(v_user.is_active, FALSE) IS NOT TRUE
     OR v_user.role <> 'Siswa'
     OR TRIM(COALESCE(v_user.session_token, '')) <> TRIM(COALESCE(p_token, '')) THEN
    RETURN QUERY SELECT 'session_invalid'::TEXT, NULL::TEXT, NULL::JSONB;
    RETURN;
  END IF;

  SELECT r.response_id, r.status, r.start_time
  INTO v_resp
  FROM public.responses r
  WHERE r.user_id = v_user.user_id
    AND r.exam_id = p_exam_id
  LIMIT 1;

  IF NOT FOUND THEN
    v_new_response_id := 'RSP-' || (EXTRACT(EPOCH FROM v_now) * 1000)::BIGINT::TEXT || '-' || SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 8);

    INSERT INTO public.responses (
      response_id,
      user_id,
      exam_id,
      answers_json,
      score,
      start_time,
      status
    )
    VALUES (
      v_new_response_id,
      v_user.user_id,
      p_exam_id,
      v_safe_answers,
      0,
      v_now,
      'In Progress'
    )
    ON CONFLICT (user_id, exam_id) DO NOTHING;

    SELECT r.response_id, r.status, r.start_time
    INTO v_resp
    FROM public.responses r
    WHERE r.user_id = v_user.user_id
      AND r.exam_id = p_exam_id
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN QUERY SELECT 'init_failed'::TEXT, NULL::TEXT, NULL::JSONB;
      RETURN;
    END IF;
  END IF;

  v_status_lower := LOWER(TRIM(COALESCE(v_resp.status, '')));
  IF v_status_lower = 'curang' THEN
    RETURN QUERY SELECT 'blocked'::TEXT, v_resp.response_id, NULL::JSONB;
    RETURN;
  END IF;

  IF v_status_lower = 'completed' THEN
    RETURN QUERY SELECT 'completed'::TEXT, v_resp.response_id, NULL::JSONB;
    RETURN;
  END IF;

  v_duration_deadline := COALESCE(v_resp.start_time, v_now) + make_interval(mins => v_safe_duration);
  IF p_exam_end_date IS NOT NULL THEN
    v_deadline := LEAST(v_duration_deadline, p_exam_end_date);
  ELSE
    v_deadline := v_duration_deadline;
  END IF;

  -- Jika melewati hard deadline + 15 detik grace submit, barulah paksa finalisasi dari DB
  IF v_now >= (v_deadline + INTERVAL '15 seconds') THEN
    RETURN QUERY
      SELECT 'expired'::TEXT, r.response_id, COALESCE(r.answers_json, '{}'::jsonb)
      FROM public.responses r
      WHERE r.response_id = v_resp.response_id
      LIMIT 1;
    RETURN;
  END IF;

  -- Selama masih sebelum batas akhir + 15 detik grace submit, simpan jawaban terbaru siswa
  -- tanpa mengunci status Completed lebih dulu agar auto-submit klien (jitter 0-10s) tetap menang bersih.
  UPDATE public.responses
  SET answers_json = v_safe_answers
  WHERE public.responses.response_id = v_resp.response_id
    AND LOWER(TRIM(COALESCE(public.responses.status, ''))) NOT IN ('curang', 'completed');

  RETURN QUERY SELECT 'success'::TEXT, v_resp.response_id, NULL::JSONB;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_student_response_v1(TEXT, TEXT, TEXT, JSONB, INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_student_response_v1(TEXT, TEXT, TEXT, JSONB, INTEGER, TIMESTAMPTZ) TO service_role;

-- 4. RPC Baru: Inisialisasi & Muat Sesi Soal Siswa dalam 1 Round-Trip DB
--    Menggabungkan: verifySessionUser + SELECT/INSERT responses + SELECT audit distribusi log
CREATE OR REPLACE FUNCTION public.init_student_exam_session_v1(
  p_user_id TEXT,
  p_token TEXT,
  p_exam_id TEXT,
  p_audit_log_id TEXT
)
RETURNS TABLE (
  outcome TEXT,
  response_id TEXT,
  answers_json JSONB,
  status TEXT,
  start_time TIMESTAMPTZ,
  audit_details TEXT
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user RECORD;
  v_resp RECORD;
  v_audit_details TEXT := NULL;
  v_now TIMESTAMPTZ := NOW();
  v_new_response_id TEXT;
BEGIN
  -- 1) Validasi sesi aktif siswa
  SELECT u.user_id, u.role, u.session_token, u.is_active
  INTO v_user
  FROM public.users u
  WHERE u.user_id = TRIM(COALESCE(p_user_id, ''))
  LIMIT 1;

  IF NOT FOUND
     OR COALESCE(v_user.is_active, FALSE) IS NOT TRUE
     OR v_user.role <> 'Siswa'
     OR TRIM(COALESCE(v_user.session_token, '')) <> TRIM(COALESCE(p_token, '')) THEN
    RETURN QUERY SELECT 'session_invalid'::TEXT, NULL::TEXT, NULL::JSONB, NULL::TEXT, NULL::TIMESTAMPTZ, NULL::TEXT;
    RETURN;
  END IF;

  -- 2) Ambil atau buat baris responses secara atomik dengan ID bebas kolisi
  SELECT r.response_id, r.answers_json, r.status, r.start_time
  INTO v_resp
  FROM public.responses r
  WHERE r.user_id = v_user.user_id
    AND r.exam_id = p_exam_id
  LIMIT 1;

  IF NOT FOUND THEN
    v_new_response_id := 'RSP-' || (EXTRACT(EPOCH FROM v_now) * 1000)::BIGINT::TEXT || '-' || SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FROM 1 FOR 8);

    INSERT INTO public.responses (
      response_id,
      user_id,
      exam_id,
      answers_json,
      score,
      start_time,
      status
    )
    VALUES (
      v_new_response_id,
      v_user.user_id,
      p_exam_id,
      '{}'::jsonb,
      0,
      v_now,
      'In Progress'
    )
    ON CONFLICT (user_id, exam_id) DO NOTHING;

    SELECT r.response_id, r.answers_json, r.status, r.start_time
    INTO v_resp
    FROM public.responses r
    WHERE r.user_id = v_user.user_id
      AND r.exam_id = p_exam_id
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN QUERY SELECT 'init_failed'::TEXT, NULL::TEXT, NULL::JSONB, NULL::TEXT, NULL::TIMESTAMPTZ, NULL::TEXT;
      RETURN;
    END IF;
  END IF;

  -- 3) Ambil snapshot audit distribusi soal jika sudah pernah dibuat sebelumnya
  IF p_audit_log_id IS NOT NULL AND LENGTH(TRIM(p_audit_log_id)) > 0 THEN
    SELECT l.details
    INTO v_audit_details
    FROM public.logs l
    WHERE l.log_id = p_audit_log_id
    LIMIT 1;
  END IF;

  RETURN QUERY SELECT
    'ok'::TEXT,
    v_resp.response_id,
    COALESCE(v_resp.answers_json, '{}'::jsonb),
    v_resp.status,
    v_resp.start_time,
    v_audit_details;
END;
$$;

REVOKE ALL ON FUNCTION public.init_student_exam_session_v1(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.init_student_exam_session_v1(TEXT, TEXT, TEXT, TEXT) TO service_role;
