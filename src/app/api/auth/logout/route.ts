// src/app/api/auth/logout/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function POST(request: NextRequest) {
  try {
    const { userID } = await request.json();
    await supabaseAdmin
      .from('users')
      .update({ session_token: '' })
      .eq('user_id', userID);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false });
  }
}
