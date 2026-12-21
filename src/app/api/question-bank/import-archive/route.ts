import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { DEFAULT_JENIS_UJIAN, getActiveJenisUjian } from '@/lib/jenis-ujian';
import {
  normalizeQuestionMatchText,
  normalizeQuestionTypeLabel,
  syncBankQuestionsToKisiKisi,
} from '@/lib/kisi-sync';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      userID = '',
      token = '',
      bankIds = [],
      subject = '',
      kelas = '',
    } = body as {
      userID?: string;
      token?: string;
      bankIds?: string[];
      subject?: string;
      kelas?: string;
    };

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
      attempts: 6,
      baseDelayMs: 220,
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    const activeJenisUjian = await getActiveJenisUjian();
    const targetIds = Array.isArray(bankIds)
      ? bankIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [];

    let archiveQuery = supabaseAdmin
      .from('question_bank')
      .select('bank_id, subject, kelas, type, content, image_url, options, correct_answer, is_required, point, jenis_ujian, created_at')
      .order('created_at', { ascending: true })
      .order('bank_id', { ascending: true });

    if (targetIds.length > 0) {
      archiveQuery = archiveQuery.in('bank_id', targetIds);
    } else {
      if (subject && subject !== 'ALL') {
        archiveQuery = archiveQuery.ilike('subject', String(subject).trim());
      }
      if (kelas && kelas !== 'ALL') {
        archiveQuery = archiveQuery.ilike('kelas', String(kelas).trim());
      }
    }

    const { data: sourceData, error: sourceErr } = await archiveQuery;
    if (sourceErr) {
      return NextResponse.json(
        { success: false, message: 'Gagal membaca soal arsip: ' + sourceErr.message },
        { status: 500 }
      );
    }

    const archiveRows = (sourceData || []).filter((row: Record<string, unknown>) => {
      const rowJenis = String(row.jenis_ujian || '').trim() || DEFAULT_JENIS_UJIAN;
      if (rowJenis === activeJenisUjian) return false;
      if (user.role === 'Guru') {
        return canGuruAccessScope(
          user.kelas || '',
          String(row.subject || ''),
          String(row.kelas || '')
        );
      }
      return true;
    });

    if (archiveRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          message: 'Tidak ada soal arsip periode lain yang sesuai untuk ditarik ke periode saat ini.',
        },
        { status: 404 }
      );
    }

    const { data: activeRows } = await supabaseAdmin
      .from('question_bank')
      .select('subject, kelas, type, content, jenis_ujian');

    const existingActiveKeys = new Set<string>();
    for (const row of activeRows || []) {
      const rowJenis = String(row.jenis_ujian || '').trim() || DEFAULT_JENIS_UJIAN;
      if (rowJenis !== activeJenisUjian) continue;
      const key = [
        String(row.subject || '').trim().toLowerCase(),
        String(row.kelas || '').trim().toLowerCase(),
        normalizeQuestionTypeLabel(row.type),
        normalizeQuestionMatchText(row.content),
      ].join('__');
      existingActiveKeys.add(key);
    }

    const nowTs = Date.now();
    const rowsToInsert: Record<string, unknown>[] = [];
    const touchedSubjects = new Set<string>();
    let skippedDuplicateCount = 0;

    archiveRows.forEach((row: Record<string, unknown>, idx: number) => {
      const subjectClean = String(row.subject || '').trim();
      const kelasClean = String(row.kelas || '').trim();
      const typeClean = normalizeQuestionTypeLabel(row.type);
      const contentClean = String(row.content || '').trim();
      if (!subjectClean || !kelasClean || !contentClean) return;

      const dedupKey = [
        subjectClean.toLowerCase(),
        kelasClean.toLowerCase(),
        typeClean,
        normalizeQuestionMatchText(contentClean),
      ].join('__');

      if (existingActiveKeys.has(dedupKey)) {
        skippedDuplicateCount += 1;
        touchedSubjects.add(subjectClean);
        return;
      }

      existingActiveKeys.add(dedupKey);
      touchedSubjects.add(subjectClean);

      const resolvedType = String(row.type || 'PG').trim() || 'PG';
      const isEssay = resolvedType.toLowerCase() === 'esai' || resolvedType.toLowerCase() === 'essay';

      rowsToInsert.push({
        bank_id: `BNK_${nowTs}_ARC_${idx}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        subject: subjectClean,
        kelas: kelasClean,
        type: resolvedType,
        content: contentClean,
        image_url: String(row.image_url || ''),
        options: row.options ?? [],
        correct_answer: String(row.correct_answer ?? ''),
        is_required: row.is_required !== false,
        point: isEssay ? 0 : Number(row.point ?? 1) || 1,
        tags: Array.isArray(row.tags) ? row.tags : [],
        created_by: user.user_id,
        jenis_ujian: activeJenisUjian,
      });
    });

    let importedCount = 0;
    if (rowsToInsert.length > 0) {
      const chunkSize = 100;
      for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
        const chunk = rowsToInsert.slice(i, i + chunkSize);
        const { error: insertErr } = await supabaseAdmin.from('question_bank').insert(chunk);
        if (insertErr) {
          return NextResponse.json(
            { success: false, message: 'Gagal mengimpor soal arsip: ' + insertErr.message },
            { status: 500 }
          );
        }
        importedCount += chunk.length;
      }
    }

    let kisiInserted = 0;
    if (touchedSubjects.size === 1) {
      const onlySubject = Array.from(touchedSubjects)[0];
      const syncRes = await syncBankQuestionsToKisiKisi({
        subject: onlySubject,
        jenisUjian: activeJenisUjian,
        fallbackUserId: user.user_id,
      });
      kisiInserted = syncRes.inserted;
    } else {
      const syncRes = await syncBankQuestionsToKisiKisi({
        jenisUjian: activeJenisUjian,
        fallbackUserId: user.user_id,
      });
      kisiInserted = syncRes.inserted;
    }

    if (importedCount === 0 && skippedDuplicateCount > 0) {
      return NextResponse.json({
        success: true,
        importedCount: 0,
        skippedDuplicateCount,
        kisiInserted,
        activeJenisUjian,
        message: `Seluruh soal arsip yang dipilih (${skippedDuplicateCount} soal) sudah ada di periode aktif (${activeJenisUjian}) dan telah disinkronkan ke Administrasi Soal (Kisi-Kisi Soal).`,
      });
    }

    const dupInfo =
      skippedDuplicateCount > 0 ? ` (${skippedDuplicateCount} soal duplikat dilewati)` : '';

    return NextResponse.json({
      success: true,
      importedCount,
      skippedDuplicateCount,
      kisiInserted,
      activeJenisUjian,
      message: `Berhasil menarik ${importedCount} soal arsip ke periode aktif (${activeJenisUjian})${dupInfo} serta otomatis tersinkron ke Administrasi Soal (Kisi-Kisi Soal).`,
    });
  } catch (err) {
    console.error('[question-bank/import-archive] error:', err);
    return NextResponse.json(
      { success: false, message: 'Terjadi kesalahan server saat menarik soal arsip.' },
      { status: 500 }
    );
  }
}
