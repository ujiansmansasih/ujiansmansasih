// src/app/api/question-bank/template-soal/route.ts
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');

    const guideLines = [
      'PANDUAN SINGKAT IMPOR SOAL',
      '1. Setiap soal wajib diawali: SOAL 1, SOAL 2, SOAL 3, dan seterusnya.',
      '2. Field wajib: Tipe, Poin, Soal.',
      '3. Field opsional: Gambar (isi URL gambar).',
      '4. Tipe yang didukung: PG, PG_KOMPLEKS, BS, JODOH, Esai.',
      '5. Untuk PG/PG_KOMPLEKS/BS gunakan opsi huruf besar: A. B. C. D. E.',
      '6. Untuk JODOH gunakan pertanyaan huruf besar (A. B. C.) dan jawaban huruf kecil (a. b. c.).',
      '7. Kunci PG: huruf (contoh: A).',
      '8. Kunci PG_KOMPLEKS: beberapa huruf dipisah koma (contoh: A,C).',
      '9. Kunci BS: format pasangan (contoh: A:Benar, B:Salah).',
      '10. Kunci JODOH: format pasangan (contoh: A:a, B:b).',
      '',
      'Gunakan format berikut untuk setiap soal:',
      '',
    ];

    const templateLines = [
      'SOAL 1',
      'Tipe: PG',
      'Poin: 5',
      'Soal: Ibu kota Indonesia adalah ....',
      'A. Jakarta',
      'B. Surabaya',
      'C. Bandung',
      'D. Medan',
      'Kunci: A',
      'Gambar:',
      '',
      'SOAL 2',
      'Tipe: PG_KOMPLEKS',
      'Poin: 10',
      'Soal: Pilih pernyataan yang benar tentang bilangan prima.',
      'A. 2 adalah bilangan prima',
      'B. 4 adalah bilangan prima',
      'C. 5 adalah bilangan prima',
      'D. 9 adalah bilangan prima',
      'Kunci: A,C',
      'Gambar:',
      '',
      'SOAL 3',
      'Tipe: BS',
      'Poin: 5',
      'Soal: Tentukan benar atau salah pada pernyataan berikut.',
      'A. Matahari terbit dari timur',
      'B. Air membeku pada 100 derajat Celsius',
      'C. Indonesia berada di Asia Tenggara',
      'Kunci: A:Benar, B:Salah, C:Benar',
      'Gambar:',
      '',
      'SOAL 4',
      'Tipe: JODOH',
      'Poin: 10',
      'Soal: Jodohkan ibu kota dengan negaranya.',
      'A. Indonesia',
      'B. Jepang',
      'C. Thailand',
      'a. Jakarta',
      'b. Tokyo',
      'c. Bangkok',
      'Kunci: A:a, B:b, C:c',
      'Gambar:',
      '',
      'SOAL 5',
      'Tipe: Esai',
      'Poin: 15',
      'Soal: Jelaskan dampak positif gotong royong di lingkungan sekolah.',
      'Kunci: Jawaban sesuai rubrik penilaian guru.',
      'Gambar:',
    ];

    const children = [
      new Paragraph({
        heading: HeadingLevel.TITLE,
        children: [new TextRun({ text: 'Template Soal Universal', bold: true, font: 'Calibri', size: 34 })],
      }),
      new Paragraph({ children: [new TextRun({ text: '' })] }),
      ...guideLines.map((line) =>
        new Paragraph({
          children: [new TextRun({ text: line, font: 'Calibri', size: 22 })],
        }),
      ),
      ...templateLines.map((line) =>
        new Paragraph({
          children: [new TextRun({ text: line, font: 'Calibri', size: 22 })],
        }),
      ),
    ];

    const doc = new Document({
      sections: [{ children }],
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
