// src/app/api/responses/delete/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function DELETE(request: NextRequest) {
  try {
    const { userID, token, responseId } = await request.json();

    // Verifikasi session Admin/Guru
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('role, session_token')
      .eq('user_id', userID)
      .single();

    if (!user || user.session_token !== token || user.role === 'Siswa') {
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