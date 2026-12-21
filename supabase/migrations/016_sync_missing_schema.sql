-- ============================================================
-- MIGRATION 016: SINKRONISASI KOLOM & TABEL YANG BELUM ADA
-- Menambahkan kolom jenis_ujian pada exams & kisi_kisi,
-- serta tabel question_bank agar skema 100% sinkron.
-- ============================================================

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS jenis_ujian TEXT;

ALTER TABLE public.kisi_kisi
  ADD COLUMN IF NOT EXISTS jenis_ujian TEXT;

CREATE TABLE IF NOT EXISTS public.question_bank (
  id             UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  bank_id        TEXT UNIQUE NOT NULL,
  subject        TEXT NOT NULL,
  kelas          TEXT NOT NULL,
  type           TEXT NOT NULL CHECK (type IN ('PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai')),
  content        TEXT NOT NULL,
  image_url      TEXT DEFAULT '',
  options        JSONB DEFAULT '[]',
  correct_answer TEXT DEFAULT '',
  is_required    BOOLEAN DEFAULT TRUE,
  point          NUMERIC DEFAULT 10,
  tags           TEXT[] DEFAULT '{}',
  created_by     TEXT DEFAULT '',
  jenis_ujian    TEXT,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.question_bank ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'question_bank'
      AND policyname = 'service_role_all'
  ) THEN
    CREATE POLICY "service_role_all" ON public.question_bank FOR ALL USING (true);
  END IF;
END $$;

REVOKE ALL ON TABLE public.question_bank FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.question_bank TO service_role;
