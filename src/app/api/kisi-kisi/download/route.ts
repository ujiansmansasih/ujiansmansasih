import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { matchesClassFilter, toJenjangClassLabel } from '@/lib/class-utils';
import fs from 'fs/promises';
import path from 'path';

type KisiKisiRow = {
  kisi_id: string;
  subject: string;
  kelas: string;
  tujuan_pembelajaran: string;
  materi_pokok: string;
  indikator_soal: string;
  soal: string;
  opsi_jawaban: string;
  kunci_jawaban: string;
  level_kognitif: string;
  bentuk_soal: string;
  nomor_soal: string;
  bobot: number;
};

function normalizeText(raw: unknown): string {
  return String(raw || '').trim();
}

function formatTanggalIndonesia(date = new Date()): string {
  const bulan = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
  ];
  return `${date.getDate()} ${bulan[date.getMonth()]} ${date.getFullYear()}`;
}

function sanitizeFilenamePart(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned || fallback;
}

function parseOpsiLines(raw: string): string[] {
  const text = normalizeText(raw);
  if (!text || text === '-') return [];

  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => normalizeText(item))
          .filter(Boolean);
      }
    } catch {
      // lanjut fallback parsing biasa
    }
  }

  let lines = text
    .split(/\r?\n/g)
    .map((line) => normalizeText(line))
    .filter(Boolean);

  if (lines.length <= 1 && text.includes(';')) {
    lines = text
      .split(';')
      .map((line) => normalizeText(line))
      .filter(Boolean);
  }

  if (lines.length <= 1) {
    return [text];
  }

  return lines;
}

function cleanOptionText(raw: string): string {
  return normalizeText(raw).replace(/^[\(\[]?[A-Ea-e][\.\)\]]\s*/, '').trim();
}

