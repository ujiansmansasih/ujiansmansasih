// src/lib/admin-report-print.ts
// Utilitas cetak & Save as PDF untuk laporan Ujian Susulan dan Remidi Ujian

export interface PrintReportColumn<T> {
  header: string;
  align?: 'left' | 'center' | 'right';
  width?: string;
  render: (row: T, index: number) => string;
}

export interface PrintReportOptions<T> {
  title: string;
  subtitle?: string;
  schoolName?: string;
  jenisUjian?: string;
  filtersSummary?: Array<{ label: string; value: string }>;
  statsSummary?: Array<{ label: string; value: string | number }>;
  columns: PrintReportColumn<T>[];
  rows: T[];
  footerNote?: string;
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function openPrintableReport<T>(options: PrintReportOptions<T>): boolean {
  const printWindow = window.open('', '_blank', 'width=1000,height=720');
  if (!printWindow) {
    return false;
  }

  const nowStr = new Date().toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const schoolName = options.schoolName || 'SMA NEGERI 1 SUMBERASIH';
  const jenisUjian = options.jenisUjian || 'UJIAN ONLINE';

  const filtersHtml = (options.filtersSummary || [])
    .filter((f) => f.value)
    .map(
      (f) =>
        `<span class="chip"><strong>${escapeHtml(f.label)}:</strong> ${escapeHtml(f.value)}</span>`
    )
    .join('');

  const statsHtml = (options.statsSummary || [])
    .map(
      (s) =>
        `<div class="stat-box"><div class="stat-val">${escapeHtml(s.value)}</div><div class="stat-lbl">${escapeHtml(s.label)}</div></div>`
    )
    .join('');

  const headersHtml = options.columns
    .map(
      (col) =>
        `<th style="text-align:${col.align || 'left'};${col.width ? `width:${col.width};` : ''}">${escapeHtml(col.header)}</th>`
    )
    .join('');

  const bodyHtml =
    options.rows.length === 0
      ? `<tr><td colspan="${options.columns.length}" style="text-align:center;padding:18px;color:#64748b;">Tidak ada data yang sesuai filter.</td></tr>`
      : options.rows
          .map((row, idx) => {
            const cells = options.columns
              .map(
                (col) =>
                  `<td style="text-align:${col.align || 'left'};">${escapeHtml(col.render(row, idx))}</td>`
              )
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('');

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      font-size: 11px;
      color: #0f172a;
      background: #ffffff;
      padding: 16px 20px;
    }
    @page { size: A4 portrait; margin: 10mm 12mm; }
    .toolbar {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-bottom: 12px;
      padding-bottom: 10px;
      border-bottom: 1px dashed #cbd5e1;
    }
    .btn {
      padding: 6px 12px;
      border-radius: 6px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      color: #1e293b;
      font-size: 11px;
      font-weight: bold;
      cursor: pointer;
    }
    .btn-primary {
      background: #1d4ed8;
      border-color: #1d4ed8;
      color: #ffffff;
    }
    .header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
    }
    .school { font-size: 11px; font-weight: bold; color: #475569; text-transform: uppercase; letter-spacing: 0.4px; }
    .title { font-size: 16px; font-weight: bold; color: #0f172a; margin-top: 2px; }
    .subtitle { font-size: 11px; color: #475569; margin-top: 2px; }
    .meta-right { text-align: right; font-size: 10px; color: #475569; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .chip {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 3px 7px;
      font-size: 10px;
      color: #334155;
    }
    .stats {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 12px;
    }
    .stat-box {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 10px;
      min-width: 96px;
      background: #f8fafc;
    }
    .stat-val { font-size: 14px; font-weight: bold; color: #0f172a; }
    .stat-lbl { font-size: 9px; color: #64748b; text-transform: uppercase; margin-top: 1px; }
    table { width: 100%; border-collapse: collapse; margin-top: 4px; font-size: 10px; }
    thead { background: #1e293b; color: #ffffff; }
    th { padding: 6px 6px; border: 1px solid #334155; font-weight: bold; }
    td { padding: 5px 6px; border: 1px solid #cbd5e1; vertical-align: top; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    .footer {
      margin-top: 18px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      font-size: 10px;
      color: #475569;
    }
    .sign-box { text-align: center; min-width: 180px; }
    .sign-space { height: 48px; }
    @media print {
      body { padding: 0; }
      .toolbar { display: none !important; }
      thead { display: table-header-group; }
      tr { page-break-inside: avoid; }
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="btn btn-primary" onclick="window.print()">Cetak / Save as PDF</button>
    <button class="btn" onclick="window.close()">Tutup</button>
  </div>

  <div class="header">
    <div>
      <div class="school">${escapeHtml(schoolName)} &bull; ${escapeHtml(jenisUjian)}</div>
      <div class="title">${escapeHtml(options.title)}</div>
      ${options.subtitle ? `<div class="subtitle">${escapeHtml(options.subtitle)}</div>` : ''}
    </div>
    <div class="meta-right">
      <div>Dicetak: ${escapeHtml(nowStr)} WIB</div>
      <div>Total Baris: <strong>${options.rows.length}</strong></div>
    </div>
  </div>

  ${filtersHtml ? `<div class="chips">${filtersHtml}</div>` : ''}
  ${statsHtml ? `<div class="stats">${statsHtml}</div>` : ''}

  <table>
    <thead>
      <tr>${headersHtml}</tr>
    </thead>
    <tbody>
      ${bodyHtml}
    </tbody>
  </table>

  <div class="footer">
    <div>${escapeHtml(options.footerNote || 'Dokumen ini dihasilkan otomatis oleh Sistem Ujian Online.')}</div>
    <div class="sign-box">
      <div>Admin / Panitia Ujian</div>
      <div class="sign-space"></div>
      <div>( _______________________ )</div>
    </div>
  </div>

  <script>
    window.onload = function () {
      setTimeout(function () {
        window.print();
      }, 350);
    };
  </script>
</body>
</html>`;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  return true;
}
