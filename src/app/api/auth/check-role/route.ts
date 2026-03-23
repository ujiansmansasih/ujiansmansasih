// src/app/api/auth/check-role/route.ts
// Cek role user tanpa login penuh - untuk menentukan apakah perlu PIN atau tidak

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function POST(request: NextRequest) {
  try {
    const { userId, password } = await request.json();

    // Retry hingga 3x jika koneksi gagal
    let users = null;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const { data, error } = await supabaseAdmin
        .from('users')
        .select('user_id, role, is_active, password')
        .eq('user_id', userId.trim())
        .limit(1);
      if (!error && data) { users = data; break; }
      lastError = error;
      if (attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt));
    }

    if (!users || users.length === 0) {
      console.error('[check-role] Gagal query setelah 3x:', lastError);
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    const user = users[0];

    if (user.password !== password.trim()) {
      return NextResponse.json({ success: false, message: 'User ID atau Password salah.' });
    }

    if (!user.is_active) {
      return NextResponse.json({ success: false, message: 'Akun Anda dinonaktifkan. Hubungi Admin.' });
    }

    return NextResponse.json({ success: true, role: user.role });

  } catch (err) {
    return NextResponse.json({ success: false, message: 'Terjadi kesalahan server.' });
  }
}
