// src/app/api/analisis-ujian/route.ts
// GET & DELETE: Data Analisis Ujian (Pelanggaran Ujian, Durasi Ujian, Rerata Nilai Ujian) - Admin & Kepala Sekolah

import { NextRequest, NextResponse } from 'next/server';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { computeExamAnalysis, deleteExamViolationLogs } from '@/lib/exam-analysis';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const { userID, token } = extractRequestCredentials(request);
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

export async function DELETE(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const { userID, token } = extractRequestCredentials(request, body);

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Akses ditolak. Khusus Admin dan Kepala Sekolah.' },
        { status: 403 }
      );
    }

    const rawUserIds = Array.isArray(body.userIds) ? body.userIds : [];
    const userIds = Array.from(
      new Set(rawUserIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (userIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Pilih minimal 1 siswa yang data pelanggarannya ingin dihapus.' },
        { status: 400 }
      );
    }

    const jenisUjian = typeof body.jenisUjian === 'string' ? body.jenisUjian : '';
    const subject = typeof body.subject === 'string' ? body.subject : '';

    const result = await deleteExamViolationLogs({ userIds, jenisUjian, subject });

    return NextResponse.json({
      success: true,
      deletedCount: result.deletedCount,
      affectedExamCount: result.affectedExamIds.length,
      message:
        result.deletedCount > 0
          ? `${result.deletedCount} catatan pelanggaran untuk ${userIds.length} siswa berhasil dihapus.`
          : 'Tidak ada catatan pelanggaran yang perlu dihapus untuk siswa terpilih.',
    });
  } catch (err) {
    console.error('Analisis Ujian DELETE error:', err);
    return NextResponse.json(
      { success: false, error: 'Gagal menghapus data pelanggaran.' },
      { status: 500 }
    );
  }
}
