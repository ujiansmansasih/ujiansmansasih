-- Tambah metadata tempat dan tanggal supervisi.

ALTER TABLE public.supervisi_ujian
  ADD COLUMN IF NOT EXISTS supervisi_place TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supervisi_date DATE;
