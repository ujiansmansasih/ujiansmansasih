-- ============================================================
-- UJIAN ONLINE - SUPABASE DATABASE SCHEMA
-- Migrasi dari Google Sheets ke PostgreSQL
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- TABLE: users
-- Menggantikan Sheet "Users"
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id          UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id     TEXT UNIQUE NOT NULL,          -- ADM001, SIS001, GUR001
  nama        TEXT NOT NULL,
  password    TEXT NOT NULL,                  -- Plain text (sama seperti GAS)
  role        TEXT NOT NULL CHECK (role IN ('Admin', 'Guru', 'Siswa')),
  kelas       TEXT DEFAULT '-',               -- Untuk Guru: format "Mapel:Kelas,Mapel:Kelas"
  session_token TEXT DEFAULT '',
  is_active   BOOLEAN DEFAULT TRUE,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- TABLE: exams
-- Menggantikan Sheet "Exams"
-- ============================================================
CREATE TABLE IF NOT EXISTS exams (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  exam_id       TEXT UNIQUE NOT NULL,         -- EXM-MATEMATIKA_1234
  subject       TEXT NOT NULL,
  kelas         TEXT NOT NULL,               -- Bisa multi-kelas: "X-A,X-B"
  start_date    TIMESTAMPTZ NOT NULL,
  duration      INTEGER NOT NULL DEFAULT 60, -- Durasi dalam menit
  pin           TEXT NOT NULL,
  status        TEXT DEFAULT 'Non-Aktif' CHECK (status IN ('Aktif', 'Non-Aktif', 'Completed')),
  end_date      TIMESTAMPTZ NOT NULL,
  shuffle_config JSONB DEFAULT '{"PG":false,"PG_KOMPLEKS":false,"BS":false,"JODOH":false,"Esai":false}',
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- TABLE: questions
-- Menggantikan Sheet "Questions"
-- ============================================================
CREATE TABLE IF NOT EXISTS questions (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  question_id   TEXT UNIQUE NOT NULL,        -- Q-1234567890
  exam_id       TEXT NOT NULL REFERENCES exams(exam_id) ON DELETE CASCADE,
  type          TEXT NOT NULL CHECK (type IN ('PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai')),
  content       TEXT NOT NULL,              -- HTML dari TinyMCE
  image_url     TEXT DEFAULT '',
  options       JSONB DEFAULT '[]',          -- Array opsi jawaban
  correct_answer TEXT DEFAULT '',            -- Kunci jawaban
  is_required   BOOLEAN DEFAULT TRUE,
  point         NUMERIC DEFAULT 10,          -- Bobot nilai per soal
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- TABLE: responses
-- Menggantikan Sheet "Responses"
-- ============================================================
CREATE TABLE IF NOT EXISTS responses (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  response_id   TEXT UNIQUE NOT NULL,        -- RSP-1234567890
  user_id       TEXT NOT NULL REFERENCES users(user_id),
  exam_id       TEXT NOT NULL REFERENCES exams(exam_id),
  answers_json  JSONB DEFAULT '{}',          -- {"Q-001": "Jakarta", ...}
  score         NUMERIC DEFAULT 0,
  start_time    TIMESTAMPTZ DEFAULT NOW(),
  submit_time   TIMESTAMPTZ,
  status        TEXT DEFAULT 'In Progress' CHECK (status IN ('In Progress', 'Completed', 'Curang')),
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, exam_id)
);

-- ============================================================
-- TABLE: logs
-- Menggantikan Sheet "Logs" (violation / kecurangan)
-- ============================================================
CREATE TABLE IF NOT EXISTS logs (
  id            UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  log_id        TEXT UNIQUE NOT NULL,
  user_id       TEXT NOT NULL,
  exam_id       TEXT NOT NULL,
  violation_count INTEGER DEFAULT 1,
  details       TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- TABLE: config
-- Menggantikan Sheet "Konfigurasi"
-- ============================================================
CREATE TABLE IF NOT EXISTS config (
  id    UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  key   TEXT UNIQUE NOT NULL,
  value TEXT NOT NULL
);

-- ============================================================
-- TABLE: master_data
-- Menggantikan Sheet "Master_Data"
-- ============================================================
CREATE TABLE IF NOT EXISTS master_data (
  id        UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  list_kelas TEXT[] DEFAULT '{}',
  list_mapel TEXT[] DEFAULT '{}'
);

-- ============================================================
-- TABLE: images
-- Menggantikan Sheet "Gambar" (Sudah pakai Supabase Storage)
-- ============================================================
CREATE TABLE IF NOT EXISTS images (
  id          UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  file_name   TEXT NOT NULL,
  storage_path TEXT NOT NULL,             -- path di Supabase Storage
  public_url  TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE config ENABLE ROW LEVEL SECURITY;

-- Policy: semua akses melalui service_role (API Next.js)
-- Frontend TIDAK langsung akses DB, semua lewat API Routes
CREATE POLICY "service_role_all" ON users FOR ALL USING (true);
CREATE POLICY "service_role_all" ON exams FOR ALL USING (true);
CREATE POLICY "service_role_all" ON questions FOR ALL USING (true);
CREATE POLICY "service_role_all" ON responses FOR ALL USING (true);
CREATE POLICY "service_role_all" ON logs FOR ALL USING (true);
CREATE POLICY "service_role_all" ON config FOR ALL USING (true);

-- ============================================================
-- INDEXES untuk performa
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_questions_exam_id ON questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_responses_user_exam ON responses(user_id, exam_id);
CREATE INDEX IF NOT EXISTS idx_responses_exam_id ON responses(exam_id);
CREATE INDEX IF NOT EXISTS idx_exams_status ON exams(status);
CREATE INDEX IF NOT EXISTS idx_logs_user_exam ON logs(user_id, exam_id);

-- ============================================================
-- SEED DATA DEFAULT
-- ============================================================

-- Config default
INSERT INTO config (key, value) VALUES
  ('app_name', 'PSAJ SMANSASIH'),
  ('app_subtitle', 'Sistem Ujian Online Terintegrasi'),
  ('app_logo', 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/Logo_of_Ministry_of_Education_and_Culture_of_Republic_of_Indonesia.svg/250px-Logo_of_Ministry_of_Education_and_Culture_of_Republic_of_Indonesia.svg.png'),
  ('app_background', 'https://images.unsplash.com/photo-1562774053-701939374585?q=80&w=1986&auto=format&fit=crop'),
  ('show_exam_result', 'true')
ON CONFLICT (key) DO NOTHING;

-- Master data default
INSERT INTO master_data (list_kelas, list_mapel) VALUES (
  ARRAY['X-A','X-B','XI-A','XI-B','XI-C','XII-A','XII-B'],
  ARRAY['Matematika','Bahasa Indonesia','Bahasa Inggris','Fisika','Kimia','Biologi','Sejarah','Geografi','Ekonomi','Informatika','Muatan Lokal']
) ON CONFLICT DO NOTHING;

-- Users default
INSERT INTO users (user_id, nama, password, role, kelas, is_active) VALUES
  ('ADM001', 'Admin Utama',   'admin123',    'Admin', '-', TRUE),
  ('SIS001', 'Indra Wardana', 'siswa123456', 'Siswa', 'X-A', TRUE),
  ('GUR001', 'Muhlas Fauzi',  'guru123',     'Guru',  'Matematika:X-A,Matematika:X-B', TRUE)
ON CONFLICT (user_id) DO NOTHING;

-- Exam demo
INSERT INTO exams (exam_id, subject, kelas, start_date, duration, pin, status, end_date) VALUES (
  'EXM-DEMO-001',
  'Simulasi Ujian AKM & Standar',
  'X-A',
  NOW(),
  60,
  '12345',
  'Aktif',
  NOW() + INTERVAL '7 days'
) ON CONFLICT (exam_id) DO NOTHING;

-- Soal Demo
INSERT INTO questions (question_id, exam_id, type, content, options, correct_answer, is_required, point) VALUES
('Q-001','EXM-DEMO-001','PG','Berapakah hasil dari 5 x 5?','["10","20","25","55","50"]','25',TRUE,10),
('Q-002','EXM-DEMO-001','PG','Ibu kota negara Indonesia saat ini adalah?','["Bandung","Surabaya","Jakarta","Medan","Makassar"]','Jakarta',TRUE,10),
('Q-003','EXM-DEMO-001','BS','Bacalah teks berikut:<br><br>Pemanasan global adalah peningkatan suhu rata-rata atmosfer, laut, dan daratan Bumi. Salah satu dampak utamanya adalah mencairnya es di kutub.','["Global warming menyebabkan suhu bumi menurun.","Es di kutub mencair akibat kenaikan suhu rata-rata.","Perubahan iklim tidak berdampak pada cuaca."]','{"0":"Salah","1":"Benar","2":"Salah"}',TRUE,10),
('Q-004','EXM-DEMO-001','JODOH','Pasangkan Negara berikut dengan Ibu Kotanya:','[{"q":"Jepang","a":"Tokyo"},{"q":"Inggris","a":"London"},{"q":"Prancis","a":"Paris"}]','Auto-Check',TRUE,10),
('Q-005','EXM-DEMO-001','PG','Hewan yang memakan daging disebut?','["Herbivora","Karnivora","Omnivora","Insektivora","Frugivora"]','Karnivora',TRUE,10),
('Q-006','EXM-DEMO-001','BS','Tentukan kebenaran dari pernyataan fisika berikut ini:','["Air mendidih pada suhu 100°C di tekanan standar.","Massa jenis minyak lebih besar daripada air."]','{"0":"Benar","1":"Salah"}',TRUE,10),
('Q-007','EXM-DEMO-001','PG','Komponen komputer yang berfungsi sebagai "otak" pemroses data adalah?','["Monitor","Mouse","CPU","Keyboard","Speaker"]','CPU',TRUE,10),
('Q-008','EXM-DEMO-001','JODOH','Cocokkan operasi matematika berikut dengan hasilnya:','[{"q":"10 + 10","a":"20"},{"q":"5 x 2","a":"10"},{"q":"100 / 2","a":"50"}]','Auto-Check',TRUE,10),
('Q-009','EXM-DEMO-001','Esai','Jelaskan pendapat Anda tentang perkembangan kecerdasan buatan (AI) saat ini.','[]','',FALSE,10),
('Q-010','EXM-DEMO-001','Esai','Tuliskan cita-cita Anda setelah lulus sekolah.','[]','',TRUE,10)
ON CONFLICT (question_id) DO NOTHING;
