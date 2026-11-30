-- ============================================================
-- MIGRATION 011: SCALE OPTIMIZATIONS FOR 300+ CONCURRENT USERS
-- 1) Hapus 4 indeks duplikat untuk meringankan beban tulis WAL & RAM buffer.
-- 2) Tambah indeks parsial & komposit untuk query hot-path monitor, logs, & responses.
-- 3) Set fillfactor agar update autosave & session_token memanfaatkan HOT update.
-- 4) Tambah fungsi RPC ringan (khusus service_role) untuk memangkas round-trip DB
--    tanpa mengubah business logic sedikit pun.
-- ============================================================

-- 1. Pastikan indeks komposit pengganti sudah ada sebelum menghapus indeks duplikat
CREATE INDEX IF NOT EXISTS idx_questions_exam_id_created_at
  ON public.questions (exam_id, created_at);

CREATE INDEX IF NOT EXISTS idx_exams_status_start_date
  ON public.exams (status, start_date DESC);

CREATE INDEX IF NOT EXISTS idx_users_lower_user_id
  ON public.users (LOWER(user_id));

-- Hapus indeks yang 100% redundan dengan UNIQUE constraint / composite index prefix kiri
DROP INDEX IF EXISTS public.idx_responses_user_exam;
DROP INDEX IF EXISTS public.idx_questions_exam_id;
DROP INDEX IF EXISTS public.idx_exams_status;
DROP INDEX IF EXISTS public.idx_supervisi_ujian_teacher_user_id;

-- 2. Tambah indeks parsial & komposit untuk jalur kritis 300+ pengguna serentak
-- Mempercepat monitor pelanggaran & rate-limit violation tanpa memindai log non-pelanggaran
CREATE INDEX IF NOT EXISTS idx_logs_exam_violation_only
  ON public.logs (exam_id, user_id, created_at DESC)
  WHERE violation_count > 0;

-- Mempercepat pemuatan daftar siswa aktif per kelas pada Monitor & Audit Distribusi
CREATE INDEX IF NOT EXISTS idx_users_siswa_active_kelas
  ON public.users (kelas, user_id)
  WHERE role = 'Siswa' AND is_active = TRUE;

-- Mempercepat rekap status per exam_id (monitor-active-summary, subject-score-stats, item-analysis)
CREATE INDEX IF NOT EXISTS idx_responses_exam_status
  ON public.responses (exam_id, status);

-- 3. Optimasi fillfactor untuk mendukung PostgreSQL HOT (Heap-Only Tuple) updates
--    pada tabel yang sering di-UPDATE saat ujian berlangsung (responses & users.session_token)
ALTER TABLE public.responses SET (fillfactor = 80);
ALTER TABLE public.users SET (fillfactor = 85);

-- 4. RPC: Lookup user case-insensitive memakai indeks LOWER(user_id) (menghindari ILIKE seq-scan)
CREATE OR REPLACE FUNCTION public.find_user_by_id_ci(p_user_id TEXT)
RETURNS SETOF public.users
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT u.*
  FROM public.users u
  WHERE LOWER(u.user_id) = LOWER(TRIM(COALESCE(p_user_id, '')))
  LIMIT 3;
$$;

REVOKE ALL ON FUNCTION public.find_user_by_id_ci(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_user_by_id_ci(TEXT) TO service_role;

-- 5. RPC: Ambil ringkasan respons monitor tanpa mentransfer kolom besar answers_json
--    Menghitung jumlah kunci terjawab identik dengan filter JS (v !== null && v !== '' && v !== undefined)
CREATE OR REPLACE FUNCTION public.get_exam_monitor_responses(p_exam_id TEXT)
RETURNS TABLE (
  response_id TEXT,
  user_id TEXT,
  status TEXT,
  start_time TIMESTAMPTZ,
  submit_time TIMESTAMPTZ,
  score NUMERIC,
  answers_count INTEGER
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    r.response_id,
    r.user_id,
    r.status,
    r.start_time,
    r.submit_time,
    COALESCE(r.score, 0) AS score,
    CASE
      WHEN r.answers_json IS NOT NULL AND jsonb_typeof(r.answers_json) = 'object' THEN (
        SELECT COUNT(*)::INTEGER
        FROM jsonb_each(r.answers_json) AS kv(k, v)
        WHERE kv.v IS NOT NULL
          AND jsonb_typeof(kv.v) <> 'null'
          AND kv.v <> '""'::jsonb
      )
      ELSE 0
    END AS answers_count
  FROM public.responses r
  WHERE r.exam_id = p_exam_id;
$$;

REVOKE ALL ON FUNCTION public.get_exam_monitor_responses(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_exam_monitor_responses(TEXT) TO service_role;

-- 6. RPC: Autosave atomik 1 round-trip (validasi sesi + cek status/deadline + update answers_json)
--    Scoring saat expired tetap dijalankan di TypeScript (finalizeResponseWithScoring) agar 100% konsisten.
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
  -- 1) Validasi sesi user (identik dengan verifySessionUser requireActive=true, requiredRole='Siswa')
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

  -- 2) Ambil metadata response siswa (tanpa membaca TOAST answers_json kecuali saat expired);
  --    jika belum ada, inisialisasi secara atomik (tanpa error 23505 duplicate key)
  SELECT r.response_id, r.status, r.start_time
  INTO v_resp
  FROM public.responses r
  WHERE r.user_id = v_user.user_id
    AND r.exam_id = p_exam_id
  LIMIT 1;

  IF NOT FOUND THEN
    v_new_response_id := 'RSP-' || (EXTRACT(EPOCH FROM v_now) * 1000)::BIGINT::TEXT || '-' || FLOOR(RANDOM() * 1000)::INT::TEXT;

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

  -- 3) Hard deadline server: LEAST(start_time + durasi, exam_end_date)
  v_duration_deadline := COALESCE(v_resp.start_time, v_now) + make_interval(mins => v_safe_duration);
  IF p_exam_end_date IS NOT NULL THEN
    v_deadline := LEAST(v_duration_deadline, p_exam_end_date);
  ELSE
    v_deadline := v_duration_deadline;
  END IF;

  IF v_now >= v_deadline THEN
    RETURN QUERY
      SELECT 'expired'::TEXT, r.response_id, COALESCE(r.answers_json, '{}'::jsonb)
      FROM public.responses r
      WHERE r.response_id = v_resp.response_id
      LIMIT 1;
    RETURN;
  END IF;

  -- 4) Update jawaban selama belum deadline dan belum berubah status
  UPDATE public.responses
  SET answers_json = v_safe_answers
  WHERE public.responses.response_id = v_resp.response_id
    AND LOWER(TRIM(COALESCE(public.responses.status, ''))) NOT IN ('curang', 'completed');

  RETURN QUERY SELECT 'success'::TEXT, v_resp.response_id, NULL::JSONB;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_student_response_v1(TEXT, TEXT, TEXT, JSONB, INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_student_response_v1(TEXT, TEXT, TEXT, JSONB, INTEGER, TIMESTAMPTZ) TO service_role;
