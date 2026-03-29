// src/app/api/exams/route.ts
// GET daftar ujian, POST buat ujian baru - migrasi dari getExamList & createExam GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { getDynamicPinInfo, normalizePinSeed } from '@/lib/exam-pin';

type ExamScheduleRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
};

function parseKelasList(raw: unknown): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
}

function formatDateTimeId(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function findClassScheduleConflict(params: {
  kelas: string;
  startDate: Date;
  endDate: Date;
  excludeExamId?: string;
}) {
  const { kelas, startDate, endDate, excludeExamId } = params;
  const incomingKelas = parseKelasList(kelas);
  if (incomingKelas.length === 0) {
    return { hasConflict: false as const };
  }

  const { data: candidates, error } = await supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, status, start_date, end_date')
    .lt('start_date', endDate.toISOString())
    .gt('end_date', startDate.toISOString())
    .order('start_date', { ascending: true });

  if (error) throw error;

  const rows = (candidates || []) as ExamScheduleRow[];
  for (const row of rows) {
    if (excludeExamId && String(row.exam_id) === String(excludeExamId)) continue;

    const rowStart = new Date(row.start_date);
    const rowEnd = new Date(row.end_date);
    if (Number.isNaN(rowStart.getTime()) || Number.isNaN(rowEnd.getTime())) continue;
    const overlapsInTime = startDate < rowEnd && endDate > rowStart;
    if (!overlapsInTime) continue;

    const rowKelas = parseKelasList(row.kelas);
    const kelasBentrok = incomingKelas.filter((k) => rowKelas.includes(k));
    if (kelasBentrok.length === 0) continue;

    const msg =
      `Jadwal bentrok untuk kelas ${kelasBentrok.join(', ')}.\n` +
      `Bertabrakan dengan ujian "${row.subject}" (${row.exam_id})\n` +
      `${formatDateTimeId(row.start_date)} - ${formatDateTimeId(row.end_date)}.`;
    return {
      hasConflict: true as const,
      message: msg,
      conflictExamId: row.exam_id,
      conflictKelas: kelasBentrok,
    };
  }

  return { hasConflict: false as const };
}

// Helper: cek akses user ke ujian tertentu
async function checkUserAccess(userID: string, token: string, subject?: string, kelas?: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
  });

  if (!user) {
    return { allowed: false, message: 'Sesi tidak valid.', role: null };
  }

  const role = user.role;
  if (role === 'Admin') return { allowed: true, role };

  if (role === 'Guru' && subject) {
    const subjects = Array.from(new Set(
      String(user.kelas || '')
        .split(',')
        .map((rule: string) => rule.trim())
        .filter(Boolean)
        .map((rule: string) => rule.split(':')[0]?.trim().toLowerCase() || '')
        .filter((value: string) => Boolean(value) && value !== '-')
    ));
    const tSub = String(subject).toLowerCase().trim();
    const isMatch = subjects.some((s: string) => tSub.includes(s));
    return { allowed: isMatch, message: isMatch ? '' : 'Anda tidak memiliki akses ke Mata Pelajaran ini.', role };
  }

  return { allowed: false, message: 'Role tidak dikenali.', role };
}

function mapExamWithDynamicPin(exam: Record<string, unknown>, now: Date) {
  const info = getDynamicPinInfo(exam.pin, exam.exam_id, now);
  return {
    ...exam,
    dynamic_pin: info.token,
    dynamic_pin_expires_at: info.expires_at,
    dynamic_pin_slot_minutes: info.slot_minutes,
  };
}

// GET: Daftar ujian
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!userID || !token) return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });

  const user = await verifySessionUser(userID, token);
  if (!user) {
    return NextResponse.json([], { status: 200 }); // Kembalikan array kosong bukan 401
  }

  const now = new Date();

  // Auto-update status ujian berdasarkan waktu
  const { data: allExams } = await supabaseAdmin.from('exams').select('*');
  for (const exam of allExams || []) {
    const start = new Date(exam.start_date);
    const end = new Date(exam.end_date);
    let newStatus = exam.status;

    if (now > end && exam.status !== 'Completed') newStatus = 'Non-Aktif';
    else if (now >= start && now <= end && exam.status === 'Non-Aktif') newStatus = 'Aktif';
    else if (now < start) newStatus = 'Non-Aktif';

    if (newStatus !== exam.status) {
      await supabaseAdmin.from('exams').update({ status: newStatus }).eq('exam_id', exam.exam_id);
    }
  }

  // Filter berdasarkan role
  let query = supabaseAdmin.from('exams').select('*').order('created_at', { ascending: false });

  if (user.role === 'Guru') {
    const assignments = String(user.kelas || '')
      .split(',')
      .map((a: string) => a.split(':')[0]?.trim().toLowerCase())
      .filter((value: string | undefined) => Boolean(value) && value !== '-');
    // Guru lihat ujian mapelnya - filter sisi server sederhana
    const { data: exams } = await query;
    const filtered = (exams || []).filter(e =>
      assignments.some((a: string) => String(e.subject).toLowerCase().includes(a))
    );
    const nowForPin = new Date();
    return NextResponse.json(filtered.map((exam) => mapExamWithDynamicPin(exam as Record<string, unknown>, nowForPin)));
  }

  const { data: exams } = await query;
  const nowForPin = new Date();
  return NextResponse.json((exams || []).map((exam) => mapExamWithDynamicPin(exam as Record<string, unknown>, nowForPin)));
}

