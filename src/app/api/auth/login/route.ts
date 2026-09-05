// src/app/api/auth/login/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { v4 as uuidv4 } from 'uuid';
import { DYNAMIC_PIN_LENGTH, matchesDynamicExamPin, normalizePinToken } from '@/lib/exam-pin';
import { getWibDateKey } from '@/lib/timezone';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { getClientIp, isIpAllowed } from '@/lib/ip-check';

// Validasi PIN dinamis 6 karakter untuk siswa.
async function validateExamPIN(pin: string, userKelas: string) {
  const normalizedPin = normalizePinToken(pin);
  if (normalizedPin.length !== DYNAMIC_PIN_LENGTH) {
    return { valid: false, message: `PIN harus ${DYNAMIC_PIN_LENGTH} karakter (huruf kapital dan angka).` };
  }

  const now = new Date();
  const nowWibDate = getWibDateKey(now);

  const { data: allExams, error } = await supabaseAdmin
    .from('exams')
    .select('exam_id, pin, subject, duration, kelas, start_date, end_date, status, jenis_ujian')
    .order('start_date', { ascending: false });

  if (error || !allExams || allExams.length === 0) {
    return { valid: false, message: 'PIN salah, Kelas tidak sesuai, atau Ujian tidak aktif.' };
  }

  const activeJenisUjian = await getActiveJenisUjian();
  const examsForPeriod = (allExams || []).filter((e: { jenis_ujian?: string }) => {
    if (!e.jenis_ujian) return activeJenisUjian === DEFAULT_JENIS_UJIAN;
    return e.jenis_ujian === activeJenisUjian;
  });

  const exams = examsForPeriod;

  let upcomingMatchFound = false;
  let expiredMatchFound = false;
  let notTodayWibMatchFound = false;

  for (const exam of exams) {
    const allowedKelas = String(exam.kelas || '')
      .split(',')
      .map((c: string) => c.trim())
      .filter(Boolean);
    if (!allowedKelas.includes(String(userKelas || '').trim())) continue;

    const pinMatched = matchesDynamicExamPin(normalizedPin, exam.pin, exam.exam_id, now, 1, exam.start_date);
    if (!pinMatched) continue;

    const startDate = new Date(exam.start_date);
    const endDate = new Date(exam.end_date);
    const status = String(exam.status || '').toLowerCase();
    const examWibDate = getWibDateKey(startDate);

    if (examWibDate !== nowWibDate) {
      notTodayWibMatchFound = true;
      continue;
    }

    if (status === 'completed') {
      return {
        valid: true,
        data: { id: exam.exam_id, subject: exam.subject, duration: exam.duration, kelas: exam.kelas },
        viewResultsOnly: true,
      };
    }

    if (now < startDate) {
      upcomingMatchFound = true;
      continue;
    }

    if (now > endDate) {
      expiredMatchFound = true;
      if (status === 'aktif') {
        await supabaseAdmin.from('exams').update({ status: 'Non-Aktif' }).eq('exam_id', exam.exam_id);
      }
      continue;
    }

    if (status !== 'aktif') {
      await supabaseAdmin.from('exams').update({ status: 'Aktif' }).eq('exam_id', exam.exam_id);
    }

    return {
      valid: true,
      data: { id: exam.exam_id, subject: exam.subject, duration: exam.duration, kelas: exam.kelas },
    };
  }

  if (upcomingMatchFound) {
    return { valid: false, message: 'Ujian belum dimulai. Harap tunggu jadwal mulai.' };
  }
  if (expiredMatchFound) {
    return { valid: false, message: 'Waktu ujian telah berakhir.' };
  }
  if (notTodayWibMatchFound) {
    return { valid: false, message: 'PIN hanya berlaku untuk ujian yang terjadwal hari ini (WIB).' };
  }
  return { valid: false, message: 'PIN salah, Kelas tidak sesuai, atau Ujian tidak aktif.' };
}

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type LoginExamData = {
  id: string;
  subject: string;
  duration: number;
  kelas: string;
  totalQuestions?: number;
};

async function attachQuestionCount(examData: LoginExamData | null | undefined): Promise<LoginExamData | null> {
  const examId = String(examData?.id || '').trim();
  if (!examId || !examData) return null;

  const { count, error } = await supabaseAdmin
    .from('questions')
    .select('question_id', { count: 'exact', head: true })
    .eq('exam_id', examId);

  return {
    ...examData,
    totalQuestions: error ? 0 : (count || 0),
  };
}

// Simpan token sesi dengan retry + verifikasi baca balik
async function persistSessionToken(userID: string, token: string): Promise<boolean> {
  const uid = String(userID || '').trim();
  const tkn = String(token || '').trim();
  if (!uid || !tkn) return false;

  for (let writeAttempt = 1; writeAttempt <= 3; writeAttempt++) {
    // Gunakan update dengan select atomic balik untuk meminimalkan beban koneksi database
    const { data, error: writeError } = await supabaseAdmin
      .from('users')
      .update({ session_token: tkn })
      .eq('user_id', uid)
      .select('session_token')
      .maybeSingle();

    if (!writeError && data?.session_token === tkn) {
      return true;
    }

    if (!writeError) {
      // Fallback 1 kali cek cepat jika select balik kosong
      const { data: checkData } = await supabaseAdmin
        .from('users')
        .select('session_token')
        .eq('user_id', uid)
        .limit(1);

      if (String(checkData?.[0]?.session_token || '') === tkn) {
        return true;
      }
    }

    // Exponential backoff ringan: 150ms, 300ms
    if (writeAttempt < 3) {
      await delay(150 * Math.pow(2, writeAttempt - 1));
    }
  }

  return false;
}

