// src/app/api/auth/check-role/route.ts
// Cek role user tanpa login penuh - untuk menentukan apakah perlu PIN atau tidak

import { NextRequest, NextResponse } from 'next/server';
import { findUserByIdForAuth } from '@/lib/auth-session';
import { getDynamicPinInfo } from '@/lib/exam-pin';
import { getWibDateKey } from '@/lib/timezone';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { getCachedExamWindow } from '@/lib/exam-schedule-cache';
import { getClientIp } from '@/lib/ip-check';
import { checkRateLimit } from '@/lib/rate-limit';
import { verifyPassword } from '@/lib/password';
import { formatClassCsvDisplay, parseClassCsv } from '@/lib/class-utils';

function parseKelasList(raw: unknown): string[] {
  return parseClassCsv(raw);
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
  const studentClasses = parseKelasList(kelas);
  if (studentClasses.length === 0) return { mode: 'none' };

  const now = new Date();
  const nowWibDate = getWibDateKey(now);

  const [activeJenisUjian, allExams] = await Promise.all([
    getActiveJenisUjian(),
    getCachedExamWindow(),
  ]);

  if (!allExams || allExams.length === 0) {
    return { mode: 'none' };
  }

  const exams = allExams.filter((e: { jenis_ujian?: string | null }) => {
    if (!e.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return e.jenis_ujian === activeJenisUjian;
  });

  const byClassToday = exams.filter((exam) => {
    const examClasses = parseKelasList(exam.kelas);
    const allowedClass = studentClasses.some((cls) => examClasses.includes(cls));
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
    const body = await request.json();
    const normalizedUserId = String(body?.userId || '').trim();
    const normalizedPassword = String(body?.password || '').trim();

    if (!normalizedUserId || !normalizedPassword) {
      return NextResponse.json({ success: false, message: 'User ID dan Password wajib diisi.' });
    }

    const clientIp = getClientIp(request);
    const rate = checkRateLimit(`${clientIp}:${normalizedUserId.toLowerCase()}`, {
      prefix: 'auth-check-role',
      windowMs: 60000,
      max: 20,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          success: false,
          message: `Terlalu banyak percobaan login. Coba lagi dalam ${rate.retryAfterSeconds} detik.`,
        },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } }
      );
    }

    // Retry hingga 3x hanya jika terjadi error koneksi/database
    let user = null;
    try {
      user = await findUserByIdForAuth(normalizedUserId, 'user_id, role, kelas, is_active, password');
    } catch (lookupErr) {
      console.error('[check-role] Gagal query setelah 3x:', lookupErr);
      return NextResponse.json({ success: false, message: 'Koneksi database sedang sibuk. Coba lagi.' });
    }

    if (!user) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    if (!verifyPassword(normalizedPassword, user.password)) {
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
        kelas: formatClassCsvDisplay(user.kelas, ', ') || '',
        pinPhaseInfo,
      });
    }

    return NextResponse.json({ success: true, role: user.role });

  } catch {
    return NextResponse.json({ success: false, message: 'Terjadi kesalahan server.' });
  }
}
