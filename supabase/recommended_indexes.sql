-- ============================================================
-- RECOMMENDED INDEXES (AMAN / NON-DESTRUKTIF)
-- Jalankan manual di Supabase SQL Editor bila belum ada.
-- Menggunakan CREATE INDEX IF NOT EXISTS agar idempoten dan tidak mengubah data.
-- ============================================================

-- 1. Tabel questions: mempercepat pengambilan soal per ujian terurut berdasarkan created_at
-- Digunakan oleh: /api/questions, /api/exams/questions, /api/responses/detail, /api/responses/item-analysis
CREATE INDEX IF NOT EXISTS idx_questions_exam_id_created_at
  ON public.questions (exam_id, created_at ASC);

-- 2. Tabel responses: mempercepat filter monitor ujian per exam_id & status, serta lookup siswa
-- Digunakan oleh: /api/monitor-students, /api/monitor-active-summary, /api/responses/results
CREATE INDEX IF NOT EXISTS idx_responses_exam_id_status
  ON public.responses (exam_id, status);

CREATE INDEX IF NOT EXISTS idx_responses_user_id_exam_id
  ON public.responses (user_id, exam_id);

-- 3. Tabel logs: mempercepat audit trail pelanggaran siswa per ujian
-- Digunakan oleh: /api/responses/audit-trail
CREATE INDEX IF NOT EXISTS idx_logs_user_exam_created_at
  ON public.logs (user_id, exam_id, created_at ASC);

-- 4. Tabel question_bank: mempercepat filter per mapel & jenis_ujian
-- Digunakan oleh: /api/question-bank, /api/question-bank/sync-package, /api/question-bank/duplicate
CREATE INDEX IF NOT EXISTS idx_question_bank_subject_jenis
  ON public.question_bank (subject, jenis_ujian);

-- 5. Tabel user_device_telemetry: mempercepat daftar telemetri 24 jam terakhir (hanya dibuat jika tabel sudah dimigrasi)
-- Digunakan oleh: listAllDeviceTelemetry (/api/admin/location-monitor, /api/presence/online)
DO $$
BEGIN
  IF to_regclass('public.user_device_telemetry') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_user_device_telemetry_updated_at
      ON public.user_device_telemetry (updated_at DESC);
  END IF;
END $$;