// POST: Buat ujian baru
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, subject, kelas, date, endDate, duration, pin, shuffleConfig } = body;

    const access = await checkUserAccess(userID, token, subject, kelas);
    if (!access.allowed) {
      return NextResponse.json({ success: false, message: access.message });
    }

    const startDate = new Date(date);
    const endDateObj = new Date(endDate);

    if (isNaN(startDate.getTime()) || isNaN(endDateObj.getTime())) {
      return NextResponse.json({ success: false, message: 'Format tanggal tidak valid.' });
    }
    if (endDateObj <= startDate) {
      return NextResponse.json({ success: false, message: 'Waktu Selesai harus lebih akhir dari Waktu Mulai.' });
    }
    if (parseKelasList(kelas).length === 0) {
      return NextResponse.json({ success: false, message: 'Minimal pilih satu kelas ujian.' });
    }

    const conflict = await findClassScheduleConflict({
      kelas,
      startDate,
      endDate: endDateObj,
    });
    if (conflict.hasConflict) {
      return NextResponse.json({ success: false, message: conflict.message });
    }

    const cleanSubject = subject.toString().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const randomNum = Math.floor(1000 + Math.random() * 9000);
    const examId = `EXM-${cleanSubject}_${randomNum}`;

    const now = new Date();
    const initialStatus = now >= startDate && now <= endDateObj ? 'Aktif' : 'Non-Aktif';

    const defaultShuffle = { PG: true, PG_KOMPLEKS: true, BS: true, JODOH: true, Esai: true };
    const pinSeed = normalizePinSeed(pin);

    const { error } = await supabaseAdmin.from('exams').insert({
      exam_id: examId,
      subject,
      kelas,
      start_date: startDate.toISOString(),
      duration: parseInt(duration),
      pin: pinSeed,
      status: initialStatus,
      end_date: endDateObj.toISOString(),
      shuffle_config: shuffleConfig || defaultShuffle,
    });

    if (error) throw error;
    return NextResponse.json({ success: true, examId });
  } catch (err) {
    console.error('Create exam error:', err);
    return NextResponse.json({ success: false, message: 'Gagal membuat ujian: ' + String(err) });
  }
}

// PUT: Update ujian
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, examId, subject, kelas, date, endDate, duration, pin, shuffleConfig } = body;

    const access = await checkUserAccess(userID, token, subject, kelas);
    if (!access.allowed) {
      return NextResponse.json({ success: false, message: access.message });
    }

    const startDate = new Date(date);
    const endDateObj = new Date(endDate);

    if (isNaN(startDate.getTime()) || isNaN(endDateObj.getTime())) {
      return NextResponse.json({ success: false, message: 'Format tanggal tidak valid.' });
    }
    if (endDateObj <= startDate) {
      return NextResponse.json({ success: false, message: 'Waktu Selesai harus lebih akhir dari Waktu Mulai.' });
    }
    if (parseKelasList(kelas).length === 0) {
      return NextResponse.json({ success: false, message: 'Minimal pilih satu kelas ujian.' });
    }

    const conflict = await findClassScheduleConflict({
      kelas,
      startDate,
      endDate: endDateObj,
      excludeExamId: String(examId || ''),
    });
    if (conflict.hasConflict) {
      return NextResponse.json({ success: false, message: conflict.message });
    }

    const now = new Date();
    const newStatus = endDateObj > now ? 'Aktif' : 'Non-Aktif';

    const updatePayload: Record<string, unknown> = {
      subject, kelas,
      start_date: startDate.toISOString(),
      duration: parseInt(duration),
      end_date: endDateObj.toISOString(),
      shuffle_config: shuffleConfig || { PG: true, PG_KOMPLEKS: true, BS: true, JODOH: true, Esai: true },
      status: newStatus,
      updated_at: new Date().toISOString(),
    };

    if (String(pin || '').trim()) {
      updatePayload.pin = normalizePinSeed(pin);
    }

    const { error } = await supabaseAdmin.from('exams').update(updatePayload).eq('exam_id', examId);

    if (error) throw error;
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal update ujian: ' + String(err) });
  }
}

// DELETE: Hapus ujian
export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, examId } = await request.json();

    // Verifikasi session
    const user = await verifySessionUser(userID, token, {
      requireActive: true,
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' });
    }

    // Cek ujian ada
    const { data: exam } = await supabaseAdmin
      .from('exams')
      .select('subject, kelas')
      .eq('exam_id', examId)
      .maybeSingle();

    if (!exam) {
      return NextResponse.json({ success: false, message: 'Ujian tidak ditemukan.' });
    }

    // Hapus questions dulu (foreign key)
    await supabaseAdmin.from('questions').delete().eq('exam_id', examId);

    // Hapus responses
    await supabaseAdmin.from('responses').delete().eq('exam_id', examId);

    // Hapus logs
    await supabaseAdmin.from('logs').delete().eq('exam_id', examId);

    // Hapus ujian
    const { error } = await supabaseAdmin.from('exams').delete().eq('exam_id', examId);
    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Delete exam error:', err);
    return NextResponse.json({ success: false, message: 'Gagal hapus ujian: ' + String(err) });
  }
}
