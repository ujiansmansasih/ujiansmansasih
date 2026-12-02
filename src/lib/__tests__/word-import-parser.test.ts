import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildQuestion,
  htmlToImportLines,
  parseQuestionBlocks,
  splitKunciAndInlinePoint,
  splitPoinAndInlineKunci,
} from '../word-import-parser';

describe('word-import-parser', () => {
  it('preserves newlines without inserting <br> tags in imported question content', () => {
    const lines = [
      '1 - PG',
      'Baris pertama soal',
      'Baris kedua soal',
      'A. Pilihan A',
      'B. Pilihan B',
      'C. Pilihan C',
      'D. Pilihan D',
      'E. Pilihan E',
      'Kunci: B',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 1);

    const built = buildQuestion(blocks[0], 'Matematika', 'X-1');
    assert.ok(built.data);
    assert.equal(built.data.content, 'Baris pertama soal\nBaris kedua soal');
    assert.equal(built.data.content.includes('<br>'), false);
  });

  it('parses inline Poin on the same line as Kunci (e.g. "Kunci: E, Poin: 3")', () => {
    const lines = [
      '1 - PG',
      'Ibu kota Indonesia adalah ...',
      'A. Bandung',
      'B. Surabaya',
      'C. Medan',
      'D. Makassar',
      'E. Jakarta',
      'Kunci: E, Poin: 3',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 1);

    const built = buildQuestion(blocks[0], 'IPS', 'X-1');
    assert.ok(built.data);
    assert.equal(built.data.correct_answer, 'E');
    assert.equal(built.data.point, 3);
    assert.equal(built.warning, undefined);
  });

  it('parses inline Poin for PG_KOMPLEKS, BS, and JODOH without corrupting Kunci', () => {
    const lines = [
      '1 - KOMPLEKS',
      'Pilih bilangan prima',
      'A. 2',
      'B. 4',
      'C. 5',
      'D. 7',
      'E. 9',
      'Kunci: A, C, D, Poin: 2',
      '2 - BS',
      'Tentukan benar/salah',
      'A. Bumi bulat',
      'B. Air mendidih pada 10C',
      'Kunci: A-Benar; B-Salah, Poin: 2,5',
      '3 - JODOH',
      'Pasangkan negara',
      'A. Indonesia',
      'B. Jepang',
      'a. Tokyo',
      'b. Jakarta',
      'Kunci: A-b; B-a; Poin: 4',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 3);

    const pgk = buildQuestion(blocks[0], 'Matematika', 'X-1');
    assert.equal(pgk.data?.correct_answer, 'A, C, D');
    assert.equal(pgk.data?.point, 2);

    const bs = buildQuestion(blocks[1], 'IPA', 'X-1');
    assert.equal(bs.data?.correct_answer, JSON.stringify({ '0': 'Benar', '1': 'Salah' }));
    assert.equal(bs.data?.point, 2.5);

    const jodoh = buildQuestion(blocks[2], 'IPS', 'X-1');
    assert.equal(jodoh.data?.correct_answer, 'Auto-Check');
    assert.equal(jodoh.data?.point, 4);
  });

  it('parses reversed order ("Poin: 3, Kunci: E") and separate lines', () => {
    const lines = [
      '1 - PG',
      'Pertanyaan 1',
      'A. 1',
      'B. 2',
      'C. 3',
      'D. 4',
      'E. 5',
      'Poin: 3, Kunci: E',
      '2 - PG',
      'Pertanyaan 2',
      'A. 1',
      'B. 2',
      'C. 3',
      'D. 4',
      'E. 5',
      'Kunci: D',
      'Poin: 5',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 2);

    const q1 = buildQuestion(blocks[0], 'Matematika', 'X-1');
    assert.equal(q1.data?.correct_answer, 'E');
    assert.equal(q1.data?.point, 3);

    const q2 = buildQuestion(blocks[1], 'Matematika', 'X-1');
    assert.equal(q2.data?.correct_answer, 'D');
    assert.equal(q2.data?.point, 5);
  });

  it('handles edge cases in splitKunciAndInlinePoint and splitPoinAndInlineKunci', () => {
    assert.deepEqual(splitKunciAndInlinePoint('E Poin: 3'), { kunci: 'E', point: 3 });
    assert.deepEqual(splitKunciAndInlinePoint('E | Nilai: 4'), { kunci: 'E', point: 4 });
    assert.deepEqual(splitKunciAndInlinePoint('Poin: 3'), { kunci: '', point: 3 });
    assert.deepEqual(splitPoinAndInlineKunci('3, Kunci: E'), { point: 3, kunci: 'E' });
  });

  it('extracts embedded images from mammoth HTML while preserving question text and math < >', () => {
    const html = [
      '<p><strong>1 - PG</strong></p>',
      '<p>Perhatikan gambar berikut dan nilai x &lt; 5 &amp; y &gt; 2:</p>',
      '<p><img src="[[EMBEDDED_IMAGE:0]]" /></p>',
      '<p>Tentukan hasil akhirnya.</p>',
      '<p>A. 1</p>',
      '<p>B. 2</p>',
      '<p>C. 3</p>',
      '<p>D. 4</p>',
      '<p>E. 5</p>',
      '<p>Kunci: E, Poin: 3</p>',
    ].join('');

    const lines = htmlToImportLines(html);
    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 1);

    const built = buildQuestion(blocks[0], 'Matematika', 'X-1');
    assert.ok(built.data);
    assert.equal(built.data.image_url, '[[EMBEDDED_IMAGE:0]]');
    assert.equal(
      built.data.content,
      'Perhatikan gambar berikut dan nilai x < 5 & y > 2:\nTentukan hasil akhirnya.',
    );
    assert.equal(built.data.correct_answer, 'E');
    assert.equal(built.data.point, 3);
  });

  it('does not misclassify PG questions containing math variables like "a = 5" or "A dan B" as JODOH', () => {
    const lines = [
      '1.',
      'Diketahui persamaan:',
      'a = 5',
      'A dan B adalah bilangan bulat.',
      'A. 1',
      'B. 2',
      'C. 3',
      'D. 4',
      'E. 5',
      'Kunci: E',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].tipe, 'PG');

    const built = buildQuestion(blocks[0], 'Matematika', 'X-1');
    assert.ok(built.data);
    assert.equal(built.data.type, 'PG');
    assert.equal(built.data.correct_answer, 'E');
  });

  it('supports extended type aliases in question headers and image-only questions', () => {
    const lines = [
      '1 - PILIHAN GANDA',
      'Gambar: [[EMBEDDED_IMAGE:0]]',
      'A. 1',
      'B. 2',
      'C. 3',
      'D. 4',
      'E. 5',
      'Kunci: A',
      '2 - ESSAY',
      'Jelaskan gambar di atas.',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].tipe, 'PG');
    assert.equal(blocks[0].imageUrl, '[[EMBEDDED_IMAGE:0]]');
    assert.equal(blocks[1].tipe, 'Esai');
  });

  it('does not swallow question sentences starting with Nilai, Jenis, Tipe, Gambar, or Kunci without delimiter', () => {
    const lines = [
      '1 - PG',
      'Nilai positif masyarakat desa yang ada dapat mempercepat pembangunan adalah ....',
      'A. modal sosial',
      'B. modal ekonomi',
      'C. nilai budaya',
      'D. kelembagaan sosial',
      'E. kedisiplinan',
      'Kunci: A, Poin: 3',
      '2 - PG',
      'Gambar di atas menunjukkan pola pemukiman ....',
      'A. memanjang',
      'B. memusat',
      'C. menyebar',
      'D. melingkar',
      'E. radial',
      'Kunci: B, Poin: 3',
    ];

    const blocks = parseQuestionBlocks(lines);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].content, 'Nilai positif masyarakat desa yang ada dapat mempercepat pembangunan adalah ....');
    assert.equal(blocks[0].point, 3);
    assert.equal(blocks[1].content, 'Gambar di atas menunjukkan pola pemukiman ....');
    assert.equal(blocks[1].imageUrl, '');
  });
});
