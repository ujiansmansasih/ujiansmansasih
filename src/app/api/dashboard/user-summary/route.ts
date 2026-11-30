// src/app/api/dashboard/user-summary/route.ts
// Endpoint agregat ringan jumlah akun untuk ringkasan Dashboard Admin & Kepala Sekolah.
// Menggunakan HEAD count query (0 baris/password dikirim) + cache memori 30 detik.

import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { getCachedUserSummary } from '@/lib/monitor-cache';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const userID = searchParams.get('userID');
  const token = searchParams.get('token');

  if (!userID || !token) {
    return NextResponse.json({ error: 'Parameter tidak lengkap.' }, { status: 400 });
  }

  const user = await verifySessionUser(userID, token, {
    requireActive: true,
    allowRoles: ['Admin', 'Kepala Sekolah'],
  });
  if (!user) {
    return NextResponse.json({ error: 'Akses ditolak. Sesi tidak valid.' }, { status: 403 });
  }

  try {
    const summary = await getCachedUserSummary();
    return NextResponse.json(summary, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return NextResponse.json({ error: 'Gagal memuat ringkasan pengguna.' }, { status: 500 });
  }
}
