// src/app/api/question-bank/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

// Helper verifikasi session
async function verifySession(userID: string, token: string) {
  if (!userID || !token) return null;
  
  const { data: users } = await supabaseAdmin
    .from('users')
    .select('role, session_token, is_active')
    .eq('user_id', userID)
    .limit(1);

  if (!users || users.length === 0) return null;
  const user = users[0];
  if (user.session_token !== token) return null;
  if (!user.is_active) return null;
  if (user.role === 'Siswa') return null;
  return user.role as string;
}

// GET: Ambil daftar soal dari bank
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID') || '';
  const token = searchParams.get('token') || '';
  const subject = searchParams.get('subject') || '';
  const kelas = searchParams.get('kelas') || '';
  const type = searchParams.get('type') || '';

  const role = await verifySession(userID, token);
  if (!role) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = supabaseAdmin.from('question_bank').select('*').order('created_at') as any;
  if (subject) query = query.ilike('subject', `%${subject}%`);
  if (kelas) query = query.eq('kelas', kelas);
  if (type) query = query.eq('type', type);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json(data || []);
}

// POST: Tambah soal ke bank
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, subject, kelas, type, content, image, options, correct, isRequired, point, tags } = body;

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    if (!subject || !kelas || !type || !content) {
      return NextResponse.json({ success: false, message: 'Data tidak lengkap. Subject, kelas, tipe, dan konten wajib diisi.' });
    }

    const bankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 9999);

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }
    if (!Array.isArray(parsedOptions)) parsedOptions = [];

    const { error } = await supabaseAdmin.from('question_bank').insert({
      bank_id: bankId,
      subject,
      kelas,
      type,
      content,
      image_url: image || '',
      options: parsedOptions,
      correct_answer: correct || '',
      is_required: isRequired !== false,
      point: parseFloat(String(point || 10)),
      tags: Array.isArray(tags) ? tags : [],
      created_by: userID,
    });

    if (error) {
      console.error('Insert error:', error);
      return NextResponse.json({ success: false, message: 'Gagal menyimpan: ' + error.message });
    }

    return NextResponse.json({ success: true, bankId });
  } catch (err) {
    console.error('POST bank error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}

// PUT: Update soal bank
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, bankId, subject, kelas, type, content, image, options, correct, isRequired, point, tags } = body;

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }
    if (!Array.isArray(parsedOptions)) parsedOptions = [];

    const { error } = await supabaseAdmin.from('question_bank').update({
      subject,
      kelas,
      type,
      content,
      image_url: image || '',
      options: parsedOptions,
      correct_answer: correct || '',
      is_required: isRequired !== false,
      point: parseFloat(String(point || 10)),
      tags: Array.isArray(tags) ? tags : [],
    }).eq('bank_id', bankId);

    if (error) {
      console.error('Update error:', error);
      return NextResponse.json({ success: false, message: 'Gagal update: ' + error.message });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('PUT bank error:', err);
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}

// DELETE: Hapus soal bank
export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, bankId } = await request.json();

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    const { error } = await supabaseAdmin
      .from('question_bank')
      .delete()
      .eq('bank_id', bankId);

    if (error) {
      return NextResponse.json({ success: false, message: 'Gagal hapus: ' + error.message });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Server error: ' + String(err) });
  }
}