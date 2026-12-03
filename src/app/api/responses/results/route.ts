// src/app/api/responses/results/route.ts
// Ambil hasil ujian semua siswa - migrasi dari getExamResults GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { formatDateTimeWib } from '@/lib/timezone';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { formatClassCsvDisplay, sortClassLabels } from '@/lib/class-utils';
import { getCachedExamQuestionCount } from '@/lib/exam-schedule-cache';
import {
  evaluateExamIntegrityAnomaly,
  RawExamLogEntry,
  summarizeStudentExamLogs,
} from '@/lib/exam-security';

async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
}

async function fetchUsersByIds(userIds: string[]) {
  const userMap: Record<string, { nama: string; kelas: string }> = {};
  const CHUNK_SIZE = 200;

  const chunks: string[][] = [];
  for (let i = 0; i < userIds.length; i += CHUNK_SIZE) {
    chunks.push(userIds.slice(i, i + CHUNK_SIZE));
  }

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabaseAdmin
        .from('users')
        .select('user_id, nama, kelas')
        .in('user_id', chunk)
    )
  );

  for (const res of results) {
    for (const u of res.data || []) {
      userMap[u.user_id] = { nama: u.nama, kelas: u.kelas };
    }
  }

  return userMap;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const examID = searchParams.get('examID');
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!examID || !userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const [user, examRes, responsesRes, totalQuestions, securityLogsRes] = await Promise.all([
    verifySession(userID, token),
    supabaseAdmin
      .from('exams')
      .select('subject, kelas, duration')
      .eq('exam_id', examID)
      .maybeSingle(),
    fetchAllRows<{
      response_id: string;
      user_id: string;
      exam_id: string;
      answers_json: unknown;
      score: number | null;
      start_time: string | null;
      submit_time: string | null;
      status: string;
    }>((from, to) =>
      supabaseAdmin
        .from('responses')
        .select('response_id, user_id, exam_id, answers_json, score, start_time, submit_time, status')
        .eq('exam_id', examID)
        .order('response_id', { ascending: true })
        .range(from, to)
    ),
    getCachedExamQuestionCount(examID),
    fetchAllRows<RawExamLogEntry & { user_id: string }>((from, to) =>
      supabaseAdmin
        .from('logs')
        .select('log_id, user_id, violation_count, details, created_at')
        .eq('exam_id', examID)
        .or('violation_count.gt.0,log_id.like.LOG-RESET-%')
        .order('created_at', { ascending: true })
        .range(from, to)
    ),
  ]);

  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak. Sesi tidak valid atau bukan Admin/Guru.' }, { status: 403 });
  }

  const exam = examRes.data;
  if (!exam) {
    return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
  }

  if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', exam.subject, exam.kelas)) {
    return NextResponse.json({ error: 'Akses ditolak. Ujian di luar mapel/kelas tugas Anda.' }, { status: 403 });
  }

  if (responsesRes.error) {
    return NextResponse.json({ error: 'Gagal memuat data.' }, { status: 500 });
  }

  const responses = responsesRes.data || [];
  const studentIds = Array.from(
    new Set(responses.map(r => String(r.user_id || '').trim()).filter(Boolean))
  );

  const userMap = studentIds.length > 0 ? await fetchUsersByIds(studentIds) : {};
  const logsByStudent = new Map<string, RawExamLogEntry[]>();
  for (const logRow of securityLogsRes.data || []) {
    const uid = String(logRow.user_id || '').trim();
    if (!uid) continue;
    const list = logsByStudent.get(uid) || [];
    list.push(logRow);
    logsByStudent.set(uid, list);
  }

  const results = responses.map(r => {
    const info = userMap[r.user_id] || { nama: 'Unknown', kelas: '-' };
    const displayClass = info.kelas === '-' ? '-' : formatClassCsvDisplay(info.kelas, ', ') || '-';
    const studentLogSummary = summarizeStudentExamLogs(logsByStudent.get(r.user_id) || []);
    const integrity = evaluateExamIntegrityAnomaly({
      startTime: r.start_time,
      submitTime: r.submit_time,
      status: r.status,
      score: r.score,
      durationMinutes: exam.duration,
      totalQuestions,
      logSummary: studentLogSummary,
    });
    return {
      responseId: r.response_id,
      studentId: r.user_id,
      name: info.nama,
      class: displayClass,
      examId: r.exam_id,
      answers: r.answers_json,
      score: r.score,
      startTime: formatDateTimeWib(r.start_time),
      submitTime: formatDateTimeWib(r.submit_time),
      status: r.status,
      integrity,
    };
  }).sort((a, b) => {
    const classCmp = sortClassLabels([String(a.class || ''), String(b.class || '')])[0] === String(a.class || '')
      ? (String(a.class || '') === String(b.class || '') ? 0 : -1)
      : 1;
    if (classCmp !== 0) return classCmp;
    return String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
  });

  return NextResponse.json(results);
}