function optionLabelByIndex(index: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (index >= 0 && index < alphabet.length) return alphabet[index];
  return String(index + 1);
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const userID = normalizeText(body.userID);
    const token = normalizeText(body.token);
    const subject = normalizeText(body.subject);
    const kelas = toJenjangClassLabel(body.kelas);

    if (!userID || !token) {
      return NextResponse.json({ success: false, message: 'Sesi tidak valid.' }, { status: 400 });
    }
    if (!subject || !kelas) {
      return NextResponse.json({ success: false, message: 'Pilih Mata Pelajaran dan Kelas terlebih dahulu.' }, { status: 400 });
    }

    const user = await verifySessionUser(userID, token, {
      requireActive: true,
      denyRoles: ['Siswa'],
    });
    if (!user) {
      return NextResponse.json({ success: false, message: 'Akses ditolak.' }, { status: 403 });
    }

    if (user.role === 'Guru' && !canGuruAccessScope(user.kelas || '', subject, kelas)) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Mapel/Kelas di luar assignment Anda.' }, { status: 403 });
    }

    const { data: rows, error } = await supabaseAdmin
      .from('kisi_kisi')
      .select('kisi_id, subject, kelas, tujuan_pembelajaran, materi_pokok, indikator_soal, soal, opsi_jawaban, kunci_jawaban, level_kognitif, bentuk_soal, nomor_soal, bobot')
      .eq('subject', subject)
      .order('updated_at', { ascending: false });

    if (error) {
      return NextResponse.json({ success: false, message: `Gagal memuat data kisi-kisi: ${error.message}` }, { status: 500 });
    }
    const list = ((rows || []) as KisiKisiRow[]).filter((item) => matchesClassFilter(item.kelas, kelas));
    if (list.length === 0) {
      return NextResponse.json({ success: false, message: 'Tidak ada data kisi-kisi untuk mapel/kelas ini.' }, { status: 404 });
    }

    const { data: profile } = await supabaseAdmin
      .from('users')
      .select('nama, nip')
      .eq('user_id', user.user_id)
      .maybeSingle();

    const guruNama = normalizeText(profile?.nama) || user.user_id;
    const guruNip = normalizeText(profile?.nip) || '-';
    const kepalaSekolahNama = normalizeText(process.env.PRINCIPAL_NAME || 'Muhlas Fauzi, S.Pd., M.Pd');
    const kepalaSekolahNip = normalizeText(process.env.PRINCIPAL_NIP || '197702142010011013') || '-';

    const {
      Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
      ImageRun, AlignmentType, BorderStyle, WidthType, PageOrientation, TableLayoutType,
    } = await import('docx');

    const A4_PORTRAIT_W = 11906; // 210 mm
    const A4_PORTRAIT_H = 16838; // 297 mm
    const LANDSCAPE_PAGE_W = A4_PORTRAIT_H; // 297 mm = 16838 dxa
    const MARGIN_TOP = 720; // ~1.27 cm
    const MARGIN_SIDE = 720; // ~1.27 cm
    const MARGIN_BOTTOM = 720; // ~1.27 cm
    const CONTENT_W = LANDSCAPE_PAGE_W - MARGIN_SIDE * 2; // 15398 dxa full A4 landscape

    const thin = { style: BorderStyle.SINGLE, size: 1, color: '444444' };
    const borderAll = { top: thin, bottom: thin, left: thin, right: thin };
    const borderNone = {
      top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
      right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    };

    const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];

    const logoPath = path.join(process.cwd(), 'public', 'logosekolah.png');
    let logoBuffer: Buffer | null = null;
    try {
      logoBuffer = await fs.readFile(logoPath);
    } catch {
      logoBuffer = null;
    }

    if (logoBuffer) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 80 },
          children: [
            new ImageRun({
              data: logoBuffer,
              transformation: { width: 74, height: 74 },
              type: 'png',
            }),
          ],
        })
      );
    }

    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 80 },
        children: [new TextRun({ text: 'KISI-KISI SOAL', bold: true, size: 28, font: 'Arial' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 220 },
        children: [new TextRun({ text: 'SMA NEGERI 1 SUMBERASIH', bold: true, size: 24, font: 'Arial' })],
      })
    );

    const profileRows: Array<[string, string]> = [
      ['Nama Lengkap', guruNama],
      ['NIP', guruNip],
      ['Mata Pelajaran', subject],
      ['Kelas', kelas],
    ];

    children.push(
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [2200, 220, CONTENT_W - 2420],
        rows: profileRows.map(([label, value]) => new TableRow({
          children: [
            new TableCell({
              borders: borderNone,
              width: { size: 2200, type: WidthType.DXA },
              children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: `${label}`, font: 'Arial', size: 22 })] })],
            }),
            new TableCell({
              borders: borderNone,
              width: { size: 220, type: WidthType.DXA },
              children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: ':', font: 'Arial', size: 22 })] })],
            }),
            new TableCell({
              borders: borderNone,
              width: { size: CONTENT_W - 2420, type: WidthType.DXA },
              children: [new Paragraph({ alignment: AlignmentType.LEFT, children: [new TextRun({ text: value || '-', font: 'Arial', size: 22 })] })],
            }),
          ],
        })),
      }),
      new Paragraph({ spacing: { after: 180 }, children: [new TextRun('')] })
    );

    const headerCells = ['No', 'Tujuan', 'Materi', 'Indikator', 'Soal', 'Opsi Jawaban', 'Kunci'];
    // Total = 15398 dxa = 100% CONTENT_W (A4 Landscape full-width)
    const colWidths = [600, 2400, 2000, 2300, 3600, 3100, 1398];

    children.push(
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: colWidths,
        rows: [
          new TableRow({
            tableHeader: true,
            children: headerCells.map((label, idx) => new TableCell({
              borders: borderAll,
              width: { size: colWidths[idx], type: WidthType.DXA },
              margins: { top: 80, bottom: 80, left: 80, right: 80 },
              children: [
                new Paragraph({
                  alignment: idx === 0 ? AlignmentType.CENTER : AlignmentType.LEFT,
                  children: [new TextRun({ text: label, bold: true, font: 'Arial', size: 21 })],
                }),
              ],
            })),
          }),
          ...list.map((item, index) => {
            const values = [
              String(index + 1),
              item.tujuan_pembelajaran || '-',
              item.materi_pokok || '-',
              item.indikator_soal || '-',
              item.soal || '-',
              item.opsi_jawaban || '-',
              item.kunci_jawaban || '-',
            ];

            const opsiLines = parseOpsiLines(item.opsi_jawaban || '');
            const opsiParagraphs = opsiLines.length > 0
              ? opsiLines.slice(0, 5).map((line, i) => new Paragraph({
                  alignment: AlignmentType.LEFT,
                  indent: { left: 300, hanging: 220 },
                  spacing: { after: 40 },
                  children: [
                    new TextRun({ text: `${optionLabelByIndex(i)}. `, font: 'Arial', size: 20, bold: true }),
                    new TextRun({ text: cleanOptionText(line) || '-', font: 'Arial', size: 20 }),
                  ],
                }))
              : [new Paragraph({ children: [new TextRun({ text: '-', font: 'Arial', size: 20 })] })];

            return new TableRow({
              cantSplit: true,
              children: values.map((value, idx) => {
                const defaultParagraph = new Paragraph({
                  alignment: idx === 0 ? AlignmentType.CENTER : AlignmentType.LEFT,
                  children: [new TextRun({ text: value, font: 'Arial', size: 20 })],
                });
                return new TableCell({
                  borders: borderAll,
                  width: { size: colWidths[idx], type: WidthType.DXA },
                  margins: { top: 80, bottom: 80, left: 80, right: 80 },
                  children: idx === 5 ? opsiParagraphs : [defaultParagraph],
                });
              }),
            });
          }),
        ],
      })
    );

    children.push(
      new Paragraph({ spacing: { before: 360, after: 80 }, children: [new TextRun('')] }),
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [Math.floor(CONTENT_W * 0.5), CONTENT_W - Math.floor(CONTENT_W * 0.5)],
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: borderNone,
                width: { size: Math.floor(CONTENT_W * 0.5), type: WidthType.DXA },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: 'Mengetahui,', font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: 'Kepala SMA Negeri 1 Sumberasih', font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({ spacing: { before: 900 }, children: [new TextRun('')] }),
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: kepalaSekolahNama, font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: `NIP. ${kepalaSekolahNip}`, font: 'Arial', size: 22 })],
                  }),
                ],
              }),
              new TableCell({
                borders: borderNone,
                width: { size: CONTENT_W - Math.floor(CONTENT_W * 0.5), type: WidthType.DXA },
                children: [
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: `Sumberasih, ${formatTanggalIndonesia()}`, font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: 'Guru Mata Pelajaran,', font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({ spacing: { before: 900 }, children: [new TextRun('')] }),
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: guruNama, font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.LEFT,
                    children: [new TextRun({ text: `NIP. ${guruNip}`, font: 'Arial', size: 22 })],
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );

    const doc = new Document({
      styles: { default: { document: { run: { font: 'Arial', size: 22 } } } },
      sections: [
        {
          properties: {
            page: {
              size: { width: A4_PORTRAIT_W, height: A4_PORTRAIT_H, orientation: PageOrientation.LANDSCAPE },
              margin: { top: MARGIN_TOP, right: MARGIN_SIDE, bottom: MARGIN_BOTTOM, left: MARGIN_SIDE },
            },
          },
          children,
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const ab = new ArrayBuffer(buffer.length);
    const view = new Uint8Array(ab);
    for (let i = 0; i < buffer.length; i++) view[i] = buffer[i];

    const safeSubject = sanitizeFilenamePart(subject, 'mapel');
    const safeKelas = sanitizeFilenamePart(kelas, 'kelas');
    const filename = `kisi-kisi_${safeSubject}_${safeKelas}.docx`;

    return new NextResponse(ab, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(ab.byteLength),
      },
    });
  } catch (err) {
    return NextResponse.json({ success: false, message: 'Gagal membuat dokumen: ' + String(err) }, { status: 500 });
  }
}
