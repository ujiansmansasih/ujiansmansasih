// src/app/api/exams/route.ts
// GET daftar ujian, POST buat ujian baru - migrasi dari getExamList & createExam GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { getDynamicPinInfo, normalizePinSeed } from '@/lib/exam-pin';
import { filterRowsByGuruScope } from '@/lib/guru-scope';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { invalidateExamScheduleCache, invalidateQuestionCountCache } from '@/lib/exam-schedule-cache';
import { formatClassCsvDisplay, formatClassTokenDisplay, parseClassCsv } from '@/lib/class-utils';

type ExamScheduleRow = {
  exam_id: string;
  subject: string;
  kelas: string;
  status: string;
  start_date: string;
  end_date: string;
  jenis_ujian?: string | null;
};

function parseKelasList(raw: unknown): string[] {
  return parseClassCsv(raw);
}

function formatDateTimeId(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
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
  jenisUjian?: string | null;
}) {
  const { kelas, startDate, endDate, excludeExamId, jenisUjian } = params;
  const incomingKelas = parseKelasList(kelas);
  if (incomingKelas.length === 0) {
    return { hasConflict: false as const };
  }

  const activePeriod = jenisUjian ?? (await getActiveJenisUjian());

  const { data: candidates, error } = await supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, status, start_date, end_date, jenis_ujian')
    .lt('start_date', endDate.toISOString())
    .gt('end_date', startDate.toISOString())
    .order('start_date', { ascending: true });

  if (error) throw error;

  const rows = (candidates || []) as ExamScheduleRow[];
  for (const row of rows) {
    if (excludeExamId && String(row.exam_id) === String(excludeExamId)) continue;
    const rowPeriod = row.jenis_ujian || DEFAULT_JENIS_UJIAN;
    if (rowPeriod !== activePeriod) continue;

    const rowStart = new Date(row.start_date);
    const rowEnd = new Date(row.end_date);
    if (Number.isNaN(rowStart.getTime()) || Number.isNaN(rowEnd.getTime())) continue;
    const overlapsInTime = startDate < rowEnd && endDate > rowStart;
    if (!overlapsInTime) continue;

    const rowKelas = parseKelasList(row.kelas);
    const kelasBentrok = incomingKelas
      .filter((k) => rowKelas.includes(k))
      .map((k) => formatClassTokenDisplay(k));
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

async function verifyAdminWriteAccess(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    requiredRole: 'Admin',
  });

  if (!user) {
    return { allowed: false as const, message: 'Akses ditolak. Hanya Admin yang dapat mengelola ujian.' };
  }

  return { allowed: true as const };
}

function mapExamWithDynamicPin(exam: Record<string, unknown>, now: Date) {
  const info = getDynamicPinInfo(exam.pin, exam.exam_id, now, exam.start_date);
  return {
    ...exam,
    kelas: formatClassCsvDisplay(exam.kelas, ', ') || String(exam.kelas || ''),
    dynamic_pin: info.token,
    dynamic_pin_phase: info.phase,
    initial_pin: info.initial_token,
    dynamic_pin_expires_at: info.expires_at,
    dynamic_pin_slot_minutes: info.slot_minutes,
  };
}

// GET: Daftar ujian
export async function GET(request: NextRequest) {
  const { userID, token } = extractRequestCredentials(request);

  if (!userID || !token) return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });

  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const now = new Date();

  // Ambil periode aktif lalu filter ujian langsung di level SQL agar tidak menarik seluruh histori lintas semester
  const activeJenisUjian = await getActiveJenisUjian();
  let examsQuery = supabaseAdmin
    .from('exams')
    .select('exam_id, subject, kelas, start_date, end_date, duration, pin, status, shuffle_config, jenis_ujian, created_at')
    .order('created_at', { ascending: false });

  if (activeJenisUjian === DEFAULT_JENIS_UJIAN) {
    examsQuery = examsQuery.or(`jenis_ujian.eq.${activeJenisUjian},jenis_ujian.is.null`);
  } else {
    examsQuery = examsQuery.eq('jenis_ujian', activeJenisUjian);
  }

  const { data: allFetchedExams } = await examsQuery;

  const statusUpdates: PromiseLike<unknown>[] = [];
  for (const exam of allFetchedExams || []) {
    const start = new Date(exam.start_date);
    const end = new Date(exam.end_date);
    let newStatus = exam.status;

    if (now > end && exam.status !== 'Completed') newStatus = 'Non-Aktif';
    else if (now >= start && now <= end && exam.status === 'Non-Aktif') newStatus = 'Aktif';
    else if (now < start) newStatus = 'Non-Aktif';

    if (newStatus !== exam.status) {
      exam.status = newStatus;
      statusUpdates.push(
        supabaseAdmin.from('exams').update({ status: newStatus }).eq('exam_id', exam.exam_id)
      );
    }
  }

  if (statusUpdates.length > 0) {
    await Promise.all(statusUpdates);
    invalidateExamScheduleCache();
  }

  const examsForPeriod = (allFetchedExams || []).filter((e: { jenis_ujian?: string }) => {
    if (!e.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return e.jenis_ujian === activeJenisUjian;
  });

  // Hanya tampilkan ujian yang sesuai dengan jenis_ujian aktif periode saat ini, urutkan A-Z berdasarkan mapel & kelas
  const exams = (examsForPeriod || []).sort((a: { subject?: string; kelas?: string }, b: { subject?: string; kelas?: string }) => {
    const subCmp = String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' });
    if (subCmp !== 0) return subCmp;
    return String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { numeric: true, sensitivity: 'base' });
  });

  if (user.role === 'Guru') {
    const filtered = filterRowsByGuruScope(
      exams || [],
      user.kelas || '',
      (row) => (row as { subject?: string }).subject,
      (row) => (row as { kelas?: string }).kelas
    );
    const nowForPin = new Date();
    return NextResponse.json(filtered.map((exam) => mapExamWithDynamicPin(exam as Record<string, unknown>, nowForPin)));
  }

  const nowForPin = new Date();
  return NextResponse.json(exams.map((exam) => mapExamWithDynamicPin(exam as Record<string, unknown>, nowForPin)));
}

