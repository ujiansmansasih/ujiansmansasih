// src/app/api/question-bank/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope, filterRowsByGuruScope } from '@/lib/guru-scope';
import { matchesClassFilter } from '@/lib/class-utils';
import {
  detectQuestionDifficulty,
  detectQuestionLevel,
  normalizeTagList,
  removeWorkflowMetaTags,
} from '@/lib/question-workflow';

// Helper verifikasi session
async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
    attempts: 6,
    baseDelayMs: 220,
  });
}

function parseRequiredPoint(raw: unknown): number | null {
  const parsed = parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

function normalizeDeleteFilterText(raw: unknown): string {
  return String(raw || '').trim();
}

function normalizeSearchText(raw: unknown): string {
  return String(raw || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function stripHtmlText(raw: unknown): string {
  return String(raw || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

// GET: Ambil daftar soal dari bank
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID') || '';
  const token = searchParams.get('token') || '';
  const subject = searchParams.get('subject') || '';
  const kelas = searchParams.get('kelas') || '';
  const type = searchParams.get('type') || '';

  const user = await verifySession(userID, token);
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = supabaseAdmin.from('question_bank').select('*').order('created_at') as any;
  if (subject) query = query.ilike('subject', `%${subject}%`);
  if (type) query = query.eq('type', type);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let rows = data || [];
  if (user.role === 'Guru') {
    rows = filterRowsByGuruScope(
      rows,
      user.kelas || '',
      (row) => (row as { subject?: string }).subject,
      (row) => (row as { kelas?: string }).kelas
    );
  }
  if (kelas) {
    rows = rows.filter((row: { kelas?: string }) => matchesClassFilter(row.kelas, kelas));
  }

  rows = rows
    .map((row: Record<string, unknown>) => {
      const tags = normalizeTagList(row.tags);
      return {
        ...row,
        tags: removeWorkflowMetaTags(tags),
        question_level: detectQuestionLevel(tags),
        question_difficulty: detectQuestionDifficulty(tags),
      };
    });

  return NextResponse.json(rows);
}

// POST: Tambah soal ke bank
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      userID,
      token,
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

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }
    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', subject, kelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Soal di luar mapel/kelas yang ditugaskan admin.' });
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
    const cleanTags = removeWorkflowMetaTags(normalizeTagList(tags));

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
      tags: cleanTags,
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

    const user = await verifySession(userID, token);
    if (!user) {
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
    const baseUserTags = removeWorkflowMetaTags(normalizeTagList(tags));

    const baseUpdate = {
      subject,
      type,
      content,
      image_url: image || '',
      options: parsedOptions,
      correct_answer: correct || '',
      is_required: isRequired !== false,
      point: parsedPoint,
    };

    const targetBankIds = Array.isArray(bankIds)
      ? Array.from(new Set(bankIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)))
      : [];

    if (targetBankIds.length > 0) {
      const { data: existingRows } = await supabaseAdmin
        .from('question_bank')
        .select('bank_id, subject, kelas')
        .in('bank_id', targetBankIds);
      const existingList = existingRows || [];

      if (existingList.length !== targetBankIds.length) {
        return NextResponse.json({ success: false, message: 'Sebagian soal tidak ditemukan.' });
      }

      if (user.role === 'Guru') {
        const unauthorizedSource = existingList.find((row) => !canGuruAccessScope(user.kelas || '', row.subject, row.kelas));
        if (unauthorizedSource) {
          return NextResponse.json({ success: false, message: 'Akses ditolak. Ada soal di luar mapel/kelas tugas Anda.' });
        }

        if (preserveKelas === false) {
          const sourceForFallback = existingList[0];
          const targetSubject = subject || sourceForFallback?.subject || '';
          const targetKelas = kelas || sourceForFallback?.kelas || '';
          if (!canGuruAccessScope(user.kelas || '', targetSubject, targetKelas)) {
            return NextResponse.json({ success: false, message: 'Akses ditolak. Kelas tujuan di luar assignment admin.' });
          }
        } else {
          const invalidTarget = existingList.find((row) => !canGuruAccessScope(user.kelas || '', subject || row.subject, row.kelas));
          if (invalidTarget) {
            return NextResponse.json({ success: false, message: 'Akses ditolak. Perubahan mapel tidak sesuai assignment kelas.' });
          }
        }
      }

      // Bulk edit: default pertahankan kelas asli tiap soal agar aman lintas kelas.
      if (preserveKelas === false && !kelas) {
        return NextResponse.json({ success: false, message: 'Kelas tujuan wajib dipilih untuk update massal.' });
      }

      for (const row of existingList as Array<{ bank_id: string; subject: string; kelas: string }>) {
        const updatePayload = preserveKelas === false
          ? { ...baseUpdate, kelas, tags: baseUserTags }
          : { ...baseUpdate, tags: baseUserTags };

        const { error } = await supabaseAdmin
          .from('question_bank')
          .update(updatePayload)
          .eq('bank_id', row.bank_id);

        if (error) {
          console.error('Bulk update error:', error);
          return NextResponse.json({ success: false, message: 'Gagal update massal: ' + error.message });
        }
      }

      return NextResponse.json({ success: true, updated: targetBankIds.length, bulk: true });
    }

    if (!bankId) {
      return NextResponse.json({ success: false, message: 'bankId tidak ditemukan.' });
    }

    const { data: existing } = await supabaseAdmin
      .from('question_bank')
      .select('bank_id, subject, kelas')
      .eq('bank_id', bankId)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan.' });
    }

    if (user.role === 'Guru') {
      if (!canGuruAccessScope(user.kelas || '', existing.subject, existing.kelas)) {
        return NextResponse.json({ success: false, message: 'Akses ditolak. Soal ini bukan wilayah tugas Anda.' });
      }
      if (!canGuruAccessScope(user.kelas || '', subject || existing.subject, kelas || existing.kelas)) {
        return NextResponse.json({ success: false, message: 'Akses ditolak. Perubahan mapel/kelas tidak sesuai assignment admin.' });
      }
    }

    const { error } = await supabaseAdmin
      .from('question_bank')
      .update({ ...baseUpdate, kelas, tags: baseUserTags })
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
    const body = await request.json();
    const { userID, token, bankId } = body;
    const bankIds = Array.isArray(body?.bankIds)
      ? Array.from(new Set(body.bankIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)))
      : [];
    const deleteByFilter = body?.deleteByFilter === true;
    const filterSubject = normalizeDeleteFilterText(body?.subject);
    const filterKelas = normalizeDeleteFilterText(body?.kelas);
    const filterType = normalizeDeleteFilterText(body?.type);
    const filterSearch = normalizeSearchText(body?.search);

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    if (deleteByFilter) {
      if (!filterSubject && !filterKelas && !filterType && !filterSearch) {
        return NextResponse.json({
          success: false,
          message: 'Pilih minimal satu filter (mapel/kelas/tipe/pencarian) untuk hapus massal via server.',
        });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let query = supabaseAdmin.from('question_bank').select('bank_id, subject, kelas, type, content') as any;
      if (filterSubject) query = query.ilike('subject', `%${filterSubject}%`);
      if (filterType) query = query.eq('type', filterType);

      const { data: candidates, error: queryError } = await query;
      if (queryError) {
        return NextResponse.json({ success: false, message: 'Gagal memuat data filter: ' + queryError.message });
      }

      let rows = candidates || [];
      if (user.role === 'Guru') {
        rows = filterRowsByGuruScope(
          rows,
          user.kelas || '',
          (row) => (row as { subject?: string }).subject,
          (row) => (row as { kelas?: string }).kelas
        );
      }
      if (filterKelas) {
        rows = rows.filter((row: { kelas?: string }) => matchesClassFilter(row.kelas, filterKelas));
      }
      if (filterSearch) {
        rows = rows.filter((row: { content?: string; type?: string }) => {
          const contentText = stripHtmlText(row.content).toLowerCase();
          const typeText = String(row.type || '').toLowerCase();
          return contentText.includes(filterSearch) || typeText.includes(filterSearch);
        });
      }

      const targetIds = Array.from(
        new Set(rows.map((row: { bank_id?: string }) => String(row.bank_id || '').trim()).filter(Boolean))
      );

      if (targetIds.length === 0) {
        return NextResponse.json({
          success: true,
          bulk: true,
          by_filter: true,
          deleted: 0,
          message: 'Tidak ada soal yang cocok dengan filter untuk dihapus.',
        });
      }

      const CHUNK_SIZE = 500;
      let deleted = 0;
      for (let i = 0; i < targetIds.length; i += CHUNK_SIZE) {
        const chunkIds = targetIds.slice(i, i + CHUNK_SIZE);
        const { error: deleteError } = await supabaseAdmin
          .from('question_bank')
          .delete()
          .in('bank_id', chunkIds);
        if (deleteError) {
          return NextResponse.json({ success: false, message: 'Gagal hapus massal: ' + deleteError.message });
        }
        deleted += chunkIds.length;
      }

      return NextResponse.json({ success: true, bulk: true, by_filter: true, deleted });
    }

    if (bankIds.length > 0) {
      const { data: existingRows } = await supabaseAdmin
        .from('question_bank')
        .select('bank_id, subject, kelas')
        .in('bank_id', bankIds);

      const existingList = existingRows || [];
      if (existingList.length === 0) {
        return NextResponse.json({ success: false, message: 'Tidak ada soal yang ditemukan untuk dihapus.' });
      }

      if (existingList.length !== bankIds.length) {
        return NextResponse.json({ success: false, message: 'Sebagian soal tidak ditemukan. Muat ulang data lalu coba lagi.' });
      }

      if (user.role === 'Guru') {
        const unauthorized = existingList.find((row) => !canGuruAccessScope(user.kelas || '', row.subject, row.kelas));
        if (unauthorized) {
          return NextResponse.json({ success: false, message: 'Akses ditolak. Ada soal di luar wilayah tugas Anda.' });
        }
      }

      const { error } = await supabaseAdmin
        .from('question_bank')
        .delete()
        .in('bank_id', bankIds);

      if (error) {
        return NextResponse.json({ success: false, message: 'Gagal hapus massal: ' + error.message });
      }

      return NextResponse.json({ success: true, bulk: true, deleted: bankIds.length });
    }

    if (!bankId) {
      return NextResponse.json({ success: false, message: 'bankId tidak ditemukan.' });
    }

    const { data: existing } = await supabaseAdmin
      .from('question_bank')
      .select('subject, kelas')
      .eq('bank_id', bankId)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan.' });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', existing.subject, existing.kelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Soal ini bukan wilayah tugas Anda.' });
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
