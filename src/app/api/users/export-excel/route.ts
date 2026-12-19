// src/app/api/users/export-excel/route.ts
// GET: Export data pengguna ke Excel (.xlsx) untuk Admin / Kepala Sekolah

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { extractRequestCredentials, verifySessionUser } from '@/lib/auth-session';
import { fetchAllRows } from '@/lib/supabase-pagination';
import {
  formatClassCsvDisplay,
  formatClassTokenDisplay,
  formatGuruAssignmentDisplay,
  normalizeClassToken,
} from '@/lib/class-utils';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import { formatDateTimeWib, getWibDateKey } from '@/lib/timezone';

const ROLE_PRIORITY: Record<string, number> = {
  'Super Admin': 0,
  Admin: 1,
  'Kepala Sekolah': 2,
  Guru: 3,
  Siswa: 4,
};

type UserExportRow = {
  user_id: string;
  nama: string;
  role: string;
  kelas: string;
  nip: string | null;
  nis: string | null;
  is_active: boolean | null;
  created_at: string | null;
};

function sortUsersDefaultOrder(rows: UserExportRow[]) {
  const norm = (v: unknown) => String(v || '').trim();
  return [...rows].sort((a, b) => {
    const roleA = norm(a.role);
    const roleB = norm(b.role);
    const priorityA = ROLE_PRIORITY[roleA] ?? 99;
    const priorityB = ROLE_PRIORITY[roleB] ?? 99;
    if (priorityA !== priorityB) return priorityA - priorityB;

    const namaCmp = norm(a.nama).localeCompare(norm(b.nama), 'id', { sensitivity: 'base' });
    if (namaCmp !== 0) return namaCmp;

    const userIdCmp = norm(a.user_id).localeCompare(norm(b.user_id), 'id', { sensitivity: 'base' });
    if (userIdCmp !== 0) return userIdCmp;

    const kelasA = norm(a.kelas) === '-' ? 'zzzz' : norm(a.kelas).toLowerCase();
    const kelasB = norm(b.kelas) === '-' ? 'zzzz' : norm(b.kelas).toLowerCase();
    return kelasA.localeCompare(kelasB, 'id', { sensitivity: 'base' });
  });
}

function splitUserKelas(kelas: string | undefined) {
  return String(kelas || '')
    .split(',')
    .map((v) => v.trim())
    .map((token) => {
      const [subjectPart, ...kelasParts] = token.split(':');
      const kelasValue = kelasParts.join(':').trim();
      return formatClassTokenDisplay(kelasValue || subjectPart.trim());
    })
    .filter((v) => v && v !== '-');
}

