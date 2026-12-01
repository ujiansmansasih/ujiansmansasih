// src/app/api/auth/logout/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { removeUserPresence } from '@/lib/presence';
import {
  isStaffRole,
  matchesSessionToken,
  removeSessionTokenFromList,
} from '@/lib/auth-session';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = String(body?.userID || '').trim();
    const token = String(body?.token || '').trim();

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Parameter sesi tidak lengkap.' }, { status: 400 });
    }

    const { data: userRow, error: readErr } = await supabaseAdmin
      .from('users')
      .select('role, session_token')
      .eq('user_id', userID)
      .maybeSingle();

    if (readErr) {
      return NextResponse.json({ success: false }, { status: 500 });
    }

    if (!userRow) {
      return NextResponse.json({ success: true });
    }

    if (!matchesSessionToken(userRow.session_token, token, userRow.role)) {
      return NextResponse.json({ success: true });
    }

    const nextToken = isStaffRole(userRow.role)
      ? removeSessionTokenFromList(userRow.session_token, token)
      : '';

    const { error } = await supabaseAdmin
      .from('users')
      .update({ session_token: nextToken })
      .eq('user_id', userID);

    if (error) {
      return NextResponse.json({ success: false }, { status: 500 });
    }

    if (!nextToken) {
      await removeUserPresence(userID);
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false });
  }
}
