// src/app/api/monitor-students/route.ts
// GET: Ambil status semua siswa dalam satu ujian untuk monitor real-time

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { isViolationEvent, parseExamLog } from '@/lib/exam-log';
import { formatClassCsvDisplay, matchesClassFilter } from '@/lib/class-utils';
import { getCachedExamQuestionCount } from '@/lib/exam-schedule-cache';
import { getCachedActiveStudents, getOrComputeMonitorStudents } from '@/lib/monitor-cache';
import { fetchAllRows, isMissingRpcError } from '@/lib/supabase-pagination';

type MonitorResponseItem = {
  response_id: string;
  user_id: string;
  status: string;
  start_time: string | null;
  submit_time: string | null;
  score: number | null;
  answers_count: number;
};

type LegacyResponseRow = {
  response_id: string;
  user_id: string;
  status: string;
  start_time: string | null;
  submit_time: string | null;
  score: number | null;
  answers_json: unknown;
};

type LogViolationRow = {
  user_id: string;
  violation_count: number | null;
  details?: string;
};

async function verifyAdmin(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  return Boolean(user);
}

function isLegacyViolationDetails(raw: unknown): boolean {
  const text = String(raw || '').toLowerCase();
  if (!text) return true;
  if (text.startsWith('import_soal|')) return false;
  if (text.includes('auto-sync dengan')) return false;
  if (text.includes('dipaksa selesai')) return false;
  if (text.includes('di-reset')) return false;
  if (text.includes('audit_distribusi')) return false;
  if (text.includes('pindah tab')) return true;
  if (text.includes('pelanggaran')) return true;
  if (text.includes('curang')) return true;
  return false;
}

function countAnswersFallback(raw: unknown): number {
  try {
    const answers = typeof raw === 'object' && raw !== null ? raw : JSON.parse(String(raw || '{}'));
    return Object.values(answers as Record<string, unknown>).filter(
      (v) => v !== null && v !== '' && v !== undefined
    ).length;
  } catch {
    return 0;
  }
}

async function fetchMonitorResponses(examId: string): Promise<MonitorResponseItem[]> {
  // Fast path: hitung answers_count di PostgreSQL tanpa menarik kolom besar answers_json
  const rpcRes = await fetchAllRows<MonitorResponseItem>((from, to) =>
    supabaseAdmin
      .rpc('get_exam_monitor_responses', { p_exam_id: examId })
      .order('response_id', { ascending: true })
      .range(from, to)
  );

  if (!rpcRes.error) {
    return rpcRes.data;
  }

  if (!isMissingRpcError(rpcRes.error)) {
    throw rpcRes.error;
  }

  // Fallback jika migrasi RPC 011 belum diterapkan di database
  const fallbackRes = await fetchAllRows<LegacyResponseRow>((from, to) =>
    supabaseAdmin
      .from('responses')
      .select('response_id, user_id, status, start_time, submit_time, score, answers_json')
      .eq('exam_id', examId)
      .order('response_id', { ascending: true })
      .range(from, to)
  );

  if (fallbackRes.error) {
    throw fallbackRes.error;
  }

  return fallbackRes.data.map((r) => ({
    response_id: r.response_id,
    user_id: r.user_id,
    status: r.status,
    start_time: r.start_time,
    submit_time: r.submit_time,
    score: r.score,
    answers_count: countAnswersFallback(r.answers_json),
  }));
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';
    const examId = searchParams.get('examId') || '';

    if (!userID || !token) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    if (!examId) return NextResponse.json({ error: 'examId diperlukan.' }, { status: 400 });

    const isAdmin = await verifyAdmin(userID, token);
    if (!isAdmin) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });

    const payload = await getOrComputeMonitorStudents(examId, async () => {
      const [examRes, totalQ, activeStudents, responses, logsRes] = await Promise.all([
        supabaseAdmin
          .from('exams')
          .select('kelas, exam_id')
          .eq('exam_id', examId)
          .maybeSingle(),
        getCachedExamQuestionCount(examId),
        getCachedActiveStudents(),
        fetchMonitorResponses(examId),
        fetchAllRows<LogViolationRow>((from, to) =>
          supabaseAdmin
            .from('logs')
            .select('user_id, violation_count, details')
            .eq('exam_id', examId)
            .gt('violation_count', 0)
            .order('created_at', { ascending: false })
            .range(from, to)
        ),
      ]);

      const exam = examRes.data;
      if (!exam) return null;

      const allStudents = activeStudents.filter((s) => matchesClassFilter(s.kelas, exam.kelas));
      const logList = logsRes.data || [];

      // Hitung total pelanggaran per siswa
      const violationMap: Record<string, number> = {};
      for (const log of logList) {
        const raw = Number(log.violation_count);
        const increment = Number.isFinite(raw) && raw > 0 ? raw : 0;
        if (increment <= 0) continue;
        const parsed = parseExamLog(log.details);
        const isViolation = parsed ? isViolationEvent(parsed) : isLegacyViolationDetails(log.details);
        if (!isViolation) continue;
        violationMap[log.user_id] = (violationMap[log.user_id] || 0) + increment;
      }

      // Map response per user
      const responseMap: Record<string, MonitorResponseItem> = {};
      for (const r of responses) {
        responseMap[r.user_id] = r;
      }

      // Gabungkan data siswa + response
      const result = allStudents.map((student) => {
        const resp = responseMap[student.user_id];
        const displayKelas = formatClassCsvDisplay(student.kelas, ', ') || student.kelas;

        if (!resp) {
          return {
            response_id: '',
            user_id: student.user_id,
            nama: student.nama,
            kelas: displayKelas,
            exam_id: examId,
            status: 'Belum Mulai' as const,
            start_time: '',
            submit_time: '',
            score: 0,
            violation_count: violationMap[student.user_id] || 0,
            answers_count: 0,
            total_questions: totalQ,
          };
        }

        return {
          response_id: resp.response_id,
          user_id: student.user_id,
          nama: student.nama,
          kelas: displayKelas,
          exam_id: examId,
          status: resp.status as 'In Progress' | 'Completed' | 'Curang',
          start_time: resp.start_time || '',
          submit_time: resp.submit_time || '',
          score: resp.score || 0,
          violation_count: violationMap[student.user_id] || 0,
          answers_count: Number(resp.answers_count || 0),
          total_questions: totalQ,
        };
      });

      // Urutkan siswa selalu alfabetis (A-Z) berdasarkan nama siswa
      result.sort((a, b) => {
        const namaCmp = String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
        if (namaCmp !== 0) return namaCmp;
        return String(a.user_id || '').localeCompare(String(b.user_id || ''), 'id', { sensitivity: 'base' });
      });

      return result;
    });

    if (!payload) {
      return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json(payload);
  } catch (err) {
    console.error('[monitor/students]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
