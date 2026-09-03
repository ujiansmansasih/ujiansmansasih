import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { parseClassCsv } from '@/lib/class-utils';
import { filterRowsByGuruScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';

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

  const { data: examsData, error: examsError } = await supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, jenis_ujian');

  if (examsError) {
    return NextResponse.json({ error: 'Gagal memuat data ujian.' }, { status: 500 });
  }

  const activeJenisUjian = await getActiveJenisUjian();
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
  for (const exam of visibleExamRows) {
    for (const kelas of parseClassCsv(exam.kelas)) {
      if (kelas) classSet.add(kelas);
    }
  }

  const examIds = Array.from(
    new Set(
      visibleExamRows
        .map((row) => String(row.exam_id || '').trim())
        .filter(Boolean)
    )
  );

  if (examIds.length === 0) {
    return NextResponse.json({
      totalClasses: classSet.size,
      totalParticipants: 0,
    });
  }

  const { data: responsesData, error: responsesError } = await supabaseAdmin
    .from('responses')
    .select('user_id')
    .in('exam_id', examIds);

  if (responsesError) {
    return NextResponse.json({ error: 'Gagal memuat data peserta.' }, { status: 500 });
  }

  const participantSet = new Set<string>();
  for (const row of (responsesData || []) as ResponseRow[]) {
    const userKey = String(row.user_id || '').trim();
    if (!userKey) continue;
    participantSet.add(userKey);
  }

  return NextResponse.json({
    totalClasses: classSet.size,
    totalParticipants: participantSet.size,
  });
}
