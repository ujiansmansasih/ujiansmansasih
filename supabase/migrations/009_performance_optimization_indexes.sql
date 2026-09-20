-- ============================================================
-- MIGRATION 009: PERFORMANCE OPTIMIZATION INDEXES
-- Optimasi performa database PostgreSQL (Supabase) untuk 250+ concurrent users
-- ============================================================

-- 1. Index pada tabel logs untuk mempercepat polling Monitor Realtime (/api/monitor-students)
-- Mempercepat query: SELECT ... FROM logs WHERE exam_id = $1
CREATE INDEX IF NOT EXISTS idx_logs_exam_id ON logs(exam_id);

-- 2. Index pada tabel logs untuk pengurutan & pembersihan riwayat log
-- Mempercepat query: ORDER BY created_at DESC dan penghapusan log berkala
CREATE INDEX IF NOT EXISTS idx_logs_created_at ON logs(created_at DESC);

-- 3. Index pada status respons ujian
-- Mempercepat agregasi status di dashboard monitor (In Progress, Completed, Curang)
CREATE INDEX IF NOT EXISTS idx_responses_status ON responses(status);

-- 4. Composite index pada users berdasarkan role dan status aktif
-- Mempercepat pemuatan daftar siswa aktif pada saat ujian berlangsung
CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active);

-- 5. Composite index pada exams berdasarkan status dan tanggal mulai
-- Mempercepat validasi PIN dan pencarian jadwal ujian aktif
CREATE INDEX IF NOT EXISTS idx_exams_status_start_date ON exams(status, start_date DESC);
