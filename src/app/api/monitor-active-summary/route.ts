// src/app/api/monitor-active-summary/route.ts
// Ringkasan monitor semua ujian aktif (multi mapel/multi kelas paralel)

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { formatClassCsvDisplay, matchesClassFilter } from '@/lib/class-utils';
import { getCachedActiveStudents, getOrComputeMonitorActiveSummary } from '@/lib/monitor-cache';
import { fetchAllRows } from '@/lib/supabase-pagination';

type ExamRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
  duration: number;
};

type ResponseRow = {
  exam_id: string;
  user_id: string;
  status: string;
};

function parseList(raw: string | null): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function normalizeResponseStatus(raw: unknown): 'In Progress' | 'Completed' | 'Curang' | null {
  const value = String(raw || '').toLowerCase().trim();
  if (value === 'in progress') return 'In Progress';
  if (value === 'completed' || value === 'selesai') return 'Completed';
  if (value === 'curang') return 'Curang';
  return null;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';
    const examIdsFilter = parseList(searchParams.get('examIds'));

    const [user, activeJenisUjian, examRes] = await Promise.all([
      verifySessionUser(userID, token, {
        requireActive: true,
        allowRoles: ['Admin', 'Kepala Sekolah'],
      }),
      getActiveJenisUjian(),
      supabaseAdmin
        .from('exams')
        .select('exam_id, subject, kelas, status, start_date, end_date, duration, jenis_ujian')
        .in('status', ['Aktif', 'aktif'])
        .order('start_date', { ascending: true }),
    ]);

    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    if (examRes.error) throw examRes.error;

    let exams = ((examRes.data || []) as (ExamRow & { jenis_ujian?: string })[]).filter((exam) => {
      if (!exam.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
      return exam.jenis_ujian === activeJenisUjian;
    });
    if (examIdsFilter.length > 0) {
      const allowed = new Set(examIdsFilter);
      exams = exams.filter((exam) => allowed.has(String(exam.exam_id)));
    }

    if (exams.length === 0) {
      return NextResponse.json({
        success: true,
        items: [],
        summary: {
          total_exams: 0,
          total_students: 0,
          in_progress: 0,
          completed: 0,
          curang: 0,
          belum_mulai: 0,
        },
      });
    }

    const examIds = exams.map((exam) => String(exam.exam_id));
    const cacheKey = `${activeJenisUjian}::${[...examIds].sort().join(',')}`;

    const summaryPayload = await getOrComputeMonitorActiveSummary(cacheKey, async () => {
      const [students, responsesRes] = await Promise.all([
        getCachedActiveStudents(),
        fetchAllRows<ResponseRow>((from, to) =>
          supabaseAdmin
            .from('responses')
            .select('exam_id, user_id, status')
            .in('exam_id', examIds)
            .order('response_id', { ascending: true })
            .range(from, to)
        ),
      ]);

      if (responsesRes.error) throw responsesRes.error;

      const responses = responsesRes.data || [];

      const responseMap = new Map<string, 'In Progress' | 'Completed' | 'Curang'>();
      for (const row of responses) {
        const normalized = normalizeResponseStatus(row.status);
        if (!normalized) continue;
        responseMap.set(`${row.exam_id}::${row.user_id}`, normalized);
      }

      const items = exams.map((exam) => {
        const eligibleStudents = students.filter((student) => matchesClassFilter(student.kelas, exam.kelas));

        let inProgress = 0;
        let completed = 0;
        let curang = 0;

        for (const student of eligibleStudents) {
          const key = `${exam.exam_id}::${student.user_id}`;
          const status = responseMap.get(key);
          if (status === 'In Progress') inProgress += 1;
          else if (status === 'Completed') completed += 1;
          else if (status === 'Curang') curang += 1;
        }

        const totalStudents = eligibleStudents.length;
        const belumMulai = Math.max(totalStudents - inProgress - completed - curang, 0);

        return {
          exam_id: exam.exam_id,
          subject: exam.subject,
          kelas: formatClassCsvDisplay(exam.kelas, ', ') || exam.kelas,
          status: exam.status,
          start_date: exam.start_date,
          end_date: exam.end_date,
          duration: exam.duration,
          total_students: totalStudents,
          in_progress: inProgress,
          completed,
          curang,
          belum_mulai: belumMulai,
        };
      });

      const summary = items.reduce(
        (acc, item) => {
          acc.total_exams += 1;
          acc.total_students += Number(item.total_students || 0);
          acc.in_progress += Number(item.in_progress || 0);
          acc.completed += Number(item.completed || 0);
          acc.curang += Number(item.curang || 0);
          acc.belum_mulai += Number(item.belum_mulai || 0);
          return acc;
        },
        {
          total_exams: 0,
          total_students: 0,
          in_progress: 0,
          completed: 0,
          curang: 0,
          belum_mulai: 0,
        }
      );

      return {
        success: true,
        items,
        summary,
      };
    });

    return NextResponse.json(summaryPayload);
  } catch (err) {
    console.error('[monitor/active-summary]', err);
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}