// POST: Buat ujian baru
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, subject, kelas, date, endDate, duration, shuffleConfig } = body;

    const access = await verifyAdminWriteAccess(userID, token);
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
    // Selalu buat seed PIN baru di server saat create exam (tanpa input manual dari form).
    const pinSeed = normalizePinSeed('');
    const activeJenisUjian = await getActiveJenisUjian();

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
      jenis_ujian: activeJenisUjian,
    });

    if (error) throw error;
    invalidateExamScheduleCache();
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

    const access = await verifyAdminWriteAccess(userID, token);
    if (!access.allowed) {
      return NextResponse.json({ success: false, message: access.message }, { status: 403 });
    }

    if (!String(examId || '').trim()) {
      return NextResponse.json({ success: false, message: 'ID ujian tidak valid.' }, { status: 400 });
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

    const { data: existingExam } = await supabaseAdmin
      .from('exams')
      .select('jenis_ujian, status')
      .eq('exam_id', examId)
      .maybeSingle();

    const conflict = await findClassScheduleConflict({
      kelas,
      startDate,
      endDate: endDateObj,
      excludeExamId: String(examId || ''),
      jenisUjian: existingExam?.jenis_ujian || null,
    });
    if (conflict.hasConflict) {
      return NextResponse.json({ success: false, message: conflict.message });
    }

    const now = new Date();
    const newStatus =
      existingExam?.status === 'Completed'
        ? 'Completed'
        : now >= startDate && now <= endDateObj
          ? 'Aktif'
          : 'Non-Aktif';

    const updatePayload: Record<string, unknown> = {
      subject,
      kelas,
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
    invalidateExamScheduleCache();
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal update ujian: ' + String(err) }, { status: 500 });
  }
}

// DELETE: Hapus ujian (single, batch, atau berdasarkan nama mapel)
export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, examId, examIds, subject } = await request.json();

    // Verifikasi session (Admin & Kepala Sekolah)
    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Hanya Admin / Superadmin yang dapat menghapus jadwal ujian.' }, { status: 403 });
    }

    // 1. Hapus banyak ujian sekaligus berdasarkan examIds
    if (Array.isArray(examIds) && examIds.length > 0) {
      await supabaseAdmin.from('questions').delete().in('exam_id', examIds);
      await supabaseAdmin.from('responses').delete().in('exam_id', examIds);
      await supabaseAdmin.from('logs').delete().in('exam_id', examIds);
      const { error, count } = await supabaseAdmin.from('exams').delete({ count: 'exact' }).in('exam_id', examIds);
      if (error) throw error;
      invalidateExamScheduleCache();
      invalidateQuestionCountCache();
      return NextResponse.json({ success: true, count: count || examIds.length, message: `${examIds.length} jadwal mapel ujian berhasil dihapus.` });
    }

    // 2. Hapus seluruh jadwal ujian untuk nama mapel tertentu
    if (subject) {
      const { data: matchedExams } = await supabaseAdmin.from('exams').select('exam_id').eq('subject', subject);
      const ids = (matchedExams || []).map((e: { exam_id: string }) => e.exam_id);
      if (ids.length > 0) {
        await supabaseAdmin.from('questions').delete().in('exam_id', ids);
        await supabaseAdmin.from('responses').delete().in('exam_id', ids);
        await supabaseAdmin.from('logs').delete().in('exam_id', ids);
        const { error, count } = await supabaseAdmin.from('exams').delete({ count: 'exact' }).in('exam_id', ids);
        if (error) throw error;
        invalidateExamScheduleCache();
        invalidateQuestionCountCache();
        return NextResponse.json({ success: true, count: count || ids.length, message: `Seluruh jadwal mapel "${subject}" (${ids.length} jadwal) berhasil dihapus.` });
      }
      return NextResponse.json({ success: false, message: `Tidak ada jadwal ujian ditemukan untuk mapel "${subject}".` }, { status: 404 });
    }

    // 3. Hapus single exam berdasarkan examId
    if (examId) {
      const { data: exam } = await supabaseAdmin
        .from('exams')
        .select('subject, kelas')
        .eq('exam_id', examId)
        .maybeSingle();

      if (!exam) {
        return NextResponse.json({ success: false, message: 'Jadwal ujian tidak ditemukan.' }, { status: 404 });
      }

      await supabaseAdmin.from('questions').delete().eq('exam_id', examId);
      await supabaseAdmin.from('responses').delete().eq('exam_id', examId);
      await supabaseAdmin.from('logs').delete().eq('exam_id', examId);
      const { error } = await supabaseAdmin.from('exams').delete().eq('exam_id', examId);
      if (error) throw error;
      invalidateExamScheduleCache();
      invalidateQuestionCountCache(examId);

      return NextResponse.json({ success: true, message: `Mapel ujian "${exam.subject}" (Kelas ${formatClassCsvDisplay(exam.kelas, ', ') || exam.kelas}) berhasil dihapus.` });
    }

    return NextResponse.json({ success: false, message: 'Parameter ID ujian atau nama mapel tidak valid.' }, { status: 400 });
  } catch (err) {
    console.error('Delete exam error:', err);
    return NextResponse.json({ success: false, message: 'Gagal hapus ujian: ' + String(err) }, { status: 500 });
  }
}
