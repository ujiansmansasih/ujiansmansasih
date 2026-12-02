import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySessionUser } from '@/lib/auth-session';
import { canGuruAccessScope } from '@/lib/guru-scope';
import { matchesClassFilter, toJenjangClassLabel } from '@/lib/class-utils';
import { normalizeQuestionMatchText } from '@/lib/kisi-sync';
import sharp from 'sharp';
import fs from 'fs/promises';
import path from 'path';

type DocxImageType = 'png' | 'jpg' | 'gif' | 'bmp';

type BankImageRow = {
  kelas: string;
  content: string;
  image_url: string | null;
};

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

function cleanKisiText(raw: unknown): string {
  const withoutTags = String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '');

  return withoutTags
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractImageSourcesFromHtml(html: string): string[] {
  const srcList: string[] = [];
  const regex = /<img\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1[^>]*>/gi;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(String(html || ''))) !== null) {
    const src = String(match[2] || '').trim();
    if (src) srcList.push(src);
  }
  return Array.from(new Set(srcList));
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

    const { data: bankRows } = await supabaseAdmin
      .from('question_bank')
      .select('kelas, content, image_url')
      .eq('subject', subject);

    const bankImageBySoalNorm = new Map<string, string>();
    for (const bRow of (bankRows || []) as BankImageRow[]) {
      if (!matchesClassFilter(bRow.kelas, kelas)) continue;
      const imgUrl = normalizeText(bRow.image_url);
      if (!imgUrl) continue;
      const key = normalizeQuestionMatchText(bRow.content);
      if (key && !bankImageBySoalNorm.has(key)) {
        bankImageBySoalNorm.set(key, imgUrl);
      }
    }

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
          spacing: { after: 50 },
          children: [
            new ImageRun({
              data: logoBuffer,
              transformation: { width: 60, height: 60 },
              type: 'png',
            }),
          ],
        })
      );
    }

    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 40 },
        children: [new TextRun({ text: 'KISI-KISI SOAL', bold: true, size: 26, font: 'Arial' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120 },
        children: [new TextRun({ text: 'SMA NEGERI 1 SUMBERASIH', bold: true, size: 22, font: 'Arial' })],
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
      new Paragraph({ spacing: { before: 0, after: 80 }, children: [new TextRun('')] })
    );

    const requestOrigin = request.nextUrl.origin;
    const imageCache = new Map<string, { data: Buffer; type: DocxImageType; width: number; height: number } | null>();

    const resolveScaledTableImage = async (
      src: string,
      maxWidthPx = 210,
      maxHeightPx = 150,
    ): Promise<{ data: Buffer; type: DocxImageType; width: number; height: number } | null> => {
      const cleanSrc = normalizeText(src);
      if (!cleanSrc) return null;
      if (imageCache.has(cleanSrc)) return imageCache.get(cleanSrc) ?? null;

      let rawBuffer: Buffer | null = null;
      const dataUri = cleanSrc.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
      if (dataUri) {
        try {
          rawBuffer = Buffer.from(dataUri[2], 'base64');
        } catch {
          rawBuffer = null;
        }
      } else {
        try {
          let absoluteUrl = cleanSrc;
          if (cleanSrc.startsWith('//')) {
            absoluteUrl = `https:${cleanSrc}`;
          } else if (cleanSrc.startsWith('/')) {
            absoluteUrl = new URL(cleanSrc, requestOrigin).toString();
          } else {
            try {
              absoluteUrl = new URL(cleanSrc).toString();
            } catch {
              absoluteUrl = new URL(cleanSrc, requestOrigin).toString();
            }
          }

          const res = await fetch(absoluteUrl, { cache: 'no-store' });
          if (res.ok) {
            rawBuffer = Buffer.from(await res.arrayBuffer());
          }
        } catch {
          rawBuffer = null;
        }
      }

      if (!rawBuffer || rawBuffer.length === 0) {
        imageCache.set(cleanSrc, null);
        return null;
      }

      try {
        const meta = await sharp(rawBuffer).metadata();
        const fmt = String(meta.format || '').toLowerCase();
        let docxType: DocxImageType = 'png';
        let finalBuffer = rawBuffer;

        if (fmt === 'jpeg' || fmt === 'jpg') {
          docxType = 'jpg';
        } else if (fmt === 'png') {
          docxType = 'png';
        } else if (fmt === 'gif') {
          docxType = 'gif';
        } else {
          // webp, avif, bmp, tiff, dll -> konversi ke PNG agar kompatibel di Word
          finalBuffer = await sharp(rawBuffer).png().toBuffer();
          docxType = 'png';
        }

        const origW = meta.width && meta.width > 0 ? meta.width : maxWidthPx;
        const origH = meta.height && meta.height > 0 ? meta.height : maxHeightPx;
        const scale = Math.min(maxWidthPx / origW, maxHeightPx / origH, 1);
        const width = Math.max(24, Math.round(origW * scale));
        const height = Math.max(24, Math.round(origH * scale));

        const resolved = { data: finalBuffer, type: docxType, width, height };
        imageCache.set(cleanSrc, resolved);
        return resolved;
      } catch {
        imageCache.set(cleanSrc, null);
        return null;
      }
    };

    const buildMultilineParagraphs = (
      rawText: string,
      alignment: (typeof AlignmentType)[keyof typeof AlignmentType],
      fontSize = 20,
    ) => {
      const cleaned = cleanKisiText(rawText) || '-';
      const lines = cleaned.split('\n').map((l) => l.trimEnd());
      return lines.map((lineText, idx) => new Paragraph({
        alignment,
        spacing: { after: idx < lines.length - 1 ? 30 : 0 },
        children: [new TextRun({ text: lineText || ' ', font: 'Arial', size: fontSize })],
      }));
    };

    const headerCells = ['No', 'Tujuan', 'Materi', 'Indikator', 'Soal', 'Opsi Jawaban', 'Kunci'];
    // Total = 15398 dxa = 100% CONTENT_W (A4 Landscape full-width)
    const colWidths = [600, 2400, 2000, 2300, 3600, 3100, 1398];

    const dataRows = await Promise.all(list.map(async (item, index) => {
      const values = [
        String(index + 1),
        cleanKisiText(item.tujuan_pembelajaran) || '-',
        cleanKisiText(item.materi_pokok) || '-',
        cleanKisiText(item.indikator_soal) || '-',
        cleanKisiText(item.soal) || '-',
        cleanKisiText(item.opsi_jawaban) || '-',
        cleanKisiText(item.kunci_jawaban) || '-',
      ];

      const opsiLines = parseOpsiLines(cleanKisiText(item.opsi_jawaban || ''));
      const opsiParagraphs = opsiLines.length > 0
        ? opsiLines.slice(0, 5).map((line, i) => new Paragraph({
            alignment: AlignmentType.LEFT,
            indent: { left: 300, hanging: 220 },
            spacing: { after: 30 },
            children: [
              new TextRun({ text: `${optionLabelByIndex(i)}. `, font: 'Arial', size: 20, bold: true }),
              new TextRun({ text: cleanOptionText(line) || '-', font: 'Arial', size: 20 }),
            ],
          }))
        : [new Paragraph({ children: [new TextRun({ text: '-', font: 'Arial', size: 20 })] })];

      const soalParagraphs = buildMultilineParagraphs(values[4], AlignmentType.LEFT, 20);
      const inlineImages = extractImageSourcesFromHtml(item.soal || '');
      const matchedBankImg = bankImageBySoalNorm.get(normalizeQuestionMatchText(item.soal));
      const allImageSources = Array.from(new Set([
        ...inlineImages,
        ...(matchedBankImg ? [matchedBankImg] : []),
      ]));

      for (const imgSrc of allImageSources) {
        const scaled = await resolveScaledTableImage(imgSrc, 210, 150);
        if (scaled) {
          soalParagraphs.push(
            new Paragraph({
              alignment: AlignmentType.LEFT,
              spacing: { before: 60, after: 40 },
              children: [
                new ImageRun({
                  data: scaled.data,
                  type: scaled.type,
                  transformation: { width: scaled.width, height: scaled.height },
                }),
              ],
            }),
          );
        }
      }

      // Tanpa cantSplit agar baris tabel mengalir mulus mulai halaman pertama tanpa menyisakan halaman kosong
      return new TableRow({
        children: values.map((value, idx) => {
          let cellChildren: InstanceType<typeof Paragraph>[];
          if (idx === 4) {
            cellChildren = soalParagraphs;
          } else if (idx === 5) {
            cellChildren = opsiParagraphs;
          } else {
            cellChildren = buildMultilineParagraphs(
              value,
              idx === 0 ? AlignmentType.CENTER : AlignmentType.LEFT,
              20,
            );
          }
          return new TableCell({
            borders: borderAll,
            width: { size: colWidths[idx], type: WidthType.DXA },
            margins: { top: 70, bottom: 70, left: 80, right: 80 },
            children: cellChildren,
          });
        }),
      });
    }));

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
          ...dataRows,
        ],
      })
    );

    children.push(
      new Paragraph({ spacing: { before: 200, after: 40 }, children: [new TextRun('')] }),
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        layout: TableLayoutType.FIXED,
        columnWidths: [Math.floor(CONTENT_W * 0.5), CONTENT_W - Math.floor(CONTENT_W * 0.5)],
        rows: [
          new TableRow({
            cantSplit: true,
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
