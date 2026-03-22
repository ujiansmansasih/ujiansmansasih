// src/app/api/question-bank/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

// Helper verifikasi session
async function verifySession(userID: string, token: string) {
  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
  return user?.role || null;
}

function parseRequiredPoint(raw: unknown): number | null {
  const parsed = parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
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
  if (type) query = query.eq('type', type);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let rows = data || [];
  if (kelas) {
    const target = kelas.trim().toLowerCase();
    rows = rows.filter((row: { kelas?: string }) => {
      const kelasList = String(row.kelas || '')
        .split(',')
        .map(k => k.trim().toLowerCase())
        .filter(Boolean);
      return kelasList.includes(target);
    });
  }

  return NextResponse.json(rows);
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
    const parsedPoint = parseRequiredPoint(point);
    if (parsedPoint === null) {
      return NextResponse.json({ success: false, message: 'Bobot nilai wajib diisi dan harus lebih dari 0.' });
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
      point: parsedPoint,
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
    const {
      userID,
      token,
      bankId,
      bankIds,
      preserveKelas,
      subject,
      kelas,
      type,
      content,
      image,
      options,
      correct,
      isRequired,
      point,
      tags,
    } = body;

    const role = await verifySession(userID, token);
    if (!role) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }
    if (!Array.isArray(parsedOptions)) parsedOptions = [];
    const parsedPoint = parseRequiredPoint(point);
    if (parsedPoint === null) {
      return NextResponse.json({ success: false, message: 'Bobot nilai wajib diisi dan harus lebih dari 0.' });
    }

    const baseUpdate = {
      subject,
      type,
      content,
      image_url: image || '',
      options: parsedOptions,
      correct_answer: correct || '',
      is_required: isRequired !== false,
      point: parsedPoint,
      tags: Array.isArray(tags) ? tags : [],
    };

    const targetBankIds = Array.isArray(bankIds)
      ? Array.from(new Set(bankIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)))
      : [];

    if (targetBankIds.length > 0) {
      // Bulk edit: default pertahankan kelas asli tiap soal agar aman lintas kelas.
      if (preserveKelas === false && !kelas) {
        return NextResponse.json({ success: false, message: 'Kelas tujuan wajib dipilih untuk update massal.' });
      }

      const updatePayload = preserveKelas === false
        ? { ...baseUpdate, kelas }
        : baseUpdate;

      const { error } = await supabaseAdmin
        .from('question_bank')
        .update(updatePayload)
        .in('bank_id', targetBankIds);

      if (error) {
        console.error('Bulk update error:', error);
        return NextResponse.json({ success: false, message: 'Gagal update massal: ' + error.message });
      }

      return NextResponse.json({ success: true, updated: targetBankIds.length, bulk: true });
    }

    if (!bankId) {
      return NextResponse.json({ success: false, message: 'bankId tidak ditemukan.' });
    }

    const { error } = await supabaseAdmin
      .from('question_bank')
      .update({ ...baseUpdate, kelas })
      .eq('bank_id', bankId);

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
