// src/app/api/analisis-ujian/route.ts
// GET: Data Analisis Ujian (Pelanggaran Ujian, Durasi Ujian, Rerata Nilai Ujian) - Admin & Kepala Sekolah

import { NextRequest, NextResponse } from 'next/server';
import { verifySessionUser } from '@/lib/auth-session';
import { computeExamAnalysis } from '@/lib/exam-analysis';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';
    const jenisUjian = searchParams.get('jenisUjian') || '';
    const subject = searchParams.get('subject') || '';

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!user) {
      return NextResponse.json(
        { error: 'Akses ditolak. Khusus Admin dan Kepala Sekolah.' },
        { status: 403 }
      );
    }

    const data = await computeExamAnalysis({ jenisUjian, subject });
    return NextResponse.json(data);
  } catch (err) {
    console.error('Analisis Ujian GET error:', err);
    return NextResponse.json(
      { error: 'Gagal memuat data analisis ujian.' },
      { status: 500 }
    );
  }
}
