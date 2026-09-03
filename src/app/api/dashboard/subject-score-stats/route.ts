import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { filterRowsByGuruScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';

type ExamRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  end_date: string;
  jenis_ujian?: string;
};

type ResponseRow = {
  exam_id: string;
  score: number | string | null;
  status: string | null;
};

type SubjectAggregate = {
  subject: string;
  min: number;
  max: number;
  sum: number;
  count: number;
};

function parseDateSafe(raw: unknown): Date | null {
  const date = new Date(String(raw || ''));
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function normalizeStatus(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

function normalizeSubject(raw: unknown): string {
  return String(raw || '').trim();
}

function parseScore(raw: unknown): number | null {
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return null;
  const bounded = Math.max(0, Math.min(100, numeric));
  return bounded;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak. Sesi tidak valid.' }, { status: 403 });
  }

  const { data: examsData, error: examsError } = await supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, end_date, jenis_ujian');

  if (examsError) {
    return NextResponse.json({ error: 'Gagal memuat data ujian.' }, { status: 500 });
  }

  const activeJenisUjian = await getActiveJenisUjian();
  const now = new Date();
  const examRows = ((examsData || []) as ExamRow[]).filter((row) => {
    if (!row.jenis_ujian) {
      if (activeJenisUjian !== DEFAULT_JENIS_UJIAN) return false;
    } else if (row.jenis_ujian !== activeJenisUjian) {
      return false;
    }
    const endDate = parseDateSafe(row.end_date);
    if (!endDate) return false;
    return endDate.getTime() <= now.getTime();
  });

  const visibleExamRows = user.role === 'Guru'
    ? filterRowsByGuruScope(
      examRows,
      user.kelas || '',
      (row) => row.subject,
      (row) => row.kelas
    )
    : examRows;

  if (visibleExamRows.length === 0) {
    return NextResponse.json([]);
  }

  const examIdToSubject = new Map<string, string>();
  for (const exam of visibleExamRows) {
    const subject = normalizeSubject(exam.subject);
    if (!subject) continue;
    examIdToSubject.set(String(exam.exam_id), subject);
  }

  const examIds = Array.from(examIdToSubject.keys());
  if (examIds.length === 0) return NextResponse.json([]);

  const { data: responsesData, error: responsesError } = await supabaseAdmin
    .from('responses')
    .select('exam_id, score, status')
    .in('exam_id', examIds);

  if (responsesError) {
    return NextResponse.json({ error: 'Gagal memuat data nilai.' }, { status: 500 });
  }

  const perSubject = new Map<string, SubjectAggregate>();
  for (const row of (responsesData || []) as ResponseRow[]) {
    const status = normalizeStatus(row.status);
    if (status !== 'completed' && status !== 'selesai' && status !== 'curang') continue;

    const examId = String(row.exam_id || '');
    const subject = examIdToSubject.get(examId);
    if (!subject) continue;

    const score = parseScore(row.score);
    if (score === null) continue;

    const key = subject.toLowerCase();
    const current = perSubject.get(key);
    if (!current) {
      perSubject.set(key, {
        subject,
        min: score,
        max: score,
        sum: score,
        count: 1,
      });
      continue;
    }

    if (score < current.min) current.min = score;
    if (score > current.max) current.max = score;
    current.sum += score;
    current.count += 1;
  }

  const result = Array.from(perSubject.values())
    .filter((item) => item.count > 0)
    .map((item) => {
      const average = item.sum / item.count;
      return {
        subject: item.subject,
        lowest: Number(item.min.toFixed(2)),
        highest: Number(item.max.toFixed(2)),
        average: Number(average.toFixed(2)),
      };
    })
    .sort((a, b) => a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' }));

  return NextResponse.json(result);
}
