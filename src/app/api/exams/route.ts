// src/app/api/exams/route.ts
// GET daftar ujian, POST buat ujian baru — migrasi dari getExamList & createExam GAS

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// Helper: cek akses user ke ujian tertentu
async function checkUserAccess(userID: string, token: string, subject?: string, kelas?: string) {
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('role, kelas, session_token, is_active')
    .eq('user_id', userID)
    .single();

  if (!user || user.session_token !== token || !user.is_active) {
    return { allowed: false, message: 'Sesi tidak valid.', role: null };
  }

  const role = user.role;
  if (role === 'Admin') return { allowed: true, role };

  if (role === 'Guru' && subject && kelas) {
    const assignments = String(user.kelas || '').split(',');
    const tSub = subject.toLowerCase().trim();
    const tCls = kelas.toLowerCase().trim();
    const isMatch = assignments.some((rule: string) => {
      const parts = rule.split(':');
      if (parts.length < 2) return false;
      const rSub = parts[0].toLowerCase().trim();
      const rCls = parts[1].toLowerCase().trim();
      return tSub.includes(rSub) && tCls.includes(rCls);
    });
    return { allowed: isMatch, message: isMatch ? '' : 'Anda tidak memiliki akses ke Mata Pelajaran/Kelas ini.', role };
  }

  return { allowed: false, message: 'Role tidak dikenali.', role };
}

// GET: Daftar ujian
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!userID || !token) return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });

  const { data: users } = await supabaseAdmin
    .from('users')
    .select('role, kelas, session_token')
    .eq('user_id', userID)
    .limit(1);

  const user = users?.[0];

  if (!user || user.session_token !== token) {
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
    const assignments = String(user.kelas || '').split(',').map((a: string) => a.split(':')[0]?.trim().toLowerCase()).filter(Boolean);
    // Guru lihat ujian mapelnya — filter sisi server sederhana
    const { data: exams } = await query;
    const filtered = (exams || []).filter(e =>
      assignments.some((a: string) => String(e.subject).toLowerCase().includes(a))
    );
    return NextResponse.json(filtered);
  }

  const { data: exams } = await query;
  return NextResponse.json(exams || []);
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

    const cleanSubject = subject.toString().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const randomNum = Math.floor(1000 + Math.random() * 9000);
    const examId = `EXM-${cleanSubject}_${randomNum}`;

    const now = new Date();
    const initialStatus = now >= startDate && now <= endDateObj ? 'Aktif' : 'Non-Aktif';

    const defaultShuffle = { PG: false, PG_KOMPLEKS: false, BS: false, JODOH: false, Esai: false };

    const { error } = await supabaseAdmin.from('exams').insert({
      exam_id: examId,
      subject,
      kelas,
      start_date: startDate.toISOString(),
      duration: parseInt(duration),
      pin,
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

    const now = new Date();
    const newStatus = endDateObj > now ? 'Aktif' : 'Non-Aktif';

    const { error } = await supabaseAdmin.from('exams').update({
      subject, kelas,
      start_date: startDate.toISOString(),
      duration: parseInt(duration),
      pin,
      end_date: endDateObj.toISOString(),
      shuffle_config: shuffleConfig || { PG: false, PG_KOMPLEKS: false, BS: false, JODOH: false, Esai: false },
      status: newStatus,
      updated_at: new Date().toISOString(),
    }).eq('exam_id', examId);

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
    const { data: users } = await supabaseAdmin
      .from('users')
      .select('role, session_token, is_active')
      .eq('user_id', userID)
      .limit(1);

    const user = users?.[0];
    if (!user || user.session_token !== token || !user.is_active) {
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