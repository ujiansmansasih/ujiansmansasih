// src/app/api/responses/delete/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, responseId } = await request.json();

    // Hanya Admin boleh hapus response (membuka akses ujian ulang siswa)
    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      requiredRole: 'Admin',
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Hanya Admin yang dapat menghapus hasil ujian.' });
    }

    // Hapus response
    const { error } = await supabaseAdmin
      .from('responses')
      .delete()
      .eq('response_id', responseId);

    if (error) throw error;

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal menghapus: ' + String(err) });
  }
}
