// src/app/api/auth/login/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { v4 as uuidv4 } from 'uuid';
import { DYNAMIC_PIN_LENGTH, matchesDynamicExamPin, normalizePinToken } from '@/lib/exam-pin';

function getWibDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value || '0000';
  const m = parts.find((p) => p.type === 'month')?.value || '00';
  const d = parts.find((p) => p.type === 'day')?.value || '00';
  return `${y}-${m}-${d}`;
}

// Validasi PIN dinamis 6 karakter untuk siswa.
async function validateExamPIN(pin: string, userKelas: string) {
  const normalizedPin = normalizePinToken(pin);
  if (normalizedPin.length !== DYNAMIC_PIN_LENGTH) {
    return { valid: false, message: `PIN harus ${DYNAMIC_PIN_LENGTH} karakter (huruf kapital dan angka).` };
  }

  const now = new Date();
  const nowWibDate = getWibDateKey(now);

  const { data: exams, error } = await supabaseAdmin
    .from('exams')
    .select('*')
    .order('start_date', { ascending: false });

  if (error || !exams || exams.length === 0) {
    return { valid: false, message: 'PIN salah, Kelas tidak sesuai, atau Ujian tidak aktif.' };
  }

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

// Simpan token sesi dengan retry + verifikasi baca balik
async function persistSessionToken(userID: string, token: string): Promise<boolean> {
  const uid = String(userID || '').trim();
  const tkn = String(token || '').trim();
  if (!uid || !tkn) return false;

  for (let writeAttempt = 1; writeAttempt <= 3; writeAttempt++) {
    const { error: writeError } = await supabaseAdmin
      .from('users')
      .update({ session_token: tkn })
      .eq('user_id', uid);

    if (!writeError) {
      for (let readAttempt = 1; readAttempt <= 6; readAttempt++) {
        const { data } = await supabaseAdmin
          .from('users')
          .select('session_token')
          .eq('user_id', uid)
          .limit(1);

        const currentToken = String(data?.[0]?.session_token || '');
        if (currentToken === tkn) return true;
        await delay(120 * readAttempt);
      }
    }

    await delay(160 * writeAttempt);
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
        .eq('user_id', userId.trim())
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
    // isAdminLogin = false untuk siswa (dengan PIN), true untuk admin/guru (tanpa PIN)
    const isAdmin = role === 'Admin' || role === 'Guru';
    if (isAdmin && role === 'Siswa') {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
    }

    let examData = null;

    // Proses khusus siswa
    if (role === 'Siswa') {
      if (!pin) {
        return NextResponse.json({ success: false, message: 'Siswa wajib mengisi PIN Sesi Ujian.' });
      }

      const check = await validateExamPIN(pin, user.kelas);
      if (!check.valid) {
        return NextResponse.json({ success: false, message: check.message });
      }
      examData = check.data;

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
