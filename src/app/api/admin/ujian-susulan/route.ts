// src/app/api/admin/ujian-susulan/route.ts
// GET: Data siswa yang belum login / tidak ikut ujian sama sekali pada jadwal ujian aktif/terlaksana (Admin only)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { formatClassCsvDisplay, matchesClassFilter, sortClassLabels } from '@/lib/class-utils';
import { DEFAULT_JENIS_UJIAN, getActiveJenisUjian } from '@/lib/jenis-ujian';
import { formatDateTimeWib } from '@/lib/timezone';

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
  exam_id: string;
  user_id: string;
};

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';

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
      const jenisMatch = !exam.jenis_ujian
        ? activeJenisUjian === DEFAULT_JENIS_UJIAN
        : exam.jenis_ujian === activeJenisUjian;
      if (!jenisMatch) return false;
      const st = String(exam.status || '').trim().toLowerCase();
      return st !== 'draft' && st !== 'non-aktif';
    });

    if (exams.length === 0) {
      return NextResponse.json({ items: [], activeJenisUjian });
    }

    const examIds = exams.map((e) => e.exam_id);
    const { data: responsesData, error: respErr } = await supabaseAdmin
      .from('responses')
      .select('exam_id, user_id')
      .in('exam_id', examIds);

    if (respErr) throw respErr;

    const participatedSet = new Set<string>();
    for (const r of (responsesData || []) as ResponseRow[]) {
      participatedSet.add(`${r.exam_id}:::${r.user_id}`);
    }

    const students = (studentsRes.data || []) as StudentRow[];
    const items: Array<{
      id: string;
      examId: string;
      subject: string;
      examKelas: string;
      examStatus: string;
      startDate: string;
      endDate: string;
      studentId: string;
      studentName: string;
      studentClass: string;
      statusLabel: string;
    }> = [];

    for (const exam of exams) {
      const startFormatted = formatDateTimeWib(exam.start_date);
      const endFormatted = formatDateTimeWib(exam.end_date);

      for (const student of students) {
        if (!matchesClassFilter(student.kelas, exam.kelas)) continue;
        if (participatedSet.has(`${exam.exam_id}:::${student.user_id}`)) continue;

        items.push({
          id: `${exam.exam_id}:::${student.user_id}`,
          examId: exam.exam_id,
          subject: exam.subject || '-',
          examKelas: formatClassCsvDisplay(exam.kelas, ', ') || '-',
          examStatus: exam.status || '-',
          startDate: startFormatted,
          endDate: endFormatted,
          studentId: student.user_id,
          studentName: student.nama || student.user_id,
          studentClass: formatClassCsvDisplay(student.kelas, ', ') || '-',
          statusLabel: 'Belum Login / Tidak Ikut Ujian',
        });
      }
    }

    items.sort((a, b) => {
      if (a.studentClass !== b.studentClass) {
        return sortClassLabels([a.studentClass, b.studentClass])[0] === a.studentClass ? -1 : 1;
      }
      const nameCmp = a.studentName.localeCompare(b.studentName, 'id', { sensitivity: 'base' });
      if (nameCmp !== 0) return nameCmp;
      return a.subject.localeCompare(b.subject, 'id', { sensitivity: 'base' });
    });

    return NextResponse.json({ items, activeJenisUjian });
  } catch (err) {
    console.error('[admin/ujian-susulan]', err);
    return NextResponse.json({ error: 'Gagal memuat data ujian susulan.' }, { status: 500 });
  }
}
