// src/app/api/auth/logout/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { removeUserPresence } from '@/lib/presence';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = String(body?.userID || '').trim();
    const token = String(body?.token || '').trim();

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter sesi tidak lengkap.' }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from('users')
      .update({ session_token: '' })
      .eq('user_id', userID)
      .eq('session_token', token);

    if (error) {
      return NextResponse.json({ success: false }, { status: 500 });
    }

    await removeUserPresence(userID);

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false });
  }
}
