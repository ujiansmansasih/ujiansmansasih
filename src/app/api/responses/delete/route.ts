// src/app/api/responses/delete/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { invalidateMonitorCache } from '@/lib/monitor-cache';

const DELETE_CHUNK_SIZE = 200;

export async function DELETE(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      responseId?: string;
      responseIds?: unknown;
    };

    // Hanya Admin / Kepala Sekolah boleh hapus response (membuka akses ujian ulang siswa)
    const user = await verifySessionUser(String(body.userID || ''), String(body.token || ''), {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Hanya Admin/Kepala Sekolah yang dapat menghapus hasil ujian.' });
    }

    const rawList = Array.isArray(body.responseIds)
      ? body.responseIds
      : body.responseId
        ? [body.responseId]
        : [];
    const targetIds = Array.from(
      new Set(rawList.map((id) => String(id || '').trim()).filter(Boolean))
    );

    if (targetIds.length === 0) {
      return NextResponse.json({ success: false, message: 'Pilih minimal 1 data ujian yang ingin dihapus.' }, { status: 400 });
    }

    for (let i = 0; i < targetIds.length; i += DELETE_CHUNK_SIZE) {
      const chunk = targetIds.slice(i, i + DELETE_CHUNK_SIZE);
      const { error } = await supabaseAdmin
        .from('responses')
        .delete()
        .in('response_id', chunk);
      if (error) throw error;
    }

    invalidateMonitorCache();

    return NextResponse.json({
      success: true,
      deletedCount: targetIds.length,
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal menghapus: ' + String(err) });
  }
}
