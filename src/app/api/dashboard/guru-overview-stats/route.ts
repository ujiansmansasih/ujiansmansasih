import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { parseClassCsv, isJenjangClass, isRegularRombelClass } from '@/lib/class-utils';
import { filterRowsByGuruScope, parseGuruScopes } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { fetchAllRows } from '@/lib/supabase-pagination';

type ExamRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  jenis_ujian?: string;
};

type ResponseRow = {
  user_id: string | null;
};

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

  const activeJenisUjian = await getActiveJenisUjian();
  let examsQuery = supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, jenis_ujian');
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
    if (!row.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return row.jenis_ujian === activeJenisUjian;
  });
  const visibleExamRows = user.role === 'Guru'
    ? filterRowsByGuruScope(
      examRows,
      user.kelas || '',
      (row) => row.subject,
      (row) => row.kelas
    )
    : examRows;

  const classSet = new Set<string>();

  // 1. Dari kelas assignment guru (user.kelas)
  const scopes = parseGuruScopes(user.kelas || '');
  for (const scope of scopes) {
    for (const k of scope.kelas) {
      if (k) classSet.add(k);
    }
  }

  // 2. Dari Bank Soal (terpaginasi >1.000 baris) & daftar examIds secara paralel
  const guruSubjects = Array.from(new Set(scopes.map((s) => s.subject).filter(Boolean)));
  const examIds = Array.from(
    new Set(
      visibleExamRows
        .map((row) => String(row.exam_id || '').trim())
        .filter(Boolean)
    )
  );

  const [qbRes, responsesRes] = await Promise.all([
    fetchAllRows<{ subject?: string; kelas?: string; jenis_ujian?: string }>((from, to) => {
      let qbQuery = supabaseAdmin
        .from('question_bank')
        .select('subject, kelas, jenis_ujian')
        .order('id', { ascending: true })
        .range(from, to);

      if (activeJenisUjian === DEFAULT_JENIS_UJIAN) {
        qbQuery = qbQuery.or(`jenis_ujian.eq.${activeJenisUjian},jenis_ujian.is.null`);
      } else {
        qbQuery = qbQuery.eq('jenis_ujian', activeJenisUjian);
      }

      if (user.role === 'Guru' && guruSubjects.length > 0) {
        qbQuery = qbQuery.in('subject', guruSubjects);
      }
      return qbQuery;
    }),
    examIds.length > 0
      ? fetchAllRows<ResponseRow>((from, to) =>
          supabaseAdmin
            .from('responses')
            .select('user_id')
            .in('exam_id', examIds)
            .order('response_id', { ascending: true })
            .range(from, to)
        )
      : Promise.resolve({ data: [] as ResponseRow[], error: null }),
  ]);

  const qbRows = (qbRes.data || []).filter((row) => {
    if (!row.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return row.jenis_ujian === activeJenisUjian;
  });

  const visibleQbRows = user.role === 'Guru'
    ? filterRowsByGuruScope(
      qbRows,
      user.kelas || '',
      (row) => row.subject,
      (row) => row.kelas
    )
    : qbRows;

  for (const q of visibleQbRows) {
    for (const k of parseClassCsv(q.kelas)) {
      if (k) classSet.add(k);
    }
  }

  // 3. Dari Ujian yang sedang aktif/diujikan
  for (const exam of visibleExamRows) {
    for (const kelas of parseClassCsv(exam.kelas)) {
      if (kelas) classSet.add(kelas);
    }
  }

  // Abaikan label jenjang (misal 'X') dan kelas khusus pemecahan ('XII-A1', 'XII-A2') bila ada rombel reguler
  const concreteClasses = Array.from(classSet).filter((k) => !isJenjangClass(k));
  const regularClasses = concreteClasses.filter((k) => isRegularRombelClass(k));
  const finalClassCount =
    regularClasses.length > 0
      ? regularClasses.length
      : concreteClasses.length > 0
        ? concreteClasses.length
        : classSet.size;

  if (examIds.length === 0) {
    return NextResponse.json({
      totalClasses: finalClassCount,
      totalParticipants: 0,
    });
  }

  if (responsesRes.error) {
    return NextResponse.json({ error: 'Gagal memuat data peserta.' }, { status: 500 });
  }

  const participantSet = new Set<string>();
  for (const row of responsesRes.data) {
    const userKey = String(row.user_id || '').trim();
    if (!userKey) continue;
    participantSet.add(userKey);
  }

  return NextResponse.json({
    totalClasses: finalClassCount,
    totalParticipants: participantSet.size,
  });
}
