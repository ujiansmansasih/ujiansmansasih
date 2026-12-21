// src/app/api/responses/audit-trail/route.ts
// Digital Forensics & Audit Trail Timeline for Student Exam Sessions

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { parseExamLog } from '@/lib/exam-log';
import { formatDateTimeWib } from '@/lib/timezone';
import { getCachedExamQuestionCount } from '@/lib/exam-schedule-cache';
import {
  evaluateExamIntegrityAnomaly,
  RawExamLogEntry,
  summarizeStudentExamLogs,
} from '@/lib/exam-security';

export interface AuditEventItem {
  id: string;
  timestamp: string;
  formattedTime: string;
  eventType: string;
  title: string;
  description: string;
  badgeColor: string;
  badgeBg: string;
  icon: string;
  meta?: Record<string, unknown>;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const examID = searchParams.get('examID');
    const studentID = searchParams.get('studentID');
    const userID = searchParams.get('userID');
    const token = searchParams.get('token');

    if (!examID || !studentID || !userID || !token) {
      return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const session = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });
    if (!session) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    }

    // Ambil metadata siswa & ujian
    const [userRes, examRes, responseRes, logsRes, totalQuestions] = await Promise.all([
      supabaseAdmin.from('users').select('user_id, nama, kelas').eq('user_id', studentID).maybeSingle(),
      supabaseAdmin.from('exams').select('exam_id, subject, kelas, duration').eq('exam_id', examID).maybeSingle(),
      supabaseAdmin.from('responses').select('response_id, start_time, submit_time, score, status, answers_json').eq('user_id', studentID).eq('exam_id', examID).maybeSingle(),
      supabaseAdmin.from('logs').select('id, log_id, details, created_at').eq('user_id', studentID).eq('exam_id', examID).not('log_id', 'like', 'LOG-AUDIT-DIST-%').order('created_at', { ascending: true }),
      getCachedExamQuestionCount(examID),
    ]);

    const student = userRes.data || { user_id: studentID, nama: studentID, kelas: '-' };
    const exam = examRes.data || { exam_id: examID, subject: 'Ujian', kelas: '-', duration: 0 };
    const response = responseRes.data;
    const rawLogs = logsRes.data || [];

    const events: AuditEventItem[] = [];

    // 1. Event Response Start
    if (response?.start_time) {
      events.push({
        id: `start-${response.response_id}`,
        timestamp: response.start_time,
        formattedTime: formatDateTimeWib(response.start_time),
        eventType: 'EXAM_START',
        title: 'Siswa Memulai Ujian',
        description: `Siswa (${student.nama}) berhasil memverifikasi PIN dan membuka lembar soal ujian. Timer pengerjaan aktif.`,
        badgeColor: 'text-emerald-700',
        badgeBg: 'bg-emerald-50 border-emerald-200',
        icon: 'fa-play',
      });
    }

    // 2. Parse Raw Logs
    for (const row of rawLogs) {
      const parsed = parseExamLog(row.details);
      const at = parsed?.at || row.created_at || new Date().toISOString();
      const eventType = parsed?.eventType || 'SYSTEM_OTHER';
      const msg = parsed?.message || String(row.details || 'Aktivitas tercatat');

      let title = 'Aktivitas Sistem';
      let badgeColor = 'text-slate-700';
      let badgeBg = 'bg-slate-50 border-slate-200';
      let icon = 'fa-circle-info';

      if (eventType === 'VIOLATION_TAB_SWITCH') {
        title = 'Pelanggaran: Pindah Tab / Aplikasi';
        badgeColor = 'text-rose-700';
        badgeBg = 'bg-rose-50 border-rose-200';
        icon = 'fa-triangle-exclamation';
      } else if (eventType === 'VIOLATION_OTHER') {
        title = 'Pelanggaran: Tindakan Terlarang';
        badgeColor = 'text-amber-700';
        badgeBg = 'bg-amber-50 border-amber-200';
        icon = 'fa-shield-exclamation';
      } else if (eventType === 'MONITOR_RESET') {
        title = 'Sesi Di-reset oleh Pengawas';
        badgeColor = 'text-blue-700';
        badgeBg = 'bg-blue-50 border-blue-200';
        icon = 'fa-rotate-left';
      } else if (eventType === 'MONITOR_FORCE_SUBMIT') {
        title = 'Ujian Dihentikan oleh Pengawas';
        badgeColor = 'text-purple-700';
        badgeBg = 'bg-purple-50 border-purple-200';
        icon = 'fa-ban';
      } else if (eventType === 'MONITOR_COMPLETE') {
        title = 'Diselesaikan & Dinilai oleh Petugas';
        badgeColor = 'text-emerald-700';
        badgeBg = 'bg-emerald-50 border-emerald-200';
        icon = 'fa-check-circle';
      } else if (eventType === 'EXAM_SUBMIT') {
        title = 'Ujian Selesai & Dikumpulkan';
        badgeColor = 'text-emerald-700';
        badgeBg = 'bg-emerald-50 border-emerald-200';
        icon = 'fa-check-double';
      }

      events.push({
        id: String(row.log_id || row.id || Math.random()),
        timestamp: at,
        formattedTime: formatDateTimeWib(at),
        eventType,
        title,
        description: msg,
        badgeColor,
        badgeBg,
        icon,
        meta: parsed?.meta,
      });
    }

    // 3. Event Response Submit if not yet in logs
    if (response?.submit_time && !events.some(e => e.eventType === 'EXAM_SUBMIT')) {
      events.push({
        id: `submit-${response.response_id}`,
        timestamp: response.submit_time,
        formattedTime: formatDateTimeWib(response.submit_time),
        eventType: 'EXAM_SUBMIT',
        title: 'Lembar Jawaban Dikumpulkan',
        description: `Status akhir: ${response.status}. Nilai auto-score: ${response.score}.`,
        badgeColor: 'text-emerald-700',
        badgeBg: 'bg-emerald-50 border-emerald-200',
        icon: 'fa-check-double',
      });
    }

    // Sort chronologically
    events.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const logSummary = summarizeStudentExamLogs(rawLogs as RawExamLogEntry[]);
    const integrity = response
      ? evaluateExamIntegrityAnomaly({
          startTime: response.start_time,
          submitTime: response.submit_time,
          status: response.status,
          score: response.score,
          durationMinutes: exam.duration,
          totalQuestions,
          logSummary,
        })
      : null;

    return NextResponse.json({
      student,
      exam,
      response: response ? {
        score: response.score,
        status: response.status,
        startTime: response.start_time,
        submitTime: response.submit_time,
        answeredCount: Object.keys(response.answers_json || {}).length,
      } : null,
      integrity,
      events,
    });
  } catch (err) {
    return NextResponse.json({ error: 'Gagal memuat audit trail: ' + String(err) }, { status: 500 });
  }
}
