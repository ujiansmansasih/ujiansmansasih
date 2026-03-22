// src/app/api/responses/delete/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';

export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, responseId } = await request.json();

    // Verifikasi session Admin/Guru
    const user = await verifySessionUser(userID, token, {
      denyRoles: ['Siswa'],
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' });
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
