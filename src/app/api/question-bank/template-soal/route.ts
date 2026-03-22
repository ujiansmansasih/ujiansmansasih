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
        children: [new TextRun({ text: 'Template Soal AKM Universal', bold: true, font: 'Calibri', size: 34 })],
      }),
      line('PANDUAN SINGKAT', true),
      line('1. Setiap soal wajib diawali: SOAL 1, SOAL 2, SOAL 3, dan seterusnya.'),
      line('2. Field wajib tiap soal: Tipe, Poin, Soal, Kunci.'),
      line('3. Tipe didukung: PG, PG_KOMPLEKS, BS, JODOH, Esai.'),
      line('4. PG dan PG_KOMPLEKS wajib 5 opsi jawaban: A, B, C, D, E.'),
      line('5. BS gunakan format kunci: A:Benar, B:Salah, C:Benar.'),
      line('6. JODOH gunakan pasangan kunci: A:a, B:b, C:c, dst.'),
      line('7. Field Gambar tidak dipakai di template ini (gambar diatur di aplikasi setelah impor).'),
      divider(),

      typeHeader('TIPE SOAL: PILIHAN GANDA (PG)'),
      line('SOAL 1', true),
      line('Tipe: PG'),
      line('Poin: 5'),
      line('Soal: Ibu kota Indonesia adalah ....'),
      line('A. Jakarta'),
      line('B. Surabaya'),
      line('C. Bandung'),
      line('D. Medan'),
      line('E. Semarang'),
      line('Kunci: A'),
      divider(),

      typeHeader('TIPE SOAL: PILIHAN GANDA KOMPLEKS (PG_KOMPLEKS)'),
      line('SOAL 2', true),
      line('Tipe: PG_KOMPLEKS'),
      line('Poin: 10'),
      line('Soal: Pilih pernyataan yang benar tentang bilangan prima.'),
      line('A. 2 adalah bilangan prima'),
      line('B. 4 adalah bilangan prima'),
      line('C. 5 adalah bilangan prima'),
      line('D. 9 adalah bilangan prima'),
      line('E. 11 adalah bilangan prima'),
      line('Kunci: A,C,E'),
      divider(),

      typeHeader('TIPE SOAL: BENAR / SALAH (BS)'),
      line('SOAL 3', true),
      line('Tipe: BS'),
      line('Poin: 5'),
      line('Soal: Tentukan benar atau salah pada pernyataan berikut.'),
      line('A. Matahari terbit dari timur'),
      line('B. Air membeku pada 100 derajat Celsius'),
      line('C. Indonesia berada di Asia Tenggara'),
      line('Kunci: A:Benar, B:Salah, C:Benar'),
      divider(),

      typeHeader('TIPE SOAL: MENJODOHKAN (JODOH)'),
      line('SOAL 4', true),
      line('Tipe: JODOH'),
      line('Poin: 10'),
      line('Soal: Jodohkan negara dengan ibu kotanya.'),
      line('A. Indonesia'),
      line('B. Jepang'),
      line('C. Thailand'),
      line('a. Jakarta'),
      line('b. Tokyo'),
      line('c. Bangkok'),
      line('Kunci: A:a, B:b, C:c'),
      divider(),

      typeHeader('TIPE SOAL: ESAI'),
      line('SOAL 5', true),
      line('Tipe: Esai'),
      line('Poin: 15'),
      line('Soal: Jelaskan dampak positif gotong royong di lingkungan sekolah.'),
      line('Kunci: Jawaban sesuai rubrik penilaian guru.'),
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
