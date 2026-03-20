// src/app/api/responses/export-excel/route.ts
// GET: Export rekap nilai ujian ke Excel

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

async function verifySession(userID: string, token: string) {
  const { data } = await supabaseAdmin
    .from('users').select('role, session_token, is_active').eq('user_id', userID).single();
  return data && data.session_token === token && data.is_active && data.role !== 'Siswa'
    ? data.role : null;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token  = searchParams.get('token')  || '';
    const examId = searchParams.get('examId') || '';

    const role = await verifySession(userID, token);
    if (!role) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    if (!examId) return NextResponse.json({ error: 'examId diperlukan.' }, { status: 400 });

    // Ambil data ujian
    const { data: exam } = await supabaseAdmin
      .from('exams').select('subject, kelas, start_date').eq('exam_id', examId).single();
    if (!exam) return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });

    // Ambil semua response
    const { data: responses } = await supabaseAdmin
      .from('responses')
      .select('response_id, user_id, score, start_time, submit_time, status')
      .eq('exam_id', examId)
      .order('score', { ascending: false });

    // Ambil data siswa
    const userIds = (responses || []).map(r => r.user_id);
    const { data: users } = await supabaseAdmin
      .from('users').select('user_id, nama, kelas, nis').in('user_id', userIds);

    const userMap: Record<string, { nama: string; kelas: string; nis: string }> = {};
    for (const u of (users || [])) userMap[u.user_id] = { nama: u.nama, kelas: u.kelas, nis: u.nis || '' };

    // Hitung statistik
    const scores = (responses || []).filter(r => r.status === 'Completed').map(r => r.score);
    const avg    = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
    const max    = scores.length ? Math.max(...scores) : 0;
    const min    = scores.length ? Math.min(...scores) : 0;
    const lulus  = scores.filter(s => s >= 75).length;

    // Build Excel menggunakan format CSV yang bisa dibuka Excel (lebih ringan, tanpa dependency)
    // Tapi kita pakai ExcelJS via dynamic import
    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'PSAJ SMANSASIH';
    wb.created = new Date();

    // ── Sheet 1: Rekap Nilai ──
    const ws = wb.addWorksheet('Rekap Nilai');

    // Header info ujian
    ws.mergeCells('A1:H1');
    ws.getCell('A1').value = `REKAP NILAI UJIAN — ${exam.subject} — KELAS ${exam.kelas}`;
    ws.getCell('A1').font  = { bold: true, size: 14, color: { argb: 'FF1F3864' } };
    ws.getCell('A1').alignment = { horizontal: 'center' };
    ws.getCell('A1').fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD6E4F0' } };

    ws.mergeCells('A2:H2');
    ws.getCell('A2').value = `SMA Negeri 1 Sumberasih · Tanggal: ${new Date(exam.start_date).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })}`;
    ws.getCell('A2').font  = { size: 11, italic: true, color: { argb: 'FF555555' } };
    ws.getCell('A2').alignment = { horizontal: 'center' };

    ws.addRow([]); // kosong

    // Statistik ringkas
    const statRow = ws.addRow(['', 'Rata-rata', avg, '', 'Tertinggi', max, 'Lulus (≥75)', `${lulus}/${scores.length}`]);
    statRow.getCell(2).font = { bold: true };
    statRow.getCell(5).font = { bold: true };
    statRow.getCell(7).font = { bold: true };

    const statRow2 = ws.addRow(['', 'Terendah', min, '', 'Peserta', responses?.length || 0, 'Belum Lulus', scores.length - lulus]);
    statRow2.getCell(2).font = { bold: true };
    statRow2.getCell(5).font = { bold: true };
    statRow2.getCell(7).font = { bold: true };

    ws.addRow([]); // kosong

    // Header tabel
    const hRow = ws.addRow(['No', 'NIS', 'Nama Siswa', 'Kelas', 'Nilai', 'Predikat', 'Status', 'Waktu Selesai']);
    hRow.eachCell(cell => {
      cell.font  = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin' }, bottom: { style: 'thin' },
        left: { style: 'thin' }, right: { style: 'thin' }
      };
    });

    // Data siswa
    (responses || []).forEach((r, idx) => {
      const u = userMap[r.user_id] || { nama: r.user_id, kelas: '-', nis: '-' };
      const predikat = r.score >= 90 ? 'A (Sangat Baik)'
        : r.score >= 80 ? 'B (Baik)'
        : r.score >= 70 ? 'C (Cukup)'
        : r.score >= 60 ? 'D (Kurang)'
        : 'E (Sangat Kurang)';
      const selesai = r.submit_time
        ? new Date(r.submit_time).toLocaleString('id-ID')
        : '-';

      const dRow = ws.addRow([idx + 1, u.nis || '-', u.nama, u.kelas, r.score, predikat, r.status, selesai]);

      // Warna nilai
      const scoreCell = dRow.getCell(5);
      scoreCell.font = {
        bold: true,
        color: { argb: r.score >= 75 ? 'FF166534' : 'FF991B1B' }
      };
      scoreCell.alignment = { horizontal: 'center' };

      // Zebra stripe
      if (idx % 2 === 0) {
        dRow.eachCell(cell => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        });
      }

      dRow.eachCell(cell => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    });

    // Lebar kolom
    ws.getColumn(1).width = 5;
    ws.getColumn(2).width = 16;
    ws.getColumn(3).width = 28;
    ws.getColumn(4).width = 10;
    ws.getColumn(5).width = 8;
    ws.getColumn(6).width = 20;
    ws.getColumn(7).width = 14;
    ws.getColumn(8).width = 22;
    ws.getRow(7).height = 22;

    // ── Sheet 2: Statistik ──
    const ws2 = wb.addWorksheet('Statistik');
    ws2.mergeCells('A1:D1');
    ws2.getCell('A1').value = `STATISTIK — ${exam.subject} — KELAS ${exam.kelas}`;
    ws2.getCell('A1').font  = { bold: true, size: 13, color: { argb: 'FF1F3864' } };
    ws2.getCell('A1').fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD6E4F0' } };
    ws2.getCell('A1').alignment = { horizontal: 'center' };

    ws2.addRow([]);
    [
      ['Total Peserta', responses?.length || 0],
      ['Peserta Selesai', scores.length],
      ['Nilai Rata-rata', avg],
      ['Nilai Tertinggi', max],
      ['Nilai Terendah', min],
      ['Jumlah Lulus (≥75)', lulus],
      ['Jumlah Tidak Lulus', scores.length - lulus],
      ['Persentase Kelulusan', scores.length ? `${Math.round((lulus / scores.length) * 100)}%` : '0%'],
    ].forEach(([label, val]) => {
      const row = ws2.addRow([label, val]);
      row.getCell(1).font = { bold: true };
      row.getCell(2).alignment = { horizontal: 'center' };
    });

    ws2.getColumn(1).width = 28;
    ws2.getColumn(2).width = 16;

    // Generate buffer
    const buffer = await wb.xlsx.writeBuffer();
    const ab = new ArrayBuffer(buffer.byteLength);
    new Uint8Array(ab).set(new Uint8Array(buffer as ArrayBuffer));

    const safeSubject = exam.subject.toLowerCase().replace(/\s+/g, '_');
    const safeKelas   = exam.kelas.toLowerCase().replace(/\s+/g, '_');
    const filename    = `rekap_nilai_${safeSubject}_${safeKelas}.xlsx`;

    return new NextResponse(ab, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });

  } catch (err) {
    console.error('[export-excel]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}