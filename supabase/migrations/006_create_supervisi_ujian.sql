-- Tabel supervisi administrasi & kualitas soal oleh Kepala Sekolah.

CREATE TABLE IF NOT EXISTS public.supervisi_ujian (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  teacher_user_id TEXT NOT NULL UNIQUE REFERENCES public.users(user_id) ON DELETE CASCADE,
  teacher_name TEXT NOT NULL DEFAULT '',
  assessor_user_id TEXT NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  assessor_name TEXT NOT NULL DEFAULT '',
  items_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_score INTEGER NOT NULL DEFAULT 0,
  max_score INTEGER NOT NULL DEFAULT 60,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_supervisi_ujian_teacher_user_id
  ON public.supervisi_ujian(teacher_user_id);

CREATE INDEX IF NOT EXISTS idx_supervisi_ujian_updated_at
  ON public.supervisi_ujian(updated_at DESC);

ALTER TABLE public.supervisi_ujian ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'supervisi_ujian'
      AND policyname = 'service_role_all_supervisi_ujian'
  ) THEN
    CREATE POLICY service_role_all_supervisi_ujian
      ON public.supervisi_ujian
      FOR ALL
      USING (true);
  END IF;
END $$;
