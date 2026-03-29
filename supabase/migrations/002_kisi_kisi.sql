-- Table administrasi kisi-kisi soal untuk Guru/Admin
CREATE TABLE IF NOT EXISTS kisi_kisi (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  kisi_id TEXT UNIQUE NOT NULL,
  subject TEXT NOT NULL,
  kelas TEXT NOT NULL,
  tujuan_pembelajaran TEXT NOT NULL,
  materi_pokok TEXT NOT NULL,
  indikator_soal TEXT NOT NULL,
  soal TEXT DEFAULT '',
  opsi_jawaban TEXT DEFAULT '',
  kunci_jawaban TEXT DEFAULT '',
  level_kognitif TEXT DEFAULT '-',
  bentuk_soal TEXT DEFAULT '-',
  nomor_soal TEXT DEFAULT '-',
  bobot NUMERIC DEFAULT 0,
  catatan TEXT DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(user_id),
  updated_by TEXT NOT NULL REFERENCES users(user_id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE kisi_kisi ENABLE ROW LEVEL SECURITY;
CREATE POLICY "service_role_all" ON kisi_kisi FOR ALL USING (true);

CREATE INDEX IF NOT EXISTS idx_kisi_kisi_subject_kelas ON kisi_kisi(subject, kelas);
CREATE INDEX IF NOT EXISTS idx_kisi_kisi_created_by ON kisi_kisi(created_by);
