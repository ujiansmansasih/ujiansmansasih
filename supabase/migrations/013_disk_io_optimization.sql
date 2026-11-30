-- ============================================================
-- MIGRATION 013: SUPABASE DISK IO BUDGET OPTIMIZATION
-- Berdasarkan diagnosa live pg_stat_statements & pg_stat_user_tables:
-- 1) Hilangkan External Merge Sort ke disk (540 MB temp write + 512 MB temp read)
--    pada question_bank ORDER BY created_at ASC dengan indeks (created_at, id)
--    dan (jenis_ujian, created_at, id).
-- 2) Hilangkan sequential scan + sort pada kisi_kisi (ORDER BY updated_at DESC)
--    dan exams (ORDER BY created_at DESC).
-- 3) Turunkan write amplification / WAL FPI pada responses, logs, question_bank,
--    dan kisi_kisi dengan fillfactor optimal agar HOT updates maksimal.
-- 4) Tambah guard `answers_json IS DISTINCT FROM v_safe_answers` di
--    sync_student_response_v1 agar autosave no-op menghasilkan 0 byte WAL & 0 TOAST write.
-- ============================================================

-- 1. Indeks anti disk-sort untuk question_bank, kisi_kisi, dan exams
CREATE INDEX IF NOT EXISTS idx_qbank_created_at_id
  ON public.question_bank (created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_qbank_jenis_created_at
  ON public.question_bank (jenis_ujian, created_at ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_kisi_kisi_updated_at
  ON public.kisi_kisi (updated_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_kisi_kisi_jenis_updated_at
  ON public.kisi_kisi (jenis_ujian, updated_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_exams_jenis_created_at
  ON public.exams (jenis_ujian, created_at DESC);

-- 2. Optimalkan fillfactor tabel yang sering di-UPDATE untuk memperbanyak HOT update (hemat WAL & index IO)
ALTER TABLE public.responses SET (fillfactor = 70);
ALTER TABLE public.logs SET (fillfactor = 85);
ALTER TABLE public.question_bank SET (fillfactor = 90);
ALTER TABLE public.kisi_kisi SET (fillfactor = 85);

-- 3. Perbarui sync_student_response_v1 agar skip UPDATE jika answers_json tidak berubah (0 WAL / 0 TOAST write)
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

  IF v_now >= (v_deadline + INTERVAL '15 seconds') THEN
    RETURN QUERY
      SELECT 'expired'::TEXT, r.response_id, COALESCE(r.answers_json, '{}'::jsonb)
      FROM public.responses r
      WHERE r.response_id = v_resp.response_id
      LIMIT 1;
    RETURN;
  END IF;

  -- Hanya lakukan UPDATE jika answers_json benar-benar berubah (hemat TOAST & WAL Disk IO)
  UPDATE public.responses
  SET answers_json = v_safe_answers
  WHERE public.responses.response_id = v_resp.response_id
    AND LOWER(TRIM(COALESCE(public.responses.status, ''))) NOT IN ('curang', 'completed')
    AND public.responses.answers_json IS DISTINCT FROM v_safe_answers;

  RETURN QUERY SELECT 'success'::TEXT, v_resp.response_id, NULL::JSONB;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_student_response_v1(TEXT, TEXT, TEXT, JSONB, INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_student_response_v1(TEXT, TEXT, TEXT, JSONB, INTEGER, TIMESTAMPTZ) TO service_role;

-- 4. Perbarui statistik planner agar indeks baru langsung digunakan
ANALYZE public.question_bank;
ANALYZE public.kisi_kisi;
ANALYZE public.exams;
ANALYZE public.responses;
ANALYZE public.logs;
