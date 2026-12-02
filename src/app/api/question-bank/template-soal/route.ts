// src/app/api/question-bank/template-soal/route.ts
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');

    const PAGE_W = 11906; // A4 portrait
    const PAGE_H = 16838;
    const MARGIN = 1134; // 2 cm

    const line = (text: string, bold = false, size = 22) =>
      new Paragraph({
        spacing: { before: 18, after: 18 },
        children: [new TextRun({ text, bold, font: 'Calibri', size })],
      });

    const spacer = () =>
      new Paragraph({
        spacing: { before: 40, after: 40 },
        children: [new TextRun({ text: '', font: 'Calibri', size: 22 })],
      });

    const section = (text: string) =>
      new Paragraph({
        spacing: { before: 90, after: 50 },
        children: [new TextRun({ text, bold: true, font: 'Calibri', size: 24 })],
      });

    const children = [
      new Paragraph({
        heading: HeadingLevel.TITLE,
        children: [new TextRun({ text: 'Template Soal Word', bold: true, font: 'Calibri', size: 34 })],
      }),
      spacer(),

      section('FORMAT PALING AMAN'),
      line('1. Awali setiap soal dengan "1." "2.\u201D dst'),
      line('2. Tipe opsional: Tipe: PG / KOMPLEKS / BS / JODOH / ESAI. Jika kosong akan dideteksi otomatis.'),
      line('3. Khusus PG dan PG_KOMPLEKS (jenjang SMA): wajib isi 5 opsi A, B, C, D, E.'),
      line('4. Opsi boleh ditulis A. / A) / (A) / A: (huruf kecil juga tetap dibaca).'),
      line('5. Kunci dan poin opsional saat impor, bisa dilengkapi setelah tersimpan di Bank Soal.'),
      line('6. Contoh field tambahan: Kunci: B, Poin: 2 (bisa ditulis sebaris atau di baris terpisah).'),
      line('7. Gambar soal: tempel/sisipkan gambar langsung di bawah teks soal (atau tulis Gambar: <URL gambar>).'),
      spacer(),

      line('1 - PG', true),
      line('Ibu kota Indonesia adalah ...'),
      line('A. Bandung'),
      line('B. Jakarta'),
      line('C. Surabaya'),
      line('D. Malang'),
      line('E. Probolinggo'),
      line('Kunci: B, Poin: 2'),
      spacer(),

      line('2 \u2013 KOMPLEKS', true),
      line('Pilih semua bilangan prima berikut.'),
      line('A. 2'),
      line('B. 4'),
      line('C. 5'),
      line('D. 7'),
      line('E. 9'),
      line('Kunci: A, C, D'),
      spacer(),

      line('3 - BS', true),
      line('Tentukan benar atau salah setiap pernyataan berikut.'),
      line('A. Matahari terbit dari timur'),
      line('B. Air mendidih pada 50 derajat Celsius (tekanan normal)'),
      line('Kunci: A-Benar; B-Salah'),
      spacer(),

      line('4 - JODOH', true),
      line('Pasangkan negara dengan ibu kotanya.'),
      line('A. Indonesia'),
      line('B. Jepang'),
      line('a. Tokyo'),
      line('b. Jakarta'),
      line('Kunci: A-b; B-a'),
      spacer(),

      line('5 - ESAI', true),
      line('Jelaskan proses fotosintesis secara singkat.'),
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
