-- Tambah kolom soal, opsi jawaban, dan kunci jawaban ke tabel kisi_kisi
ALTER TABLE kisi_kisi
  ADD COLUMN IF NOT EXISTS soal TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS opsi_jawaban TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS kunci_jawaban TEXT DEFAULT '';

