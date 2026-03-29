import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { toJenjangClassLabel } from '@/lib/class-utils';

type KisiKisiClassRow = {
  id: string;
  kisi_id: string;
  subject: string;
  kelas: string;
};

type NormalizeCandidate = {
  id: string;
  kisi_id: string;
  subject: string;
  from: string;
  to: string;
};

async function verifyAdmin(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    requiredRole: 'Admin',
    attempts: 6,
    baseDelayMs: 220,
  });
}

function normalizeTrim(raw: unknown): string {
  return String(raw || '').trim();
}

function buildCandidates(rows: KisiKisiClassRow[]): NormalizeCandidate[] {
  return rows
    .map((row) => {
      const from = normalizeTrim(row.kelas);
      const to = toJenjangClassLabel(from);
      return {
        id: row.id,
        kisi_id: normalizeTrim(row.kisi_id),
        subject: normalizeTrim(row.subject),
        from,
        to,
      };
    })
    .filter((item) => item.to && item.from && item.to !== item.from);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = normalizeTrim(body.userID);
    const token = normalizeTrim(body.token);
    const dryRun = body.dryRun === true;

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' }, { status: 400 });
    }

    const user = await verifyAdmin(userID, token);
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Hanya Admin.' }, { status: 403 });
    }

    const { data, error } = await supabaseAdmin
      .from('kisi_kisi')
      .select('id, kisi_id, subject, kelas');

    if (error) {
      return NextResponse.json({ success: false, message: `Gagal membaca data: ${error.message}` }, { status: 500 });
    }

    const rows = (data || []) as KisiKisiClassRow[];
    const candidates = buildCandidates(rows);

    if (dryRun) {
      return NextResponse.json({
        success: true,
        dryRun: true,
        totalRows: rows.length,
        toNormalize: candidates.length,
        sample: candidates.slice(0, 20),
      });
    }

    if (candidates.length === 0) {
      return NextResponse.json({
        success: true,
        normalized: 0,
        failed: 0,
        totalRows: rows.length,
        message: 'Tidak ada data kelas kisi-kisi yang perlu dinormalisasi.',
      });
    }

    let normalized = 0;
    const failed: Array<{ kisi_id: string; from: string; to: string; message: string }> = [];
    const now = new Date().toISOString();

    for (const item of candidates) {
      const { error: updateError } = await supabaseAdmin
        .from('kisi_kisi')
        .update({
          kelas: item.to,
          updated_by: user.user_id,
          updated_at: now,
        })
        .eq('id', item.id);

      if (updateError) {
        failed.push({
          kisi_id: item.kisi_id,
          from: item.from,
          to: item.to,
          message: updateError.message,
        });
      } else {
        normalized++;
      }
    }

    return NextResponse.json({
      success: true,
      normalized,
      failed: failed.length,
      totalRows: rows.length,
      errors: failed.slice(0, 20),
      message:
        failed.length > 0
          ? `Normalisasi selesai sebagian. Berhasil ${normalized}, gagal ${failed.length}.`
          : `Normalisasi berhasil. ${normalized} data diperbarui.`,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: `Server error: ${String(err)}` }, { status: 500 });
  }
}

