import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { getActiveJenisUjian } from '@/lib/jenis-ujian';
import { invalidateKisiSyncThrottle, syncBankQuestionsToKisiKisi } from '@/lib/kisi-sync';
import { formatClassTokenDisplay } from '@/lib/class-utils';

export const dynamic = 'force-dynamic';

interface PointUpdateItem {
  bank_id: string;
  point: number;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userID, token, subject, kelas, updates } = body;

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Akses ditolak. Sesi tidak valid.' },
        { status: 403 }
      );
    }

    if (!Array.isArray(updates) || updates.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Tidak ada perubahan poin untuk disimpan.' },
        { status: 400 }
      );
    }

    const cleanUpdates: PointUpdateItem[] = [];
    for (const item of updates) {
      const bankId = String(item?.bank_id || '').trim();
      const parsedPoint = Number(item?.point);
      if (!bankId || !Number.isFinite(parsedPoint) || parsedPoint < 0) {
        return NextResponse.json(
          { success: false, message: 'Format data penyesuaian poin tidak valid.' },
          { status: 400 }
        );
      }
      cleanUpdates.push({ bank_id: bankId, point: parsedPoint });
    }

    const bankIds = Array.from(new Set(cleanUpdates.map((u) => u.bank_id)));
    const { data: existingRows, error: fetchErr } = await supabaseAdmin
      .from('question_bank')
      .select('bank_id, subject, kelas, type')
      .in('bank_id', bankIds);

    if (fetchErr || !existingRows || existingRows.length === 0) {
      return NextResponse.json(
        { success: false, message: 'Butir soal tidak ditemukan di Bank Soal.' },
        { status: 404 }
      );
    }

    const rowById = new Map(existingRows.map((row) => [String(row.bank_id), row]));

    if (user.role === 'Guru') {
      for (const row of existingRows) {
        if (!canGuruAccessScope(user.kelas || '', row.subject, row.kelas)) {
          return NextResponse.json(
            {
              success: false,
              message: `Akses ditolak. Soal "${row.subject} (${row.kelas})" di luar wilayah tugas Anda.`,
            },
            { status: 403 }
          );
        }
      }
    }

    const updateMap = new Map<string, number>();
    for (const u of cleanUpdates) {
      const row = rowById.get(u.bank_id);
      if (!row) continue;
      const isEssay =
        String(row.type || '').trim().toLowerCase() === 'esai' ||
        String(row.type || '').trim().toLowerCase() === 'essay';
      const safePoint = isEssay ? 0 : Math.max(1, u.point);
      updateMap.set(u.bank_id, safePoint);
    }

    const entries = Array.from(updateMap.entries());
    const chunkSize = 20;
    let updatedCount = 0;

    for (let i = 0; i < entries.length; i += chunkSize) {
      const chunk = entries.slice(i, i + chunkSize);
      const results = await Promise.all(
        chunk.map(([bankId, nextPoint]) =>
          supabaseAdmin
            .from('question_bank')
            .update({ point: nextPoint })
            .eq('bank_id', bankId)
        )
      );
      for (const res of results) {
        if (res.error) throw res.error;
        updatedCount += 1;
      }
    }

    const activeJenisUjian = await getActiveJenisUjian();
    const resolvedSubject = String(subject || existingRows[0]?.subject || '').trim();
    invalidateKisiSyncThrottle();
    after(async () => {
      try {
        await syncBankQuestionsToKisiKisi({
          subject: resolvedSubject || undefined,
          jenisUjian: activeJenisUjian,
          fallbackUserId: user.user_id,
        });
      } catch (syncErr) {
        console.error('[balance-points] background kisi sync error:', syncErr);
      }
    });

    const kelasLabel = formatClassTokenDisplay(String(kelas || existingRows[0]?.kelas || '').trim());
    return NextResponse.json({
      success: true,
      updatedCount,
      message: `Berhasil menyesuaikan ${updatedCount} butir soal${kelasLabel ? ` pada kelas ${kelasLabel}` : ''} sehingga total poin non-Esai tepat 100.`,
    });
  } catch (err) {
    console.error('Balance points error:', err);
    return NextResponse.json(
      { success: false, message: 'Gagal menyesuaikan poin soal: ' + String(err) },
      { status: 500 }
    );
  }
}
