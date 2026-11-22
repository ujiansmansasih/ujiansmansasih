-- ============================================================
-- MIGRATION 010: HARDEN ROW LEVEL SECURITY & LOGIN QUERY INDEXES
-- 1) Menutup akses langsung role anon/authenticated via Supabase PostgREST
--    (seluruh akses data hanya melalui API server memakai service_role).
-- 2) Menambahkan index untuk lookup login, validasi jadwal ujian, dan hitung soal.
-- ============================================================

DO $$
DECLARE
  target_tables TEXT[] := ARRAY[
    'users',
    'exams',
    'questions',
    'responses',
    'logs',
    'config',
    'master_data',
    'images',
    'kisi_kisi',
    'supervisi_ujian',
    'question_bank'
  ];
  tbl TEXT;
  pol RECORD;
BEGIN
  FOREACH tbl IN ARRAY target_tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);

      -- Hapus seluruh policy lama (termasuk policy USING (true) tanpa TO service_role)
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;

      -- Defense-in-depth: cabut hak akses tabel dari PUBLIC, anon, dan authenticated
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', tbl);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', tbl);

      -- Izinkan akses penuh hanya untuk service_role (server-side supabaseAdmin)
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        'service_role_only_' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- Index untuk mempercepat lookup user_id case-insensitive saat login & check-role
CREATE INDEX IF NOT EXISTS idx_users_lower_user_id
  ON public.users (LOWER(user_id));

-- Index untuk query window jadwal ujian di login & check-role
CREATE INDEX IF NOT EXISTS idx_exams_start_date
  ON public.exams (start_date DESC);

-- Composite index untuk landing page & filter periode ujian aktif
CREATE INDEX IF NOT EXISTS idx_exams_jenis_status_start
  ON public.exams (jenis_ujian, status, start_date);

-- Composite index untuk query soal per exam_id
CREATE INDEX IF NOT EXISTS idx_questions_exam_id_created_at
  ON public.questions (exam_id, created_at);