export async function POST(request: NextRequest) {
  try {
    const { userId, password, pin, isAdminLogin } = await request.json();

    // Cari user di database
    let users = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { data, error } = await supabaseAdmin
        .from('users')
        .select('*')
        .ilike('user_id', userId.trim())
        .limit(1);
      if (!error && data && data.length > 0) { users = data; break; }
      if (attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt));
    }

    if (!users || users.length === 0) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    const user = users[0];

    // Validasi password
    if (user.password !== password.trim()) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    // Validasi status aktif
    if (!user.is_active) {
      return NextResponse.json({ success: false, message: 'Akun Anda dinonaktifkan. Hubungi Admin.' });
    }

    const role = user.role;

    // Validasi tipe login - otomatis berdasarkan role
    // isAdminLogin = false untuk siswa (dengan PIN), true untuk admin/guru/kepala sekolah (tanpa PIN)
    const isStaffRole = role === 'Admin' || role === 'Guru' || role === 'Kepala Sekolah';
    if (isAdminLogin && !isStaffRole) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let examData = null;

    // Proses khusus siswa
    if (role === 'Siswa') {
      if (!pin) {
        return NextResponse.json({ success: false, message: 'Siswa wajib mengisi PIN Sesi Ujian.' });
      }

      // Validasi pembatasan IP jaringan sekolah jika fitur diaktifkan
      const { data: configRows } = await supabaseAdmin
        .from('config')
        .select('key, value')
        .in('key', ['exam_ip_restriction_enabled', 'exam_allowed_ips']);

      const cfgMap: Record<string, string> = {};
      (configRows || []).forEach(r => { cfgMap[r.key] = r.value; });

      if (cfgMap.exam_ip_restriction_enabled === 'true' && cfgMap.exam_allowed_ips?.trim()) {
        const clientIp = getClientIp(request);
        if (!isIpAllowed(clientIp, cfgMap.exam_allowed_ips)) {
          return NextResponse.json({
            success: false,
            message: `Akses ditolak: Anda mencoba login di luar jaringan resmi sekolah yang diizinkan (IP terdeteksi: ${clientIp}). Hubungi pengawas/proktor.`,
          });
        }
      }

      const check = await validateExamPIN(pin, user.kelas);
      if (!check.valid) {
        return NextResponse.json({ success: false, message: check.message });
      }
      examData = await attachQuestionCount(check.data || null);

      // Cek apakah siswa sudah mengerjakan
      const { data: existing } = await supabaseAdmin
        .from('responses')
        .select('response_id, status')
        .eq('user_id', user.user_id)
        .eq('exam_id', examData!.id)
        .limit(1);

      if (existing && existing.length > 0) {
        const resp = existing[0];
        const st = String(resp.status).toLowerCase();
        if (st === 'curang') {
          return NextResponse.json({
            success: false,
            message: 'Akses ujian ditutup oleh admin karena pelanggaran. Hubungi pengawas. Login ulang dibuka setelah data rekap dihapus admin.',
          });
        }
        if (st === 'in progress') {
          const activeSessionToken = String(user.session_token || '').trim();
          if (activeSessionToken) {
            return NextResponse.json({
              success: false,
              message: 'Sesi ujian Anda masih aktif. Login ulang dikunci. Hubungi admin untuk Reset di Monitor Ujian atau Hapus di Rekap Nilai.',
            });
          }
        }
        if (st === 'completed' || st === 'selesai') {
          // Buat token baru
          const token = uuidv4();
          const tokenSaved = await persistSessionToken(user.user_id, token);
          if (!tokenSaved) {
            return NextResponse.json({ success: false, message: 'Gagal menyimpan sesi login. Silakan coba lagi.' });
          }

          // Ambil config show_exam_result
          const { data: cfg } = await supabaseAdmin.from('config').select('value').eq('key', 'show_exam_result').single();
          const showExamResult = cfg ? cfg.value !== 'false' : true;

          return NextResponse.json({
            success: true,
            token,
            role,
            userID: user.user_id,
            username: user.nama,
            nip: user.nip || '',
            nis: user.nis || '',
            kelas: user.kelas || '',
            examData,
            viewResultsOnly: true,
            responseId: resp.response_id,
            showExamResult,
          });
        }
      }
    }

    // Generate token sesi
    const token = uuidv4();
    const tokenSaved = await persistSessionToken(user.user_id, token);
    if (!tokenSaved) {
      return NextResponse.json({ success: false, message: 'Gagal menyimpan sesi login. Silakan coba lagi.' });
    }

    return NextResponse.json({
      success: true,
      token,
      role,
      userID: user.user_id,
      username: user.nama,
      nip: user.nip || '',
      nis: user.nis || '',
      kelas: user.kelas || '',
      examData,
    });

  } catch (err) {
    console.error('Login error:', err);
    return NextResponse.json({ success: false, message: 'Terjadi kesalahan server.' }, { status: 500 });
  }
}
