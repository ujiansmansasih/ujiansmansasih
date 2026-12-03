// src/app/api/analisis-ujian/export-excel/route.ts
// POST: Export tabel Analisis Ujian yang sedang aktif (sesuai filter & urutan) ke Excel (.xlsx)

import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { verifySessionUser } from '@/lib/auth-session';
import { formatDateTimeWib } from '@/lib/timezone';

interface ExportPayload {
  userID?: string;
  token?: string;
  sheetName?: string;
  fileName?: string;
  title?: string;
  subtitle?: string;
  schoolName?: string;
  filtersSummary?: Array<{ label: string; value: string }>;
  headers?: string[];
  rows?: Array<Array<string | number>>;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as ExportPayload;
    const userID = body.userID || '';
    const token = body.token || '';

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

    const headers = Array.isArray(body.headers) ? body.headers : [];
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (headers.length === 0) {
      return NextResponse.json({ error: 'Header tabel tidak boleh kosong.' }, { status: 400 });
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = body.schoolName || 'Ujian Online';
    workbook.created = new Date();

    const safeSheet = (body.sheetName || 'Analisis Ujian').replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Analisis';
    const sheet = workbook.addWorksheet(safeSheet);

    const colCount = headers.length;
    const lastColLetter = sheet.getColumn(colCount).letter;

    // Judul
    sheet.mergeCells(`A1:${lastColLetter}1`);
    const titleCell = sheet.getCell('A1');
    titleCell.value = body.schoolName || 'SMA NEGERI 1 SUMBERASIH';
    titleCell.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
    titleCell.alignment = { horizontal: 'left', vertical: 'middle' };

    sheet.mergeCells(`A2:${lastColLetter}2`);
    const subTitleCell = sheet.getCell('A2');
    subTitleCell.value = body.title || 'LAPORAN ANALISIS UJIAN';
    subTitleCell.font = { bold: true, size: 11, color: { argb: 'FF1E40AF' } };
    subTitleCell.alignment = { horizontal: 'left', vertical: 'middle' };

    sheet.mergeCells(`A3:${lastColLetter}3`);
    const metaCell = sheet.getCell('A3');
    const filterText = (body.filtersSummary || [])
      .filter((f) => f.value)
      .map((f) => `${f.label}: ${f.value}`)
      .join(' | ');
    metaCell.value = `${body.subtitle ? `${body.subtitle} — ` : ''}${filterText ? `${filterText} — ` : ''}Dicetak: ${formatDateTimeWib(new Date().toISOString())}`;
    metaCell.font = { size: 9, italic: true, color: { argb: 'FF475569' } };
    metaCell.alignment = { horizontal: 'left', vertical: 'middle' };

    sheet.addRow([]);

    // Header Tabel
    const headerRow = sheet.addRow(headers);
    headerRow.height = 24;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF1E293B' },
      };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });

    // Isi Data
    rows.forEach((r, idx) => {
      const dataRow = sheet.addRow(r);
      dataRow.height = 20;
      const isEven = idx % 2 === 1;
      dataRow.eachCell((cell, colNumber) => {
        const val = cell.value;
        const isNumeric = typeof val === 'number';
        cell.font = { size: 10, color: { argb: 'FF1E293B' } };
        if (isEven) {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF8FAFC' },
          };
        }
        cell.alignment = {
          horizontal: colNumber === 1 ? 'center' : isNumeric ? 'right' : 'left',
          vertical: 'middle',
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    });

    // Auto width kolom
    for (let c = 1; c <= colCount; c++) {
      let maxLen = String(headers[c - 1] || '').length;
      for (const r of rows) {
        const cellLen = String(r[c - 1] ?? '').length;
        if (cellLen > maxLen) maxLen = cellLen;
      }
      sheet.getColumn(c).width = Math.min(Math.max(maxLen + 4, 8), 42);
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const safeFileName = (body.fileName || 'analisis-ujian.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_');

    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${safeFileName}"`,
      },
    });
  } catch (err) {
    console.error('Analisis Ujian Export Excel error:', err);
    return NextResponse.json({ error: 'Gagal mengekspor Excel.' }, { status: 500 });
  }
}
