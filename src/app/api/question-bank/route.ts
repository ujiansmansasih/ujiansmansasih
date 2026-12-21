// src/app/api/question-bank/route.ts
import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope, filterRowsByGuruScope, parseGuruScopes } from '@/lib/guru-scope';
import {
  expandClassQueryAliases,
  formatClassCsvDisplay,
  matchesClassFilter,
} from '@/lib/class-utils';
import {
  detectQuestionDifficulty,
  detectQuestionLevel,
  normalizeTagList,
  removeWorkflowMetaTags,
} from '@/lib/question-workflow';
import { getActiveJenisUjian, DEFAULT_JENIS_UJIAN } from '@/lib/jenis-ujian';
import { invalidateKisiSyncThrottle, syncBankQuestionsToKisiKisi } from '@/lib/kisi-sync';
import { fetchAllRows } from '@/lib/supabase-pagination';

function scheduleKisiSync(options: {
  subject?: string;
  jenisUjian?: string;
  fallbackUserId?: string;
}) {
  invalidateKisiSyncThrottle();
  after(async () => {
    try {
      await syncBankQuestionsToKisiKisi(options);
    } catch (syncErr) {
      console.error('[question-bank] background kisi sync error:', syncErr);
    }
  });
}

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

  const scopes = user.role === 'Guru' ? parseGuruScopes(user.kelas || '') : [];
  const guruSubjects = Array.from(new Set(scopes.map((s) => s.subject).filter(Boolean)));

  const activeJenisUjian = await getActiveJenisUjian();
  const jenisUjianParam = searchParams.get('jenis_ujian');
  const isArchive = searchParams.get('archive') === 'true' || jenisUjianParam === 'ARCHIVE';

  // Dorong filter jenis_ujian langsung ke SQL + gunakan indeks (jenis_ujian, created_at, id)
  // agar PostgreSQL tidak melakukan external merge sort ke disk (temp_blks_written).
  const { data: allRows, error: fetchError } = await fetchAllRows<Record<string, unknown>>((from, to) => {
    let query = supabaseAdmin
      .from('question_bank')
      .select('id, bank_id, subject, kelas, type, content, image_url, options, correct_answer, is_required, point, jenis_ujian, created_by, created_at')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to);

    if (isArchive) {
      query = query.or(`jenis_ujian.neq.${activeJenisUjian},jenis_ujian.is.null`);
    } else if (jenisUjianParam === 'ALL') {
      // Ambil semua periode bila diminta eksplisit
    } else if (jenisUjianParam && jenisUjianParam !== 'ACTIVE') {
      query = query.eq('jenis_ujian', jenisUjianParam);
    } else if (activeJenisUjian === DEFAULT_JENIS_UJIAN) {
      query = query.or(`jenis_ujian.eq.${activeJenisUjian},jenis_ujian.is.null`);
    } else {
      query = query.eq('jenis_ujian', activeJenisUjian);
    }

    if (subject) {
      query = query.ilike('subject', `%${subject}%`);
    } else if (user.role === 'Guru' && guruSubjects.length > 0) {
      query = query.in('subject', guruSubjects);
    }
    if (type) {
      query = query.eq('type', type);
    }
    return query;
  });

  if (fetchError) {
    const errMsg =
      typeof fetchError === 'object' && fetchError !== null && 'message' in fetchError
        ? String((fetchError as { message?: unknown }).message || 'Gagal memuat bank soal.')
        : String(fetchError);
    return NextResponse.json({ error: errMsg }, { status: 500 });
  }

  let rows = allRows;

  if (isArchive) {
    // Pastikan konsisten dengan definisi arsip: baris dengan jenis_ujian berbeda dari periode aktif
    rows = rows.filter((row: { jenis_ujian?: string }) => (row.jenis_ujian || '') !== activeJenisUjian);
  } else if (jenisUjianParam === 'ALL') {
    // Tampilkan semua soal jika secara eksplisit diminta ALL
  } else if (jenisUjianParam && jenisUjianParam !== 'ACTIVE') {
    rows = rows.filter((row: { jenis_ujian?: string }) => row.jenis_ujian === jenisUjianParam);
  } else {
    rows = rows.filter((row: { jenis_ujian?: string }) => (row.jenis_ujian || DEFAULT_JENIS_UJIAN) === activeJenisUjian);
  }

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
        kelas: formatClassCsvDisplay(row.kelas, ', ') || row.kelas,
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
    const isEssay = type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseRequiredPoint(point);
    if (!isEssay && (parsedPoint === null || parsedPoint <= 0)) {
      return NextResponse.json({ success: false, message: 'Bobot nilai wajib diisi dan harus lebih dari 0.' });
    }

    const bankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 9999);

    let parsedOptions = options;
    if (typeof options === 'string') {
      try { parsedOptions = JSON.parse(options); } catch { parsedOptions = []; }
    }
    if (!Array.isArray(parsedOptions)) parsedOptions = [];
    const cleanTags = removeWorkflowMetaTags(normalizeTagList(tags));

    const activeJenisUjian = await getActiveJenisUjian();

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
      jenis_ujian: activeJenisUjian,
    });

    if (error) {
      console.error('Insert error:', error);
      return NextResponse.json({ success: false, message: 'Gagal menyimpan: ' + error.message });
    }

    scheduleKisiSync({
      subject,
      jenisUjian: activeJenisUjian,
      fallbackUserId: user.user_id,
    });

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
      forkClass,
      targetKelasList,
      oldContent,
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
    const isEssay = type === 'Esai';
    const parsedPoint = isEssay ? 0 : parseRequiredPoint(point);
    if (!isEssay && (parsedPoint === null || parsedPoint <= 0)) {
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

      scheduleKisiSync({
        subject: subject || undefined,
        fallbackUserId: user.user_id,
      });

      return NextResponse.json({ success: true, updated: targetBankIds.length, bulk: true });
    }

    if (!bankId) {
      return NextResponse.json({ success: false, message: 'bankId tidak ditemukan.' });
    }

    const { data: existing } = await supabaseAdmin
      .from('question_bank')
      .select('bank_id, subject, kelas, type, content, image_url, options, correct_answer, is_required, point, jenis_ujian, created_by')
      .eq('bank_id', bankId)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Soal tidak ditemukan.' });
    }

    if (user.role === 'Guru') {
      if (!canGuruAccessScope(user.kelas || '', existing.subject, existing.kelas)) {
        return NextResponse.json({ success: false, message: 'Akses ditolak. Soal ini bukan wilayah tugas Anda.' });
      }
      const checkKelas = forkClass || kelas || existing.kelas;
      if (!canGuruAccessScope(user.kelas || '', subject || existing.subject, checkKelas)) {
        return NextResponse.json({ success: false, message: 'Akses ditolak. Perubahan mapel/kelas tidak sesuai assignment admin.' });
      }
    }

    // Jika memilih memisahkan / fork soal khusus untuk 1 kelas tertentu:
    if (forkClass) {
      const cleanForkClass = String(forkClass).trim();
      const existingClasses = String(existing.kelas || '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);

      // Jika soal lama berisi beberapa kelas (misal 'X-A, X-B, X-C'), keluarkan forkClass dari soal lama
      if (existingClasses.includes(cleanForkClass) && existingClasses.length > 1) {
        const remaining = existingClasses.filter((c) => c !== cleanForkClass);
        await supabaseAdmin
          .from('question_bank')
          .update({ kelas: remaining.join(',') })
          .eq('bank_id', bankId);
      }

      // Buat butir soal baru khusus untuk cleanForkClass dengan konten baru (termasuk gambar baru)
      const newBankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
      const activeJenisUjian = await getActiveJenisUjian();
      const { error: insertErr } = await supabaseAdmin.from('question_bank').insert({
        bank_id: newBankId,
        subject: subject || existing.subject,
        kelas: cleanForkClass,
        type: type || existing.type,
        content: baseUpdate.content,
        image_url: baseUpdate.image_url || '',
        options: baseUpdate.options,
        correct_answer: baseUpdate.correct_answer,
        is_required: baseUpdate.is_required,
        point: baseUpdate.point,
        tags: baseUserTags,
        created_by: existing.created_by || user.user_id,
        jenis_ujian: existing.jenis_ujian || activeJenisUjian,
      });

      if (insertErr) {
        return NextResponse.json({ success: false, message: 'Gagal membuat soal baru: ' + insertErr.message });
      }

      scheduleKisiSync({
        subject: subject || existing.subject,
        fallbackUserId: user.user_id,
      });

      return NextResponse.json({
        success: true,
        forked: true,
        newBankId,
        message: `Berhasil memisahkan soal khusus untuk kelas ${cleanForkClass}. Butir soal kelas lainnya tetap utuh tanpa perubahan.`,
      });
    }

    // Jika user mengedit soal dan memilih beberapa kelas target (misal X-A, X-B, X-C):
    // Soal versi lama pada kelas terkait akan otomatis digantikan dengan soal yang baru
    if (Array.isArray(targetKelasList) && targetKelasList.length > 0) {
      const cleanTargetClasses = Array.from(
        new Set(targetKelasList.map((k: unknown) => String(k || '').trim()).filter(Boolean))
      );

      if (cleanTargetClasses.length > 0) {
        // 1. Update soal utama dengan kelas pertama
        const primaryClass = cleanTargetClasses[0];
        const { error: updatePrimaryErr } = await supabaseAdmin
          .from('question_bank')
          .update({ ...baseUpdate, kelas: primaryClass, tags: baseUserTags })
          .eq('bank_id', bankId);

        if (updatePrimaryErr) {
          return NextResponse.json({ success: false, message: 'Gagal update soal utama: ' + updatePrimaryErr.message });
        }

        const activeJenisUjian = await getActiveJenisUjian();
        const searchContent = String(oldContent || existing.content || '').trim();
        const cleanOldContent = searchContent
          .replace(/<[^>]*>/g, ' ')
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .trim();

        // 2. Untuk kelas tambahan (misal X-B, X-C), gantikan soal lama jika ada, atau buat baru
        const otherClasses = cleanTargetClasses.slice(1);
        let replacedCount = 0;
        let insertedCount = 0;

        for (const otherClass of otherClasses) {
          let matchedQuestionId: string | null = null;
          if (cleanOldContent) {
            const { data: classRows } = await supabaseAdmin
              .from('question_bank')
              .select('bank_id, content')
              .eq('subject', subject || existing.subject)
              .in('kelas', expandClassQueryAliases(otherClass));

            if (classRows && classRows.length > 0) {
              const matched = classRows.find((r) => {
                const c = String(r.content || '')
                  .replace(/<[^>]*>/g, ' ')
                  .toLowerCase()
                  .replace(/\s+/g, ' ')
                  .trim();
                return c === cleanOldContent;
              });
              if (matched) {
                matchedQuestionId = matched.bank_id;
              }
            }
          }

          if (matchedQuestionId) {
            // Otomatis gantikan soal lama di kelas tersebut
            const { error: replaceErr } = await supabaseAdmin
              .from('question_bank')
              .update({ ...baseUpdate, kelas: otherClass, tags: baseUserTags })
              .eq('bank_id', matchedQuestionId);
            if (replaceErr) {
              return NextResponse.json({ success: false, message: `Gagal memperbarui kelas ${otherClass}: ${replaceErr.message}` });
            }
            replacedCount++;
          } else {
            // Tambahkan soal baru jika kelas tersebut belum punya
            const newBankId = 'BNK-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
            const { error: addClassErr } = await supabaseAdmin.from('question_bank').insert({
              bank_id: newBankId,
              subject: subject || existing.subject,
              kelas: otherClass,
              type: type || existing.type,
              content: baseUpdate.content,
              image_url: baseUpdate.image_url || '',
              options: baseUpdate.options,
              correct_answer: baseUpdate.correct_answer,
              is_required: baseUpdate.is_required,
              point: baseUpdate.point,
              tags: baseUserTags,
              created_by: existing.created_by || user.user_id,
              jenis_ujian: existing.jenis_ujian || activeJenisUjian,
            });
            if (addClassErr) {
              return NextResponse.json({ success: false, message: `Gagal menambah soal kelas ${otherClass}: ${addClassErr.message}` });
            }
            insertedCount++;
          }
        }

        const msg = otherClasses.length > 0
          ? `Soal berhasil diperbarui untuk ${cleanTargetClasses.join(', ')}. Soal versi lama otomatis digantikan (${replacedCount} digantikan, ${insertedCount} baru).`
          : 'Soal berhasil diperbarui.';

        scheduleKisiSync({
          subject: subject || existing.subject,
          fallbackUserId: user.user_id,
        });

        return NextResponse.json({ success: true, message: msg });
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

    scheduleKisiSync({
      subject: subject || existing.subject,
      fallbackUserId: user.user_id,
    });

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

    const user = await verifySession(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' });
    }

    if (body?.deleteByFilter === true) {
      return NextResponse.json({
        success: false,
        message: 'Fitur "Hapus Via Filter Server" sudah dinonaktifkan demi keamanan data.',
      });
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
