-- Tambah kolom refleksi supervisi.

ALTER TABLE public.supervisi_ujian
  ADD COLUMN IF NOT EXISTS feedback_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS follow_up_text TEXT NOT NULL DEFAULT '';

ALTER TABLE public.supervisi_ujian
  ALTER COLUMN max_score SET DEFAULT 52;
