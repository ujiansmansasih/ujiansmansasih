import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { filterRowsByGuruScope, canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { formatClassTokenDisplay, normalizeClassToken, parseClassCsv } from '@/lib/class-utils';
import { fetchAllRows } from '@/lib/supabase-pagination';

type ExamRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  end_date: string;
  jenis_ujian?: string;
};

type ResponseRow = {
  exam_id: string;
  user_id: string | null;
  score: number | string | null;
  status: string | null;
};

type SubjectAggregate = {
  subject: string;
  rawSubject: string;
  kelas?: string;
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

function normalizeText(raw: unknown): string {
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
  const { userID, token } = extractRequestCredentials(request);
  const filterKelasParam = normalizeText(searchParams.get('kelas'));
  const groupByParam = normalizeText(searchParams.get('groupBy'));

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

  const activeJenisUjian = await getActiveJenisUjian();
  let examsQuery = supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, end_date, jenis_ujian');
  if (activeJenisUjian === DEFAULT_JENIS_UJIAN) {
    examsQuery = examsQuery.or(`jenis_ujian.eq.${activeJenisUjian},jenis_ujian.is.null`);
  } else {
    examsQuery = examsQuery.eq('jenis_ujian', activeJenisUjian);
  }

  const { data: examsData, error: examsError } = await examsQuery;

  if (examsError) {
    return NextResponse.json({ error: 'Gagal memuat data ujian.' }, { status: 500 });
  }

  const examRows = ((examsData || []) as ExamRow[]).filter((row) => {
    if (!row.jenis_ujian) {
      if (activeJenisUjian !== DEFAULT_JENIS_UJIAN) return false;
    } else if (row.jenis_ujian !== activeJenisUjian) {
      return false;
    }
    return true;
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

  const examMap = new Map<string, ExamRow>();
  for (const exam of visibleExamRows) {
    const id = normalizeText(exam.exam_id);
    if (id) examMap.set(id, exam);
  }

  const examIds = Array.from(examMap.keys());
  if (examIds.length === 0) return NextResponse.json([]);

  const { data: responsesData, error: responsesError } = await fetchAllRows<ResponseRow>((from, to) =>
    supabaseAdmin
      .from('responses')
      .select('exam_id, user_id, score, status')
      .in('exam_id', examIds)
      .order('response_id', { ascending: true })
      .range(from, to)
  );

  if (responsesError) {
    return NextResponse.json({ error: 'Gagal memuat data nilai.' }, { status: 500 });
  }

  const validResponses = responsesData.filter((row) => {
    const status = normalizeStatus(row.status);
    return (status === 'completed' || status === 'selesai' || status === 'curang') && parseScore(row.score) !== null;
  });

  if (validResponses.length === 0) {
    return NextResponse.json([]);
  }

  // Ambil kelas spesifik siswa dari tabel users (paralel per batch 200 user)
  const isGuru = user.role === 'Guru';
  const shouldGroupByClass = isGuru || groupByParam === 'class' || Boolean(filterKelasParam);

  const studentUserIds = Array.from(
    new Set(validResponses.map((row) => normalizeText(row.user_id)).filter(Boolean))
  );

  const studentClassMap = new Map<string, string>();
  if (studentUserIds.length > 0) {
    const batchSize = 200;
    const chunks: string[][] = [];
    for (let i = 0; i < studentUserIds.length; i += batchSize) {
      chunks.push(studentUserIds.slice(i, i + batchSize));
    }

    const batchResults = await Promise.all(
      chunks.map((chunk) =>
        supabaseAdmin
          .from('users')
          .select('user_id, kelas')
          .in('user_id', chunk)
      )
    );

    for (const res of batchResults) {
      for (const su of res.data || []) {
        const uid = normalizeText((su as { user_id?: string }).user_id);
        const cls = normalizeText((su as { kelas?: string }).kelas);
        if (uid && cls) {
          studentClassMap.set(uid, cls);
        }
      }
    }
  }

  const perAggregate = new Map<string, SubjectAggregate>();

  for (const row of validResponses) {
    const examId = normalizeText(row.exam_id);
    const exam = examMap.get(examId);
    if (!exam) continue;

    const subject = normalizeSubject(exam.subject);
    if (!subject) continue;

    const score = parseScore(row.score);
    if (score === null) continue;

    const studentId = normalizeText(row.user_id);
    const rawStudentClass = studentClassMap.get(studentId) || parseClassCsv(exam.kelas)[0] || '-';
    const studentClass = formatClassTokenDisplay(rawStudentClass);

    // Jika filter kelas diberikan pada query parameter
    if (filterKelasParam && normalizeClassToken(studentClass) !== normalizeClassToken(filterKelasParam)) {
      continue;
    }

    // Untuk role Guru, pastikan guru mengampu mapel dan kelas spesifik tersebut
    if (isGuru) {
      const isAssigned = canGuruAccessScope(user.kelas || '', subject, studentClass);
      if (!isAssigned) continue;
    }

    const key = shouldGroupByClass
      ? `${subject.toLowerCase()}:::${studentClass.toLowerCase()}`
      : subject.toLowerCase();

    const displaySubject = shouldGroupByClass && studentClass && studentClass !== '-'
      ? `${subject} (${studentClass})`
      : subject;

    const current = perAggregate.get(key);
    if (!current) {
      perAggregate.set(key, {
        subject: displaySubject,
        rawSubject: subject,
        kelas: shouldGroupByClass ? studentClass : undefined,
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

  const result = Array.from(perAggregate.values())
    .filter((item) => item.count > 0)
    .map((item) => {
      const average = item.sum / item.count;
      return {
        subject: item.subject,
        rawSubject: item.rawSubject,
        kelas: item.kelas,
        lowest: Number(item.min.toFixed(1)),
        highest: Number(item.max.toFixed(1)),
        average: Number(average.toFixed(1)),
        count: item.count,
      };
    })
    .sort((a, b) => {
      const cmpSubject = a.rawSubject.localeCompare(b.rawSubject, 'id', { sensitivity: 'base' });
      if (cmpSubject !== 0) return cmpSubject;
      if (a.kelas && b.kelas) {
        return a.kelas.localeCompare(b.kelas, 'id', { numeric: true, sensitivity: 'base' });
      }
      return a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' });
    });

  return NextResponse.json(result);
}
