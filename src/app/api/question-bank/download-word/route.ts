// src/app/api/question-bank/download-word/route.ts
// Method: POST
// Body: { userID, token, subject, kelas, questions[], userName, kegiatan }

import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { subject, kelas, questions, userName, userNip, kegiatan } = body as {
      subject: string;
      kelas: string;
      questions: Array<{
        bank_id: string; subject: string; kelas: string; type: string;
        content: string; options: unknown; correct_answer: string;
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
      ImageRun, AlignmentType, BorderStyle, WidthType,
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

    const stripHtml = (s: string) =>
      String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const emptyPara = (spacing = 0) =>
      new Paragraph({ spacing: { before: spacing, after: spacing }, children: [new TextRun('')] });
    const formatTanggalIndonesia = (date = new Date()) => {
      const bulan = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
      return `${date.getDate()} ${bulan[date.getMonth()]} ${date.getFullYear()}`;
    };

    // FIX #4: render opsi - kunci BOLD, tanpa teks "Kunci:"
    function renderOptions(opts: string[], type: string, correct: string) {
      const letters = ['A','B','C','D','E'];
      return opts.map((opt, i) => {
        const letter    = letters[i] || String(i + 1);
        const optText   = stripHtml(String(opt));
        const isCorrect = type === 'PG'
          ? optText.toLowerCase() === stripHtml(correct).toLowerCase()
          : (correct || '').toUpperCase().split(',').map((c: string) => c.trim()).includes(letter);
        return new Paragraph({
          spacing: { before: 40, after: 40 },
          indent:  { left: 360 },
          children: [
            new TextRun({ text: `${letter}. `, bold: isCorrect, font: 'Arial', size: 22 }),
            new TextRun({ text: optText,        bold: isCorrect, font: 'Arial', size: 22 }),
          ],
        });
      });
    }

    function renderBS(opts: string[], correct: string) {
      let keyObj: Record<string, string> = {};
      try { keyObj = JSON.parse(correct); } catch { /* empty */ }
      return opts.map((stmt, i) => {
        const val = keyObj[i] || keyObj[String(i)] || '';
        return new Paragraph({
          spacing: { before: 40, after: 40 }, indent: { left: 720 },
          children: [
            new TextRun({ text: `${i + 1}. `, font: 'Arial', size: 22 }),
            new TextRun({ text: stripHtml(String(stmt)), font: 'Arial', size: 22 }),
            val ? new TextRun({ text: `  -> ${val}`, bold: true, color: val === 'Benar' ? '1F7A4D' : 'C0392B', font: 'Arial', size: 22 }) : new TextRun(''),
          ],
        });
      });
    }

    function renderJodoh(pairs: Array<{ q: string; a: string }>) {
      const tableW = CONTENT_W - 480; // mundur sejajar dengan teks soal
      const colW = [Math.floor(tableW*0.08), Math.floor(tableW*0.42), Math.floor(tableW*0.08), Math.floor(tableW*0.42)];
      return new Table({
        width: { size: tableW, type: WidthType.DXA },
        columnWidths: colW,
        indent: { size: 480, type: WidthType.DXA },
        rows: pairs.map((p, i) => new TableRow({ children: [
          new TableCell({ borders: borderAll, width: { size: colW[0], type: WidthType.DXA }, margins: { top:80,bottom:80,left:80,right:80 }, children: [new Paragraph({ children: [new TextRun({ text: String.fromCharCode(65+i)+'.', font:'Arial', size:22 })] })] }),
          new TableCell({ borders: borderAll, width: { size: colW[1], type: WidthType.DXA }, margins: { top:80,bottom:80,left:100,right:80 }, children: [new Paragraph({ children: [new TextRun({ text: p.q, font:'Arial', size:22 })] })] }),
          new TableCell({ borders: borderAll, width: { size: colW[2], type: WidthType.DXA }, margins: { top:80,bottom:80,left:80,right:80 }, children: [new Paragraph({ children: [new TextRun({ text: String.fromCharCode(97+i)+'.', font:'Arial', size:22 })] })] }),
          new TableCell({ borders: borderAll, width: { size: colW[3], type: WidthType.DXA }, margins: { top:80,bottom:80,left:100,right:80 }, children: [new Paragraph({ children: [new TextRun({ text: p.a, font:'Arial', size:22 })] })] }),
        ]})),
      });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const children: any[] = [];

    const namaKegiatan = (kegiatan || 'PSAJ').toUpperCase();
    const namaGuru = stripHtml(userName || 'Nama Guru');
    const nipGuru = stripHtml(userNip || '-') || '-';
    const namaMapel = stripHtml(subject || '-') || '-';
    const namaKelas = stripHtml(kelas || '-') || '-';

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
      children: [new TextRun({ text: 'SOAL UJIAN PSAJ', bold: true, size: 28, font: 'Arial' })],
    }));

    children.push(new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { before: 0, after: 220 },
      children: [
        new TextRun({ text: 'SMA NEGERI 1 SUMBERASIH', bold: true, size: 24, font: 'Arial' }),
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
              children: [new Paragraph({ children: [new TextRun({ text: label, font: 'Arial', size: 22 })] })],
            }),
            new TableCell({
              borders: borderNone,
              width: { size: 220, type: WidthType.DXA },
              children: [new Paragraph({ children: [new TextRun({ text: ':', font: 'Arial', size: 22 })] })],
            }),
            new TableCell({
              borders: borderNone,
              width: { size: CONTENT_W - 2420, type: WidthType.DXA },
              children: [new Paragraph({ children: [new TextRun({ text: value || '-', font: 'Arial', size: 22 })] })],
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
        children: [new TextRun({ text: TYPE_LABELS[tipe], bold: true, color: '1F3864', size: 22, font: 'Arial' })],
      }));

      for (const q of soalList) {
        globalNo++;
        children.push(new Paragraph({
          spacing: { before: 160, after: 60 },
          indent:  { left: 480, hanging: 360 },
          children: [
            new TextRun({ text: `${globalNo}. `, bold: true, font: 'Arial', size: 22 }),
            new TextRun({ text: stripHtml(q.content), font: 'Arial', size: 22 }),
          ],
        }));

        const opts = Array.isArray(q.options) ? q.options as string[] : [];

        if (tipe === 'PG' || tipe === 'PG_KOMPLEKS') {
          renderOptions(opts, tipe, q.correct_answer).forEach(p => children.push(p));
        } else if (tipe === 'BS') {
          renderBS(opts, q.correct_answer).forEach(p => children.push(p));
        } else if (tipe === 'JODOH') {
          const pairs = Array.isArray(q.options) ? q.options as Array<{ q: string; a: string }> : [];
          if (pairs.length > 0) { children.push(emptyPara(60)); children.push(renderJodoh(pairs)); children.push(emptyPara(60)); }
        } else if (tipe === 'Esai') {
          children.push(new Paragraph({
            spacing: { before: 80, after: 40 }, indent: { left: 360 },
            children: [new TextRun({ text: 'Jawaban: ', italics: true, color: '888888', size: 20, font: 'Arial' })],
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

    children.push(new Table({
      width: { size: CONTENT_W, type: WidthType.DXA },
      columnWidths: [Math.floor(CONTENT_W*0.58), Math.floor(CONTENT_W*0.42)],
      rows: [new TableRow({ children: [
        new TableCell({ borders: borderNone, width: { size: Math.floor(CONTENT_W*0.58), type: WidthType.DXA }, children: [new Paragraph({ children: [new TextRun('')] })] }),
        new TableCell({ borders: borderNone, width: { size: Math.floor(CONTENT_W*0.42), type: WidthType.DXA }, children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: tglStr, font: 'Arial', size: 22 })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60 }, children: [new TextRun({ text: 'Guru Mata Pelajaran,', font: 'Arial', size: 22 })] }),
          new Paragraph({ spacing: { before: 420 }, children: [new TextRun('')] }),
          new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: `[${namaGuru}]`, bold: true, font: 'Arial', size: 22 })],
                  }),
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: `[${nipGuru}]`, font: 'Arial', size: 22 })],
                  }),
        ]}),
      ]})]
    }));

    // BUILD DOCUMENT
    const doc = new Document({
      styles: { default: { document: { run: { font: 'Arial', size: 22 } } } },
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
    const filename  = `soal_psaj_${safeKegiatan}_${safeMapel}${safeKelas}.docx`;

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
