// src/app/api/responses/violation/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function POST(request: NextRequest) {
  try {
    const { userID, examID, count, details } = await request.json();

    await supabaseAdmin.from('logs').insert({
      log_id: 'LOG-' + Date.now(),
      user_id: userID,
      exam_id: examID,
      violation_count: count || 1,
      details: details || '',
    });

    return NextResponse.json({ forceSubmit: true });
  } catch {
    return NextResponse.json({ forceSubmit: true });
  }
}
