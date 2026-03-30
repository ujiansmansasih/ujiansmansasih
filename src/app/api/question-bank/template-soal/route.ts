// src/app/api/question-bank/template-soal/route.ts
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, BorderStyle } = await import('docx');

    const PAGE_W = 11906; // A4 portrait
    const PAGE_H = 16838;
    const MARGIN = 1134; // 2 cm

    const borderDark = { style: BorderStyle.SINGLE, size: 8, color: '334155' };
    const borderSoft = { style: BorderStyle.SINGLE, size: 6, color: '94A3B8' };

    const line = (text: string, bold = false) =>
      new Paragraph({
        spacing: { before: 20, after: 20 },
        children: [new TextRun({ text, bold, font: 'Calibri', size: 22 })],
      });

    const divider = () =>
      new Paragraph({
        spacing: { before: 140, after: 140 },
        border: { bottom: borderSoft },
        children: [new TextRun({ text: '', font: 'Calibri', size: 22 })],
      });

    const typeHeader = (text: string) =>
      new Paragraph({
        spacing: { before: 160, after: 80 },
        border: { top: borderDark, bottom: borderDark },
        children: [new TextRun({ text, bold: true, font: 'Calibri', size: 24 })],
      });

    const children = [
      new Paragraph({
        heading: HeadingLevel.TITLE,
        children: [new TextRun({ text: 'Template Soal Ujian Smansasih', bold: true, font: 'Calibri', size: 34 })],
      }),
      line('PANDUAN SINGKATAN', true),
      line('1. Setiap butir diawali: SOAL NOMOR 1, SOAL NOMOR 2, dan seterusnya.'),
      line('2. Tidak perlu menulis Tipe, Soal, dan Gambar pada butir karena sudah dipisah per header tipe soal.'),
      line('3. Poin dan kunci jawaban dilengkapi manual di menu Bank Soal setelah impor.'),
      line('4. Contoh PG: SOAL NOMOR 1 | [isi pertanyaan] | A. ... | B. ... | C. ... | D. ... | E. ...'),
      line('5. Contoh PG_KOMPLEKS: SOAL NOMOR 1 | [isi pertanyaan] | A. ... | B. ... | C. ... | D. ... | E. ...'),
      line('6. Contoh BS: SOAL NOMOR 1 | [isi pertanyaan] | A. ... | B. ... | C. ...'),
      line('7. Contoh JODOH: SOAL NOMOR 1 | [isi pertanyaan] | A. ... B. ... C. ... | a. ... b. ... c. ...'),
      line('8. Contoh Esai: SOAL NOMOR 1 | [isi pertanyaan esai]'),
      divider(),

      typeHeader('TIPE SOAL: PILIHAN GANDA (PG)'),
      line('SOAL NOMOR 1', true),
      line('[Tulis pertanyaan di sini]'),
      line('A. [Pilihan A]'),
      line('B. [Pilihan B]'),
      line('C. [Pilihan C]'),
      line('D. [Pilihan D]'),
      line('E. [Pilihan E]'),
      divider(),

      typeHeader('TIPE SOAL: PILIHAN GANDA KOMPLEKS (PG_KOMPLEKS)'),
      line('SOAL NOMOR 1', true),
      line('[Tulis pertanyaan di sini]'),
      line('A. [Pilihan A]'),
      line('B. [Pilihan B]'),
      line('C. [Pilihan C]'),
      line('D. [Pilihan D]'),
      line('E. [Pilihan E]'),
      divider(),

      typeHeader('TIPE SOAL: BENAR / SALAH (BS)'),
      line('SOAL NOMOR 1', true),
      line('[Tulis pertanyaan di sini]'),
      line('A. [Pernyataan A]'),
      line('B. [Pernyataan B]'),
      line('C. [Pernyataan C]'),
      divider(),

      typeHeader('TIPE SOAL: MENJODOHKAN (JODOH)'),
      line('SOAL NOMOR 1', true),
      line('[Tulis pertanyaan di sini]'),
      line('A. [Pernyataan A]'),
      line('B. [Pernyataan B]'),
      line('C. [Pernyataan C]'),
      line('a. [Pasangan a]'),
      line('b. [Pasangan b]'),
      line('c. [Pasangan c]'),
      divider(),

      typeHeader('TIPE SOAL: ESAI'),
      line('SOAL NOMOR 1', true),
      line('[Tulis pertanyaan esai di sini]'),
    ];

    const doc = new Document({
      sections: [
        {
          properties: {
            page: {
              size: { width: PAGE_W, height: PAGE_H },
              margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN },
            },
          },
          children,
        },
      ],
    });

    const buffer = await Packer.toBuffer(doc);
    const bytes = new Uint8Array(buffer);

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': 'attachment; filename="template_soal_universal.docx"',
        'Content-Length': String(bytes.byteLength),
      },
    });
  } catch (err) {
    console.error('[template-soal]', err);
    return NextResponse.json(
      { success: false, message: `Gagal membuat template soal: ${String(err)}` },
      { status: 500 },
    );
  }
}
