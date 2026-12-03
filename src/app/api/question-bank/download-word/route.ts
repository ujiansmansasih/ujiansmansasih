// src/app/api/question-bank/download-word/route.ts
// Method: POST
// Body: { userID, token, subject, kelas, questions[], userName, kegiatan }

import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { getCachedConfigMap } from '@/lib/exam-config-cache';
import { getActiveJenisUjian, getJenisUjianShortLabel } from '@/lib/jenis-ujian';
import { verifySessionUser } from '@/lib/auth-session';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userID, token } = body as { userID?: string; token?: string };
    const sessionUser = await verifySessionUser(String(userID || ''), String(token || ''), {
      requireActive: true,
      denyRoles: ['Siswa'],
    });
    if (!sessionUser) {
      return NextResponse.json({ success: false, message: 'Akses ditolak. Sesi tidak valid.' }, { status: 403 });
    }
    const { subject, kelas, questions, userName, userNip, kegiatan } = body as {
      subject: string;
      kelas: string;
      questions: Array<{
        bank_id: string; subject: string; kelas: string; type: string;
        content: string; image_url?: string; options: unknown; correct_answer: string;
        point: number; created_by: string;
      }>;
      userName: string;
      userNip?: string;
      kegiatan: string;
    };

    if (!questions || questions.length === 0) {
      return NextResponse.json({ success: false, message: 'Tidak ada soal untuk didownload.' }, { status: 400 });
    }

    const {
      Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
      ImageRun, AlignmentType, BorderStyle, WidthType, LineRuleType,
    } = await import('docx');

    // FIX #5: A4, semua margin 2 cm = 1134 DXA
    const PAGE_W    = 11906;
    const PAGE_H    = 16838;
    const MARGIN    = 1134;
    const CONTENT_W = PAGE_W - MARGIN * 2; // 9638

    const border0    = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
    const borderNone = { top: border0, bottom: border0, left: border0, right: border0 };
    const borderThin = { style: BorderStyle.SINGLE, size: 1, color: 'CCCCCC' };
    const borderAll  = { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin };
    const FONT_NAME = 'Arial';
    const BODY_SIZE = 24; // 12 pt
    const BODY_LINE = 276; // 1.15
    const bodyLineSpacing = { line: BODY_LINE, lineRule: LineRuleType.AUTO };
    type DocxImageType = 'png' | 'jpg' | 'gif' | 'bmp';
    const requestOrigin = req.nextUrl.origin;

    const stripHtml = (s: string) =>
      String(s || '')
        .replace(/<img[^>]*>/gi, ' ')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
        .replace(/[\u00A0\u2007\u202F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const extractImageSources = (html: string): string[] => {
      const srcList: string[] = [];
      const regex = /<img\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1[^>]*>/gi;
      let match: RegExpExecArray | null = null;
      while ((match = regex.exec(String(html || ''))) !== null) {
        const src = String(match[2] || '').trim();
        if (src) srcList.push(src);
      }
      return Array.from(new Set(srcList));
    };
    const imageTypeFromMime = (mime: string): DocxImageType => {
      const m = String(mime || '').toLowerCase();
      if (m.includes('png')) return 'png';
      if (m.includes('gif')) return 'gif';
      if (m.includes('bmp')) return 'bmp';
      return 'jpg';
    };
    const imageTypeFromUrl = (src: string): DocxImageType => {
      const lower = String(src || '').toLowerCase();
      if (lower.includes('.png')) return 'png';
      if (lower.includes('.gif')) return 'gif';
      if (lower.includes('.bmp')) return 'bmp';
      return 'jpg';
    };
    const resolveImageData = async (src: string): Promise<{ data: Buffer; type: DocxImageType } | null> => {
      const cleanSrc = String(src || '').trim();
      if (!cleanSrc) return null;

      const dataUri = cleanSrc.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
      if (dataUri) {
        try {
          const mime = dataUri[1];
          const b64 = dataUri[2];
          const data = Buffer.from(b64, 'base64');
          if (!data.length) return null;
          return { data, type: imageTypeFromMime(mime) };
        } catch {
          return null;
        }
      }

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
        if (!res.ok) return null;

        const arr = await res.arrayBuffer();
        const data = Buffer.from(arr);
        if (!data.length) return null;

        const contentType = res.headers.get('content-type') || '';
        const type = contentType.startsWith('image/')
          ? imageTypeFromMime(contentType)
          : imageTypeFromUrl(absoluteUrl);
        return { data, type };
      } catch {
        return null;
      }
    };
    const renderImagesFromHtml = async (html: string, leftIndent = 720): Promise<InstanceType<typeof Paragraph>[]> => {
      const imageSources = extractImageSources(html);
      if (imageSources.length === 0) return [];

      const out: InstanceType<typeof Paragraph>[] = [];
      for (const src of imageSources) {
        const img = await resolveImageData(src);
        if (!img) {
          out.push(new Paragraph({
            spacing: { before: 40, after: 40, ...bodyLineSpacing },
            indent: { left: leftIndent },
            children: [
              new TextRun({
                text: '[Gambar tidak dapat dimuat]',
                italics: true,
                color: '888888',
                font: FONT_NAME,
                size: BODY_SIZE - 2,
              }),
            ],
          }));
          continue;
        }

        out.push(new Paragraph({
          spacing: { before: 60, after: 80 },
          indent: { left: leftIndent },
          children: [
            new ImageRun({
              data: img.data,
              type: img.type,
              transformation: { width: 360, height: 220 },
            }),
          ],
        }));
      }
      return out;
    };
    const renderSingleImageSource = async (src: string, leftIndent = 720): Promise<InstanceType<typeof Paragraph>[]> => {
      const img = await resolveImageData(src);
      if (!img) {
        return [new Paragraph({
          spacing: { before: 40, after: 40, ...bodyLineSpacing },
          indent: { left: leftIndent },
          children: [
            new TextRun({
              text: '[Gambar tidak dapat dimuat]',
              italics: true,
              color: '888888',
              font: FONT_NAME,
              size: BODY_SIZE - 2,
            }),
          ],
        })];
      }

      return [new Paragraph({
        spacing: { before: 60, after: 80 },
        indent: { left: leftIndent },
        children: [
          new ImageRun({
            data: img.data,
            type: img.type,
            transformation: { width: 360, height: 220 },
          }),
        ],
      })];
    };
    const emptyPara = (spacing = 0) =>
      new Paragraph({ spacing: { before: spacing, after: spacing }, children: [new TextRun('')] });
    const formatTanggalIndonesia = (date = new Date()) => {
      const bulan = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
      return `${date.getDate()} ${bulan[date.getMonth()]} ${date.getFullYear()}`;
    };

    // FIX #4: render opsi - kunci BOLD, tanpa teks "Kunci:"
    async function renderOptions(opts: string[], type: string, correct: string) {
      const letters = ['A','B','C','D','E'];
      const out: InstanceType<typeof Paragraph>[] = [];
      for (const [i, opt] of opts.entries()) {
        const letter    = letters[i] || String(i + 1);
        const optHtml = String(opt || '');
        const optText   = stripHtml(optHtml);
        const isCorrect = type === 'PG'
          ? optText.toLowerCase() === stripHtml(correct).toLowerCase()
          : (correct || '').toUpperCase().split(',').map((c: string) => c.trim()).includes(letter);
        out.push(new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { before: 40, after: 40, ...bodyLineSpacing },
          // hanging indent agar baris ke-2 dst sejajar awal teks (setelah "A. ")
          indent:  { left: 720, hanging: 240 },
          children: [
            new TextRun({ text: `${letter}. `, bold: isCorrect, font: FONT_NAME, size: BODY_SIZE }),
            new TextRun({ text: optText,        bold: isCorrect, font: FONT_NAME, size: BODY_SIZE }),
          ],
        }));
        const optionImages = await renderImagesFromHtml(optHtml, 960);
        optionImages.forEach((p) => out.push(p));
      }
      return out;
    }

    async function renderBS(opts: string[], correct: string) {
      let keyObj: Record<string, string> = {};
      try { keyObj = JSON.parse(correct); } catch { /* empty */ }
      const out: InstanceType<typeof Paragraph>[] = [];
      for (const [i, stmt] of opts.entries()) {
        const stmtHtml = String(stmt || '');
        const val = keyObj[i] || keyObj[String(i)] || '';
        out.push(new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { before: 40, after: 40, ...bodyLineSpacing },
          indent: { left: 720, hanging: 240 },
          children: [
            new TextRun({ text: `${i + 1}. `, font: FONT_NAME, size: BODY_SIZE }),
            new TextRun({ text: stripHtml(stmtHtml), font: FONT_NAME, size: BODY_SIZE }),
            val ? new TextRun({ text: `  -> ${val}`, bold: true, color: val === 'Benar' ? '1F7A4D' : 'C0392B', font: FONT_NAME, size: BODY_SIZE }) : new TextRun(''),
          ],
        }));
        const stmtImages = await renderImagesFromHtml(stmtHtml, 960);
        stmtImages.forEach((p) => out.push(p));
      }
      return out;
    }

    function renderJodoh(pairs: Array<{ q: string; a: string }>) {
      const tableW = CONTENT_W - 480; // mundur sejajar dengan teks soal
      const colW = [Math.floor(tableW*0.08), Math.floor(tableW*0.42), Math.floor(tableW*0.08), Math.floor(tableW*0.42)];
      return new Table({
        width: { size: tableW, type: WidthType.DXA },
        columnWidths: colW,
        indent: { size: 480, type: WidthType.DXA },
        rows: pairs.map((p, i) => new TableRow({ children: [
          new TableCell({ borders: borderAll, width: { size: colW[0], type: WidthType.DXA }, margins: { top:80,bottom:80,left:80,right:80 }, children: [new Paragraph({ children: [new TextRun({ text: String.fromCharCode(65+i)+'.', font:FONT_NAME, size:BODY_SIZE })] })] }),
          new TableCell({ borders: borderAll, width: { size: colW[1], type: WidthType.DXA }, margins: { top:80,bottom:80,left:100,right:80 }, children: [new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: bodyLineSpacing, children: [new TextRun({ text: p.q, font:FONT_NAME, size:BODY_SIZE })] })] }),
          new TableCell({ borders: borderAll, width: { size: colW[2], type: WidthType.DXA }, margins: { top:80,bottom:80,left:80,right:80 }, children: [new Paragraph({ children: [new TextRun({ text: String.fromCharCode(97+i)+'.', font:FONT_NAME, size:BODY_SIZE })] })] }),
          new TableCell({ borders: borderAll, width: { size: colW[3], type: WidthType.DXA }, margins: { top:80,bottom:80,left:100,right:80 }, children: [new Paragraph({ alignment: AlignmentType.JUSTIFIED, spacing: bodyLineSpacing, children: [new TextRun({ text: p.a, font:FONT_NAME, size:BODY_SIZE })] })] }),
        ]})),
      });
    }

    const children: any[] = [];

    const [cfgMap, activeJenisUjian] = await Promise.all([
      getCachedConfigMap(),
      getActiveJenisUjian(),
    ]);
    const defaultKegiatan = getJenisUjianShortLabel(activeJenisUjian);
    const namaKegiatan = (kegiatan && String(kegiatan).trim() ? String(kegiatan).trim() : defaultKegiatan).toUpperCase();
    const namaSekolah = String(cfgMap.app_name || 'SMA NEGERI 1 SUMBERASIH').trim().toUpperCase();
    const namaGuru = stripHtml(userName || 'Nama Guru');
    const nipGuru = stripHtml(userNip || '-') || '-';
    const namaMapel = stripHtml(subject || '-') || '-';
    const namaKelas = stripHtml(kelas || '-') || '-';
    const kepalaSekolahNama = stripHtml(cfgMap.nama_kepsek || process.env.PRINCIPAL_NAME || 'Muhlas Fauzi, S.Pd., M.Pd');
    const kepalaSekolahNip = stripHtml(cfgMap.nip_kepsek || process.env.PRINCIPAL_NIP || '197702142010011013') || '-';

    // FIX #6: Logo sekolah paling atas
    const logoPath = path.join(process.cwd(), 'public', 'logosekolah.png');
    let logoData: Buffer | null = null;
    try {
      logoData = await fs.readFile(logoPath);
    } catch {
      logoData = null;
    }
    if (logoData) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing:   { before: 0, after: 120 },
          children: [
            new ImageRun({ data: logoData, transformation: { width: 80, height: 80 }, type: 'png' }),
          ],
        })
      );
    }

    // Header dokumen disamakan dengan kisi-kisi
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { before: 0, after: 60 },
      children: [new TextRun({ text: `SOAL UJIAN ${namaKegiatan}`, bold: true, size: 28, font: 'Arial' })],
    }));

    children.push(new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { before: 0, after: 220 },
      children: [
        new TextRun({ text: namaSekolah, bold: true, size: 24, font: 'Arial' }),
      ],
    }));

    const profileRows: Array<[string, string]> = [
      ['Nama Lengkap', namaGuru],
      ['NIP', nipGuru],
      ['Mata Pelajaran', namaMapel],
      ['Kelas', namaKelas],
    ];

    children.push(
      new Table({
        width: { size: CONTENT_W, type: WidthType.DXA },
        columnWidths: [2200, 220, CONTENT_W - 2420],
        rows: profileRows.map(([label, value]) => new TableRow({
          children: [
            new TableCell({
              borders: borderNone,
              width: { size: 2200, type: WidthType.DXA },
              children: [new Paragraph({ spacing: bodyLineSpacing, children: [new TextRun({ text: label, font: FONT_NAME, size: BODY_SIZE })] })],
            }),
            new TableCell({
              borders: borderNone,
              width: { size: 220, type: WidthType.DXA },
              children: [new Paragraph({ spacing: bodyLineSpacing, children: [new TextRun({ text: ':', font: FONT_NAME, size: BODY_SIZE })] })],
            }),
            new TableCell({
              borders: borderNone,
              width: { size: CONTENT_W - 2420, type: WidthType.DXA },
              children: [new Paragraph({ spacing: bodyLineSpacing, children: [new TextRun({ text: value || '-', font: FONT_NAME, size: BODY_SIZE })] })],
            }),
          ],
        })),
      }),
      new Paragraph({ spacing: { after: 180 }, children: [new TextRun('')] })
    );

    // KELOMPOKKAN SOAL PER TIPE
    const TYPE_ORDER = ['PG','PG_KOMPLEKS','BS','JODOH','Esai'];
    const TYPE_LABELS: Record<string,string> = {
      PG: 'Pilihan Ganda', PG_KOMPLEKS: 'Pilihan Ganda Kompleks',
      BS: 'Benar / Salah', JODOH: 'Menjodohkan', Esai: 'Uraian / Esai',
    };

    const groupedByType: Record<string, typeof questions> = {};
    for (const q of questions) {
      if (!groupedByType[q.type]) groupedByType[q.type] = [];
      groupedByType[q.type].push(q);
    }

    let globalNo = 0;

    for (const tipe of TYPE_ORDER) {
      const soalList = groupedByType[tipe];
      if (!soalList || soalList.length === 0) continue;

      // FIX #3: label tipe sederhana, tanpa garis dekoratif
      children.push(new Paragraph({
        spacing: { before: 280, after: 140 },
        border:  { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC', space: 1 } },
        children: [new TextRun({ text: TYPE_LABELS[tipe], bold: true, color: '1F3864', size: BODY_SIZE, font: FONT_NAME })],
      }));

      for (const q of soalList) {
        globalNo++;
        const soalText = stripHtml(String(q.content || ''));
        children.push(new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { before: 160, after: 60, ...bodyLineSpacing },
          // hanging indent agar baris lanjutan lurus di awal teks soal
          indent:  { left: 720, hanging: 300 },
          children: [
            new TextRun({ text: `${globalNo}. `, bold: true, font: FONT_NAME, size: BODY_SIZE }),
            new TextRun({ text: soalText, font: FONT_NAME, size: BODY_SIZE }),
          ],
        }));
        const soalImages = await renderImagesFromHtml(String(q.content || ''), 720);
        soalImages.forEach((p) => children.push(p));
        if (q.image_url) {
          (await renderSingleImageSource(String(q.image_url), 720)).forEach((p) => children.push(p));
        }

        const opts = Array.isArray(q.options) ? q.options as string[] : [];

        if (tipe === 'PG' || tipe === 'PG_KOMPLEKS') {
          (await renderOptions(opts, tipe, q.correct_answer)).forEach(p => children.push(p));
        } else if (tipe === 'BS') {
          (await renderBS(opts, q.correct_answer)).forEach(p => children.push(p));
        } else if (tipe === 'JODOH') {
          const pairs = Array.isArray(q.options) ? q.options as Array<{ q: string; a: string }> : [];
          if (pairs.length > 0) { children.push(emptyPara(60)); children.push(renderJodoh(pairs)); children.push(emptyPara(60)); }
        } else if (tipe === 'Esai') {
          children.push(new Paragraph({
            spacing: { before: 80, after: 40, ...bodyLineSpacing }, indent: { left: 360 },
            children: [new TextRun({ text: 'Jawaban: ', italics: true, color: '888888', size: BODY_SIZE, font: FONT_NAME })],
          }));
          for (let li = 0; li < 3; li++) {
            children.push(new Paragraph({
              spacing: { before: 40, after: 40 },
              border:  { bottom: { style: BorderStyle.SINGLE, size: 2, color: 'CCCCCC', space: 1 } },
              children: [new TextRun({ text: ' ' })],
            }));
          }
        }
      }
      children.push(emptyPara(80));
    }

    // FOOTER TTD
    children.push(emptyPara(360));
    const tglStr = `Sumberasih, ${formatTanggalIndonesia()}`;
    const leftSignWidth = Math.floor(CONTENT_W * 0.5);
    const rightSignWidth = CONTENT_W - leftSignWidth;
    const signGap = 900;

    children.push(new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [leftSignWidth, rightSignWidth],
      rows: [new TableRow({ children: [
        new TableCell({
          borders: borderNone,
          width: { size: leftSignWidth, type: WidthType.DXA },
          children: [
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: 'Mengetahui,', font: FONT_NAME, size: BODY_SIZE })] }),
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: 'Kepala SMA Negeri 1 Sumberasih', font: FONT_NAME, size: BODY_SIZE })] }),
            new Paragraph({ spacing: { before: signGap, after: 0 }, children: [new TextRun('')] }),
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: kepalaSekolahNama, font: FONT_NAME, size: BODY_SIZE })] }),
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: `NIP. ${kepalaSekolahNip}`, font: FONT_NAME, size: BODY_SIZE })] }),
          ],
        }),
        new TableCell({
          borders: borderNone,
          width: { size: rightSignWidth, type: WidthType.DXA },
          children: [
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: tglStr, font: FONT_NAME, size: BODY_SIZE })] }),
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: 'Guru Mata Pelajaran,', font: FONT_NAME, size: BODY_SIZE })] }),
            new Paragraph({ spacing: { before: signGap, after: 0 }, children: [new TextRun('')] }),
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: namaGuru, font: FONT_NAME, size: BODY_SIZE })] }),
            new Paragraph({ alignment: AlignmentType.LEFT, spacing: bodyLineSpacing, children: [new TextRun({ text: `NIP. ${nipGuru}`, font: FONT_NAME, size: BODY_SIZE })] }),
          ],
        }),
      ]})]
    }));

    // BUILD DOCUMENT
    const doc = new Document({
      styles: { default: { document: { run: { font: FONT_NAME, size: BODY_SIZE } } } },
      sections: [{ properties: { page: { size: { width: PAGE_W, height: PAGE_H }, margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN } } }, children }],
    });

    const buffer = await Packer.toBuffer(doc);

    // FIX BUFFER ERROR: copy byte-by-byte ke ArrayBuffer murni
    const ab   = new ArrayBuffer(buffer.length);
    const view = new Uint8Array(ab);
    for (let i = 0; i < buffer.length; i++) view[i] = buffer[i];

    const safeMapel = (subject || 'mapel').toLowerCase().replace(/\s+/g, '_');
    const safeKelas = kelas ? `_kelas_${kelas.toLowerCase().replace(/\s+/g, '_')}` : '';
    const safeKegiatan = namaKegiatan.toLowerCase().replace(/\s+/g, '_');
    const filename  = `soal_${safeKegiatan}_${safeMapel}${safeKelas}.docx`;

    return new NextResponse(ab, {
      status: 200,
      headers: {
        'Content-Type':        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length':      String(ab.byteLength),
      },
    });

  } catch (err) {
    console.error('[download-word]', err);
    return NextResponse.json({ success: false, message: String(err) }, { status: 500 });
  }
}
