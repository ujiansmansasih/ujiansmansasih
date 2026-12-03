// src/app/api/admin/remidi-ujian/route.ts
// GET: Data siswa remidi (sedang ujian, nilai rendah, curang, dan belum kirim jawaban sampai logout) - Admin only

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { DEFAULT_JENIS_UJIAN, getActiveJenisUjian } from '@/lib/jenis-ujian';
import { formatDateTimeWib } from '@/lib/timezone';
import { computeHardDeadline, parseAnswersJson } from '@/lib/exam-deadline';
import { formatClassCsvDisplay, sortClassLabels } from '@/lib/class-utils';

type ExamRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
  duration: number;
  jenis_ujian?: string | null;
};

type StudentRow = {
  user_id: string;
  nama: string;
  kelas: string;
};

type ResponseRow = {
  response_id: string;
  exam_id: string;
  user_id: string;
  status: string | null;
  score: number | null;
  start_time: string | null;
  submit_time: string | null;
  answers_json: unknown;
};

export type RemidiCategory = 'nilai_rendah' | 'sedang_ujian' | 'curang' | 'belum_kirim';

function countAnswered(rawAnswers: unknown): number {
  const obj = parseAnswersJson(rawAnswers);
  let count = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('__')) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === 'object' && Object.keys(v as Record<string, unknown>).length === 0) continue;
    count += 1;
  }
  return count;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';
    const kkmRaw = Number(searchParams.get('kkm') || 75);
    const kkm = Number.isFinite(kkmRaw) ? Math.max(1, Math.min(100, Math.round(kkmRaw))) : 75;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin'],
    });
    if (!user) {
      return NextResponse.json({ error: 'Akses ditolak. Khusus Admin.' }, { status: 403 });
    }

    const [activeJenisUjian, examsRes, studentsRes] = await Promise.all([
      getActiveJenisUjian(),
      supabaseAdmin
        .from('exams')
        .select('exam_id, subject, kelas, status, start_date, end_date, duration, jenis_ujian')
        .order('start_date', { ascending: true }),
      supabaseAdmin
        .from('users')
        .select('user_id, nama, kelas')
        .eq('role', 'Siswa')
        .eq('is_active', true),
    ]);

    if (examsRes.error) throw examsRes.error;
    if (studentsRes.error) throw studentsRes.error;

    const exams = ((examsRes.data || []) as ExamRow[]).filter((exam) => {
      return !exam.jenis_ujian
        ? activeJenisUjian === DEFAULT_JENIS_UJIAN
        : exam.jenis_ujian === activeJenisUjian;
    });

    if (exams.length === 0) {
      return NextResponse.json({ items: [], kkm, activeJenisUjian });
    }

    const examMap = new Map<string, ExamRow>();
    for (const exam of exams) {
      examMap.set(exam.exam_id, exam);
    }

    const studentMap = new Map<string, StudentRow>();
    for (const student of (studentsRes.data || []) as StudentRow[]) {
      studentMap.set(student.user_id, student);
    }

    const examIds = exams.map((e) => e.exam_id);
    const { data: responsesData, error: respErr } = await supabaseAdmin
      .from('responses')
      .select('response_id, exam_id, user_id, status, score, start_time, submit_time, answers_json')
      .in('exam_id', examIds);

    if (respErr) throw respErr;

    const nowMs = Date.now();
    const items: Array<{
      id: string;
      responseId: string;
      examId: string;
      subject: string;
      examKelas: string;
      studentId: string;
      studentName: string;
      studentClass: string;
      rawStatus: string;
      category: RemidiCategory;
      categoryLabel: string;
      score: number;
      answeredCount: number;
      startTime: string;
      submitTime: string;
    }> = [];

    for (const resp of (responsesData || []) as ResponseRow[]) {
      const exam = examMap.get(resp.exam_id);
      if (!exam) continue;
      const student = studentMap.get(resp.user_id);
      if (!student) continue;

      const statusNorm = String(resp.status || '').trim().toLowerCase();
      const score = Number(resp.score ?? 0);
      const answeredCount = countAnswered(resp.answers_json);
      const hasSubmitTime = Boolean(resp.submit_time && String(resp.submit_time).trim() !== '');

      let category: RemidiCategory | null = null;
      let categoryLabel = '';

      if (statusNorm === 'curang') {
        category = 'curang';
        categoryLabel = 'Curang';
      } else if (statusNorm === 'completed' || statusNorm === 'selesai') {
        if (!hasSubmitTime) {
          category = 'belum_kirim';
          categoryLabel = 'Belum Kirim Jawaban Sempurna';
        } else if (score < kkm) {
          category = 'nilai_rendah';
          categoryLabel = `Nilai Rendah (< ${kkm})`;
        }
      } else {
        // In Progress atau status belum selesai lainnya
        const deadlineInfo = computeHardDeadline(resp.start_time, exam.duration, exam.end_date, nowMs);
        if (deadlineInfo.expired || answeredCount === 0) {
          category = 'belum_kirim';
          categoryLabel = 'Belum Kirim Jawaban / Logout Tidak Sempurna';
        } else {
          category = 'sedang_ujian';
          categoryLabel = 'Sedang Ujian';
        }
      }

      if (!category) continue;

      items.push({
        id: resp.response_id,
        responseId: resp.response_id,
        examId: exam.exam_id,
        subject: exam.subject || '-',
        examKelas: formatClassCsvDisplay(exam.kelas, ', ') || '-',
        studentId: student.user_id,
        studentName: student.nama || student.user_id,
        studentClass: formatClassCsvDisplay(student.kelas, ', ') || '-',
        rawStatus: resp.status || '-',
        category,
        categoryLabel,
        score: Number.isFinite(score) ? score : 0,
        answeredCount,
        startTime: formatDateTimeWib(resp.start_time),
        submitTime: hasSubmitTime ? formatDateTimeWib(resp.submit_time) : '-',
      });
    }

    items.sort((a, b) => {
      if (a.studentClass !== b.studentClass) {
        return sortClassLabels([a.studentClass, b.studentClass])[0] === a.studentClass ? -1 : 1;
      }
      const nameCmp = a.studentName.localeCompare(b.studentName, 'id', { sensitivity: 'base' });
      if (nameCmp !== 0) return nameCmp;
      return a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' });
    });

    return NextResponse.json({ items, kkm, activeJenisUjian });
  } catch (err) {
    console.error('[admin/remidi-ujian]', err);
    return NextResponse.json({ error: 'Gagal memuat data remidi ujian.' }, { status: 500 });
  }
}
