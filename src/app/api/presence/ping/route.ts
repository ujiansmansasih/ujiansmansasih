// src/app/api/presence/ping/route.ts
// Heartbeat ringan untuk mencatat status online staf (Super Admin, Admin, Kepsek, Guru) & hasil siswa.

import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { formatDeviceLabel, resolveActivityLabel, touchUserPresence } from '@/lib/presence';
import { isDegradedMode } from '@/lib/server-resilience';

export async function POST(request: NextRequest) {
  try {
    if (isDegradedMode()) {
      return NextResponse.json(
        { ok: true, skipped: true, degraded: true },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const body = (await request.json()) as {
      userID?: string;
      token?: string;
      path?: string;
      activity?: string;
      examId?: string;
      examSubject?: string;
      force?: boolean;
    };

    const userID = String(body.userID || '').trim();
    const token = String(body.token || '').trim();
    if (!userID || !token) {
      return NextResponse.json({ ok: false, message: 'Parameter tidak lengkap.' }, { status: 400 });
    }

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
    });
    if (!user) {
      return NextResponse.json({ ok: false, message: 'Sesi tidak valid.' }, { status: 401 });
    }

    const cleanPath = String(body.path || '').trim().split('?')[0];
    const activity = resolveActivityLabel(cleanPath, body.activity);
    const deviceLabel = formatDeviceLabel(request.headers.get('user-agent'));

    await touchUserPresence({
      userId: user.user_id,
      role: user.role,
      kelas: user.kelas || '-',
      activity,
      currentPath: cleanPath,
      examId: body.examId,
      examSubject: body.examSubject,
      deviceLabel,
      force: Boolean(body.force),
    });

    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
