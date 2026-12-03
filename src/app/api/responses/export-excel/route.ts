// src/app/api/responses/export-excel/route.ts
// GET: Export rekap nilai ujian ke Excel (.xlsx) dengan layout cetak

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { formatDateTimeWib } from '@/lib/timezone';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import { getActiveJenisUjian, getJenisUjianShortLabel } from '@/lib/jenis-ujian';
import { formatClassCsvDisplay } from '@/lib/class-utils';

type ResponseRow = {
  response_id: string;
  user_id: string;
  score: number | null;
  start_time: string | null;
  submit_time: string | null;
  status: string | null;
};

type UserRow = {
  user_id: string;
  nama: string;
  kelas: string;
};

function toScore(raw: unknown): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function predikatLabel(score: number): string {
  if (score >= 90) return 'A - Sangat Baik';
  if (score >= 80) return 'B - Baik';
  if (score >= 75) return 'C - Cukup';
  return 'D - Kurang';
}

async function verifySession(userID: string, token: string) {
  return verifySessionUser(userID, token, {
    requireActive: true,
    denyRoles: ['Siswa'],
  });
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userID = searchParams.get('userID') || '';
    const token = searchParams.get('token') || '';
    const examId = searchParams.get('examId') || '';

    const user = await verifySession(userID, token);
    if (!user) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    if (!examId) return NextResponse.json({ error: 'examId diperlukan.' }, { status: 400 });

    const { data: exam } = await supabaseAdmin
      .from('exams')
      .select('subject, kelas')
      .eq('exam_id', examId)
      .single();

    if (!exam) return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });

    const { data: responses, error: responsesError } = await supabaseAdmin
      .from('responses')
      .select('response_id, user_id, score, start_time, submit_time, status')
      .eq('exam_id', examId)
      .order('start_time', { ascending: true });

    if (responsesError) {
      return NextResponse.json({ error: 'Gagal memuat data respons.' }, { status: 500 });
    }

    const responseList = (responses || []) as ResponseRow[];
    const userIds = Array.from(new Set(responseList.map(r => r.user_id).filter(Boolean)));

    let users: UserRow[] = [];
    if (userIds.length > 0) {
      const { data: userRows } = await supabaseAdmin
        .from('users')
        .select('user_id, nama, kelas')
        .in('user_id', userIds);
      users = (userRows || []) as UserRow[];
    }

    const userMap: Record<string, { nama: string; kelas: string }> = {};
    for (const u of users) {
      userMap[u.user_id] = {
        nama: u.nama || u.user_id,
        kelas: formatClassCsvDisplay(u.kelas, ', ') || '-',
      };
    }

    const rows = responseList.map((r) => {
      const score = toScore(r.score);
      const info = userMap[r.user_id] || { nama: r.user_id, kelas: '-' };
      return {
        no: 0,
        nama: info.nama,
        kelas: info.kelas,
        idSiswa: r.user_id,
        nilai: score,
        predikat: predikatLabel(score),
        mulai: formatDateTimeWib(r.start_time, { useDotTimeSeparator: true }),
        selesai: formatDateTimeWib(r.submit_time, { useDotTimeSeparator: true }),
        status: r.status || '-',
      };
    }).sort((a, b) => {
      const classCmp = String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { numeric: true, sensitivity: 'base' });
      if (classCmp !== 0) return classCmp;
      return String(a.nama || '').localeCompare(String(b.nama || ''), 'id', { sensitivity: 'base' });
    });

    rows.forEach((r, idx) => {
      r.no = idx + 1;
    });

    const completedRows = rows.filter((r) => {
      const st = String(r.status || '').trim().toLowerCase();
      return st === 'completed' || st === 'selesai';
    });
    const completedScores = completedRows.map(r => r.nilai);
    const scores = rows.map(r => r.nilai);
    const totalPeserta = rows.length;
    const avg = completedScores.length ? Math.round(completedScores.reduce((a, b) => a + b, 0) / completedScores.length) : 0;
    const highest = completedScores.length ? Math.max(...completedScores) : 0;
    const lowest = completedScores.length ? Math.min(...completedScores) : 0;
    const lulus = scores.filter(s => s >= 75).length;
    const tidakLulus = totalPeserta - lulus;
    const persenLulus = totalPeserta ? `${Math.round((lulus / totalPeserta) * 100)}%` : '0%';

    const [cfgMap, activeJenisUjian] = await Promise.all([
      getCachedConfigMap(),
      getActiveJenisUjian(),
    ]);
    const shortKegiatan = getJenisUjianShortLabel(activeJenisUjian);
    const schoolName = String(cfgMap.app_name || 'SMA NEGERI 1 SUMBERASIH').trim().toUpperCase();
    const creatorName = String(cfgMap.footer_name || cfgMap.app_name || 'SIMUTU SMANSASIH').trim();

    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = creatorName;
    wb.created = new Date();

    const ws = wb.addWorksheet('Rekap Nilai');
    ws.views = [{ showGridLines: false }];
    ws.pageSetup = {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: {
        left: 0.3,
        right: 0.3,
        top: 0.4,
        bottom: 0.4,
        header: 0.2,
        footer: 0.2,
      },
    };

    ws.mergeCells('A1:I1');
    const displayExamKelas = formatClassCsvDisplay(exam.kelas, ', ') || String(exam.kelas || '');
    ws.getCell('A1').value = `REKAP NILAI ${shortKegiatan} - ${String(exam.subject || '').toUpperCase()} ${displayExamKelas.toUpperCase()}`;
    ws.getCell('A1').font = { bold: true, size: 12, name: 'Arial' };
    ws.getCell('A1').alignment = { horizontal: 'left', vertical: 'middle' };

    ws.mergeCells('A2:I2');
    ws.getCell('A2').value = schoolName;
    ws.getCell('A2').font = { bold: true, size: 12, name: 'Arial' };
    ws.getCell('A2').alignment = { horizontal: 'left', vertical: 'middle' };

    const headerRowIndex = 4;
    const headers = ['No', 'Nama Siswa', 'Kelas', 'ID Siswa', 'Nilai', 'Predikat', 'Mulai', 'Selesai', 'Status'];
    const headerRow = ws.getRow(headerRowIndex);
    headerRow.values = headers;
    headerRow.height = 24;

    headerRow.eachCell((cell) => {
      cell.font = { bold: true, size: 11, name: 'Arial' };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8EAADB' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF000000' } },
        right: { style: 'thin', color: { argb: 'FF000000' } },
        bottom: { style: 'thin', color: { argb: 'FF000000' } },
        left: { style: 'thin', color: { argb: 'FF000000' } },
      };
    });

    const firstDataRowIndex = headerRowIndex + 1;
    rows.forEach((r, idx) => {
      const row = ws.getRow(firstDataRowIndex + idx);
      row.values = [r.no, r.nama, r.kelas, r.idSiswa, r.nilai, r.predikat, r.mulai, r.selesai, r.status];

      row.eachCell((cell, colNumber) => {
        cell.font = { size: 11, name: 'Arial' };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FF000000' } },
          right: { style: 'thin', color: { argb: 'FF000000' } },
          bottom: { style: 'thin', color: { argb: 'FF000000' } },
          left: { style: 'thin', color: { argb: 'FF000000' } },
        };
        if (colNumber === 1 || colNumber === 5) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        }
      });
    });

    ws.getColumn(1).width = 6;
    ws.getColumn(2).width = 36;
    ws.getColumn(3).width = 8;
    ws.getColumn(4).width = 14;
    ws.getColumn(5).width = 7;
    ws.getColumn(6).width = 20;
    ws.getColumn(7).width = 24;
    ws.getColumn(8).width = 24;
    ws.getColumn(9).width = 14;

    const statsTitleRow = firstDataRowIndex + rows.length + 2;
    ws.getCell(`B${statsTitleRow}`).value = 'STATISTIK';
    ws.getCell(`B${statsTitleRow}`).font = { bold: true, size: 11, name: 'Arial' };

    const statsRows: Array<[string, string | number]> = [
      ['Total Peserta', totalPeserta],
      ['Rata-rata Nilai', avg],
      ['Nilai Tertinggi', highest],
      ['Nilai Terendah', lowest],
      ['Lulus (>=75)', lulus],
      ['Tidak Lulus', tidakLulus],
      ['Persentase Lulus', persenLulus],
    ];

    statsRows.forEach(([label, value], idx) => {
      const rowIndex = statsTitleRow + 1 + idx;
      const labelCell = ws.getCell(`B${rowIndex}`);
      const valueCell = ws.getCell(`C${rowIndex}`);

      labelCell.value = label;
      valueCell.value = value;

      [labelCell, valueCell].forEach((cell) => {
        cell.font = { size: 11, name: 'Arial' };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FF000000' } },
          right: { style: 'thin', color: { argb: 'FF000000' } },
          bottom: { style: 'thin', color: { argb: 'FF000000' } },
          left: { style: 'thin', color: { argb: 'FF000000' } },
        };
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      });
    });

    const lastPrintRow = statsTitleRow + statsRows.length;
    ws.pageSetup.printArea = `A1:I${lastPrintRow}`;

    const buffer = await wb.xlsx.writeBuffer();
    const safeSubject = String(exam.subject || 'ujian').toLowerCase().replace(/\s+/g, '_');
    const safeKelas = (formatClassCsvDisplay(exam.kelas, ',') || String(exam.kelas || 'kelas')).toLowerCase().replace(/\s+/g, '_');
    const filename = `rekap_nilai_${safeSubject}_${safeKelas}.xlsx`;

    return new NextResponse(buffer, {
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
