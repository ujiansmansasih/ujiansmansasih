// src/app/api/auth/check-role/route.ts
// src/app/api/auth/check-role/route.ts
// Cek role user tanpa login penuh - untuk menentukan apakah perlu PIN atau tidak

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { getDynamicPinInfo } from '@/lib/exam-pin';
import { getWibDateKey } from '@/lib/timezone';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';

function parseKelasList(raw: unknown): string[] {
  return String(raw || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

type StudentPinPhaseInfo =
  | {
      mode: 'active';
      phase: 'initial' | 'dynamic';
      secondsLeft: number;
      expiresAt: string;
      subject: string;
      examId: string;
      startDate: string;
      endDate: string;
    }
  | {
      mode: 'upcoming';
      secondsToStart: number;
      startsAt?: string;
      subject: string;
      examId: string;
      startDate: string;
      endDate: string;
    }
  | {
      mode: 'none';
    };

async function getStudentPinPhaseInfo(kelas: string): Promise<StudentPinPhaseInfo> {
  const className = String(kelas || '').trim();
  if (!className) return { mode: 'none' };

  const now = new Date();
  const nowWibDate = getWibDateKey(now);

  const { data: allExams, error } = await supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, start_date, end_date, status, pin, jenis_ujian')
    .order('start_date', { ascending: true });

  if (error || !allExams || allExams.length === 0) {
    return { mode: 'none' };
  }

  const activeJenisUjian = await getActiveJenisUjian();
  const examsForPeriod = (allExams || []).filter((e: { jenis_ujian?: string }) => {
    if (!e.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return e.jenis_ujian === activeJenisUjian;
  });

  const exams = examsForPeriod.length > 0 ? examsForPeriod : (allExams || []);

  const byClassToday = exams.filter((exam) => {
    const allowedClass = parseKelasList(exam.kelas).includes(className);
    if (!allowedClass) return false;
    const start = new Date(exam.start_date);
    if (Number.isNaN(start.getTime())) return false;
    return getWibDateKey(start) === nowWibDate;
  });

  if (byClassToday.length === 0) return { mode: 'none' };

  const activeNow = byClassToday.find((exam) => {
    const start = new Date(exam.start_date);
    const end = new Date(exam.end_date);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
    return now >= start && now <= end;
  });

  if (activeNow) {
    const info = getDynamicPinInfo(activeNow.pin, activeNow.exam_id, now, activeNow.start_date);
    return {
      mode: 'active',
      phase: info.phase,
      secondsLeft: info.remaining_seconds,
      expiresAt: info.expires_at,
      subject: String(activeNow.subject || ''),
      examId: String(activeNow.exam_id || ''),
      startDate: String(activeNow.start_date || ''),
      endDate: String(activeNow.end_date || ''),
    };
  }

  const upcoming = byClassToday.find((exam) => {
    const start = new Date(exam.start_date);
    if (Number.isNaN(start.getTime())) return false;
    return start > now;
  });

  if (!upcoming) return { mode: 'none' };

  const startMs = new Date(upcoming.start_date).getTime();
  const secondsToStart = Math.max(0, Math.floor((startMs - now.getTime()) / 1000));
  return {
    mode: 'upcoming',
    secondsToStart,
    subject: String(upcoming.subject || ''),
    examId: String(upcoming.exam_id || ''),
    startDate: String(upcoming.start_date || ''),
    endDate: String(upcoming.end_date || ''),
  };
}

export async function POST(request: NextRequest) {
  try {
    const { userId, password } = await request.json();

    // Retry hingga 3x jika koneksi gagal
    let users = null;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { data, error } = await supabaseAdmin
        .from('users')
        .select('user_id, role, kelas, is_active, password')
        .ilike('user_id', userId.trim())
        .limit(1);
      if (!error && data) { users = data; break; }
      lastError = error;
      if (attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt));
    }

    if (!users || users.length === 0) {
      console.error('[check-role] Gagal query setelah 3x:', lastError);
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    const user = users[0];

    if (user.password !== password.trim()) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    if (!user.is_active) {
      return NextResponse.json({ success: false, message: 'Akun Anda dinonaktifkan. Hubungi Admin.' });
    }

    if (user.role === 'Siswa') {
      const pinPhaseInfo = await getStudentPinPhaseInfo(String(user.kelas || ''));
      return NextResponse.json({
        success: true,
        role: user.role,
        kelas: user.kelas || '',
        pinPhaseInfo,
      });
    }

    return NextResponse.json({ success: true, role: user.role });

  } catch (err) {
    return NextResponse.json({ success: false, message: 'Terjadi kesalahan server.' });
  }
}