export async function GET(request: NextRequest) {
  try {
    const { userID, token } = extractRequestCredentials(request);
    if (!userID || !token) {
      return NextResponse.json({ error: 'Parameter autentikasi tidak lengkap.' }, { status: 400 });
    }

    const requester = await verifySessionUser(userID, token, {
      requireActive: true,
      allowRoles: ['Admin', 'Kepala Sekolah'],
    });
    if (!requester) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const search = String(searchParams.get('search') || '').trim().toLowerCase();
    const filterRole = String(searchParams.get('role') || 'Semua').trim();
    const filterKelas = String(searchParams.get('kelas') || 'Semua').trim();
    const filterStatus = String(searchParams.get('status') || 'Semua').trim();

    const { data, error } = await fetchAllRows<UserExportRow>((from, to) =>
      supabaseAdmin
        .from('users')
        .select('user_id, nama, role, kelas, nip, nis, is_active, created_at')
        .order('nama', { ascending: true })
        .order('user_id', { ascending: true })
        .range(from, to)
    );

    if (error) {
      return NextResponse.json({ error: 'Gagal memuat data pengguna.' }, { status: 500 });
    }

    const formatted = (data || []).map((row) => ({
      ...row,
      kelas:
        row.role === 'Guru'
          ? formatGuruAssignmentDisplay(row.kelas)
          : formatClassCsvDisplay(row.kelas, String(row.kelas || '').includes(', ') ? ', ' : ','),
    }));

    const filtered = sortUsersDefaultOrder(
      formatted.filter((u) => {
        const matchSearch =
          !search ||
          String(u.nama || '').toLowerCase().includes(search) ||
          String(u.user_id || '').toLowerCase().includes(search) ||
          String(u.role || '').toLowerCase().includes(search);
        const matchRole = !filterRole || filterRole === 'Semua' || u.role === filterRole;
        const matchKelas =
          !filterKelas ||
          filterKelas === 'Semua' ||
          splitUserKelas(u.kelas).some((k) => normalizeClassToken(k) === normalizeClassToken(filterKelas));
        const matchStatus =
          !filterStatus ||
          filterStatus === 'Semua' ||
          (filterStatus === 'Aktif' ? u.is_active !== false : u.is_active === false);
        return matchSearch && matchRole && matchKelas && matchStatus;
      })
    );

    const cfgMap = await getCachedConfigMap();
    const schoolName = String(cfgMap.app_name || 'SMA NEGERI 1 SUMBERASIH').trim().toUpperCase();
    const creatorName = String(cfgMap.footer_name || cfgMap.app_name || 'SIMUTU SMANSASIH').trim();
    const now = new Date();
    const exportedAt = formatDateTimeWib(now, { useDotTimeSeparator: true });
    const dateKey = getWibDateKey(now);

    const activeFilters: string[] = [];
    if (filterRole && filterRole !== 'Semua') activeFilters.push(`Role: ${filterRole}`);
    if (filterKelas && filterKelas !== 'Semua') activeFilters.push(`Kelas: ${filterKelas}`);
    if (filterStatus && filterStatus !== 'Semua') activeFilters.push(`Status: ${filterStatus}`);
    if (search) activeFilters.push(`Cari: "${search}"`);
    const filterSubtitle = activeFilters.length > 0 ? `Filter: ${activeFilters.join(' | ')}` : 'Filter: Semua Pengguna';

    const ExcelJS = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    wb.creator = creatorName;
    wb.created = now;

    const ws = wb.addWorksheet('Data Pengguna');
    ws.views = [{ showGridLines: true, state: 'frozen', ySplit: 5 }];
    ws.pageSetup = {
      paperSize: 9, // A4
      orientation: 'landscape',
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

    ws.mergeCells('A1:H1');
    ws.getCell('A1').value = 'DATA PENGGUNA APLIKASI UJIAN ONLINE';
    ws.getCell('A1').font = { bold: true, size: 13, name: 'Arial' };
    ws.getCell('A1').alignment = { horizontal: 'left', vertical: 'middle' };

    ws.mergeCells('A2:H2');
    ws.getCell('A2').value = schoolName;
    ws.getCell('A2').font = { bold: true, size: 11, name: 'Arial' };
    ws.getCell('A2').alignment = { horizontal: 'left', vertical: 'middle' };

    ws.mergeCells('A3:H3');
    ws.getCell('A3').value = `${filterSubtitle}   |   Diekspor: ${exportedAt} WIB   |   Total: ${filtered.length} pengguna`;
    ws.getCell('A3').font = { size: 10, italic: true, name: 'Arial', color: { argb: 'FF475569' } };
    ws.getCell('A3').alignment = { horizontal: 'left', vertical: 'middle' };

    const headerRowIndex = 5;
    const headers = ['No', 'User ID', 'Nama Lengkap', 'Role', 'NIP', 'NIS', 'Kelas / Mapel', 'Status'];
    const headerRow = ws.getRow(headerRowIndex);
    headerRow.values = headers;
    headerRow.height = 24;

    headerRow.eachCell((cell) => {
      cell.font = { bold: true, size: 11, name: 'Arial', color: { argb: 'FF0F172A' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        right: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
        left: { style: 'thin', color: { argb: 'FF94A3B8' } },
      };
    });

    const firstDataRowIndex = headerRowIndex + 1;
    filtered.forEach((u, idx) => {
      const row = ws.getRow(firstDataRowIndex + idx);
      const isActive = u.is_active !== false;
      row.values = [
        idx + 1,
        u.user_id || '-',
        u.nama || '-',
        u.role || '-',
        u.nip || '-',
        u.nis || '-',
        u.kelas || '-',
        isActive ? 'Aktif' : 'Non-Aktif',
      ];

      row.eachCell((cell, colNumber) => {
        cell.font = { size: 10, name: 'Arial' };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
        if (colNumber === 1 || colNumber === 4 || colNumber === 8) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: colNumber === 7 };
        }
      });
    });

    ws.getColumn(1).width = 6;
    ws.getColumn(2).width = 18;
    ws.getColumn(3).width = 34;
    ws.getColumn(4).width = 16;
    ws.getColumn(5).width = 22;
    ws.getColumn(6).width = 16;
    ws.getColumn(7).width = 36;
    ws.getColumn(8).width = 12;

    const totalAktif = filtered.filter((u) => u.is_active !== false).length;
    const totalNonAktif = filtered.length - totalAktif;
    const summaryStartRow = firstDataRowIndex + filtered.length + 2;

    ws.getCell(`B${summaryStartRow}`).value = 'RINGKASAN DATA';
    ws.getCell(`B${summaryStartRow}`).font = { bold: true, size: 11, name: 'Arial' };

    const roleCounts = ['Super Admin', 'Admin', 'Kepala Sekolah', 'Guru', 'Siswa']
      .map((r) => [r, filtered.filter((u) => u.role === r).length] as [string, number])
      .filter(([, count]) => count > 0);

    const summaryRows: Array<[string, number]> = [
      ['Total Pengguna', filtered.length],
      ['Status Aktif', totalAktif],
      ['Status Non-Aktif', totalNonAktif],
      ...roleCounts,
    ];

    summaryRows.forEach(([label, value], idx) => {
      const rowIndex = summaryStartRow + 1 + idx;
      const labelCell = ws.getCell(`B${rowIndex}`);
      const valueCell = ws.getCell(`C${rowIndex}`);
      labelCell.value = label;
      valueCell.value = value;

      [labelCell, valueCell].forEach((cell, cIdx) => {
        cell.font = { size: 10, name: 'Arial', bold: idx === 0 };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
        cell.alignment = { vertical: 'middle', horizontal: cIdx === 1 ? 'right' : 'left' };
      });
    });

    const lastPrintRow = summaryStartRow + summaryRows.length;
    ws.pageSetup.printArea = `A1:H${lastPrintRow}`;

    const buffer = await wb.xlsx.writeBuffer();
    const roleSuffix =
      filterRole && filterRole !== 'Semua'
        ? `_${filterRole.toLowerCase().replace(/\s+/g, '_')}`
        : '';
    const filename = `data_pengguna${roleSuffix}_${dateKey}.xlsx`;

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    console.error('[users/export-excel]', err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
