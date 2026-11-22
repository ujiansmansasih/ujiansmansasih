import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Question } from '../../types';
import { calculateScore, evaluateQuestionScore } from '../scoring';
import { computeItemAnalysis, type StudentExamResponse } from '../item-analysis';

function makeQuestion(overrides: Partial<Question> & Pick<Question, 'question_id' | 'type'>): Question {
  return {
    exam_id: 'EXM-TEST-1',
    content: '<p>Pertanyaan uji</p>',
    options: [],
    correct_answer: '',
    is_required: true,
    point: 10,
    ...overrides,
  };
}

describe('scoring & item-analysis consistency', () => {
  it('evaluates PG accurately whether key is option letter or option text, and matches distractor choices', () => {
    const qLetterKey = makeQuestion({
      question_id: 'Q-PG-LETTER',
      type: 'PG',
      options: ['Bandung', 'Surabaya', 'Jakarta', 'Medan', 'Makassar'],
      correct_answer: 'C',
      point: 10,
    });

    const qTextKey = makeQuestion({
      question_id: 'Q-PG-TEXT',
      type: 'PG',
      options: ['10', '20', '<p>25</p>', '50', '55'],
      correct_answer: '25',
      point: 10,
    });

    // Edge case: opsi berisi huruf A/B/C/D dalam urutan acak, kunci 'A' menunjuk indeks 0 ('B')
    const qConflictingLetters = makeQuestion({
      question_id: 'Q-PG-CONF',
      type: 'PG',
      options: ['B', 'A', 'D', 'C', 'E'],
      correct_answer: 'A',
      point: 10,
    });

    const questions = [qLetterKey, qTextKey, qConflictingLetters];

    const s1Ans = {
      'Q-PG-LETTER': 'Jakarta', // siswa kirim teks opsi penuh (dari UI exam/page.tsx)
      'Q-PG-TEXT': '<p>25</p>',
      'Q-PG-CONF': 'B', // memilih indeks 0
    };
    const s2Ans = {
      'Q-PG-LETTER': 'C', // format huruf
      'Q-PG-TEXT': '25',
      'Q-PG-CONF': 'A', // memilih indeks 1 ('A'), padahal kunci menunjuk indeks 0 ('B')
    };
    const s3Ans = {
      'Q-PG-LETTER': 'Bandung',
      'Q-PG-TEXT': '10',
      'Q-PG-CONF': 'D',
    };

    const score1 = calculateScore(questions, s1Ans);
    const score2 = calculateScore(questions, s2Ans);
    const score3 = calculateScore(questions, s3Ans);

    assert.equal(score1.score, 100);
    assert.equal(score2.score, 67);
    assert.equal(score3.score, 0);

    const responses: StudentExamResponse[] = [
      { responseId: 'R1', userId: 'S1', nama: 'Andi', kelas: 'X-A', score: score1.score, answers: s1Ans },
      { responseId: 'R2', userId: 'S2', nama: 'Budi', kelas: 'X-A', score: score2.score, answers: s2Ans },
      { responseId: 'R3', userId: 'S3', nama: 'Cici', kelas: 'X-A', score: score3.score, answers: s3Ans },
    ];

    const analysis = computeItemAnalysis(questions, responses);
    assert.equal(analysis.items[0].correctCount, 2); // S1 + S2
    assert.equal(analysis.items[1].correctCount, 2); // S1 + S2
    assert.equal(analysis.items[2].correctCount, 1); // hanya S1

    // Cek Analisis Pengecoh untuk Q-PG-LETTER (kunci C = Jakarta)
    const distractorC = analysis.items[0].distractors.find((d) => d.optionKey === 'C');
    const distractorA = analysis.items[0].distractors.find((d) => d.optionKey === 'A');
    assert.ok(distractorC);
    assert.equal(distractorC.isCorrect, true);
    assert.equal(distractorC.totalSelected, 2);
    assert.ok(distractorA);
    assert.equal(distractorA.isCorrect, false);
    assert.equal(distractorA.totalSelected, 1);

    // Cek Analisis Pengecoh untuk Q-PG-TEXT (kunci text '25' pada opsi C)
    const textKeyDistractorC = analysis.items[1].distractors.find((d) => d.optionKey === 'C');
    assert.ok(textKeyDistractorC);
    assert.equal(textKeyDistractorC.isCorrect, true);
    assert.equal(textKeyDistractorC.totalSelected, 2);
  });

  it('evaluates PG_KOMPLEKS, BS, and JODOH identically across scoring and item-analysis', () => {
    const qPgKompleks = makeQuestion({
      question_id: 'Q-PGK',
      type: 'PG_KOMPLEKS',
      options: ['Bilangan Prima 2', 'Bilangan Prima 3', 'Bilangan Genap 4', 'Bilangan Prima 5', 'Bilangan 9'],
      correct_answer: 'A, B, D',
      point: 12,
    });

    const qBs = makeQuestion({
      question_id: 'Q-BS',
      type: 'BS',
      options: ['Air mendidih pada 100°C', 'Es lebih padat dari air cair', 'Bumi mengelilingi matahari'],
      correct_answer: JSON.stringify({ '0': 'Benar', '1': 'Salah', '2': 'Benar' }),
      point: 12,
    });

    const qJodoh = makeQuestion({
      question_id: 'Q-JODOH',
      type: 'JODOH',
      options: [
        { q: 'Jepang', a: 'Tokyo' },
        { q: 'Inggris', a: 'London' },
      ],
      correct_answer: 'Auto-Check',
      point: 10,
    });

    const questions = [qPgKompleks, qBs, qJodoh];

    const perfectAns = {
      'Q-PGK': ['Bilangan Prima 2', 'Bilangan Prima 3', 'Bilangan Prima 5'],
      'Q-BS': { '0': 'Sesuai', '1': 'Tidak Sesuai', '2': 'Benar' },
      'Q-JODOH': { Jepang: 'Tokyo', Inggris: 'London' },
    };

    const partialAns = {
      'Q-PGK': ['Bilangan Prima 2', 'Bilangan Prima 3'], // 2/3 benar, 0 salah
      'Q-BS': { '0': 'Benar', '1': 'Benar', '2': 'Benar' }, // 2/3 benar
      'Q-JODOH': { Jepang: 'Tokyo', Inggris: 'Tokyo' }, // 1/2 benar
    };

    const wrongAns = {
      'Q-PGK': ['Bilangan Prima 2', 'Bilangan Genap 4'], // ada salah -> 0
      'Q-BS': { '0': 'Salah', '1': 'Benar', '2': 'Salah' }, // 0/3 benar
      'Q-JODOH': { Jepang: 'London', Inggris: 'Tokyo' }, // 0/2 benar
    };

    const scorePerfect = calculateScore(questions, perfectAns);
    const scorePartial = calculateScore(questions, partialAns);
    const scoreWrong = calculateScore(questions, wrongAns);

    assert.equal(scorePerfect.score, 100);
    // Partial: PGK = 8/12, BS = 8/12, JODOH = 5/10 -> 21/34 = 61.76 -> 62
    assert.equal(scorePartial.totalPoints, 8 + 8 + 5);
    assert.equal(scorePartial.score, 62);
    assert.equal(scoreWrong.score, 0);

    const responses: StudentExamResponse[] = [
      { responseId: 'R1', userId: 'S1', nama: 'Andi', kelas: 'X-A', score: scorePerfect.score, answers: perfectAns },
      { responseId: 'R2', userId: 'S2', nama: 'Budi', kelas: 'X-A', score: scorePartial.score, answers: partialAns },
      { responseId: 'R3', userId: 'S3', nama: 'Cici', kelas: 'X-A', score: scoreWrong.score, answers: wrongAns },
    ];

    const analysis = computeItemAnalysis(questions, responses);

    // PGK ratios: 1 + 2/3 + 0 = 1.6667 -> P = 0.556, D = 1 - 0 = 1
    assert.equal(analysis.items[0].difficultyIndex, 0.556);
    assert.equal(analysis.items[0].discriminationIndex, 1);

    // BS ratios: 1 + 2/3 + 0 = 1.6667 -> P = 0.556, D = 1 - 0 = 1
    assert.equal(analysis.items[1].difficultyIndex, 0.556);
    assert.equal(analysis.items[1].discriminationIndex, 1);

    // JODOH ratios: 1 + 0.5 + 0 = 1.5 -> P = 0.5, D = 1 - 0 = 1
    assert.equal(analysis.items[2].difficultyIndex, 0.5);
    assert.equal(analysis.items[2].discriminationIndex, 1);
    assert.equal(analysis.items[2].correctCount, 1.5);
  });

  it('computes scale-consistent Cronbach Alpha (0 when total variance is 0, 1 when items perfectly covary)', () => {
    const questions = [
      makeQuestion({ question_id: 'Q1', type: 'PG', options: ['A', 'B'], correct_answer: 'A', point: 10 }),
      makeQuestion({ question_id: 'Q2', type: 'PG', options: ['A', 'B'], correct_answer: 'A', point: 10 }),
      makeQuestion({ question_id: 'Q3', type: 'PG', options: ['A', 'B'], correct_answer: 'A', point: 10 }),
      makeQuestion({ question_id: 'Q4', type: 'PG', options: ['A', 'B'], correct_answer: 'A', point: 10 }),
    ];

    // Kasus 1: Semua peserta menjawab benar berbeda sehingga skor total identik (50) -> alpha harus 0
    const zeroVarResponses: StudentExamResponse[] = [
      { responseId: 'R1', userId: 'S1', nama: 'S1', kelas: 'X', score: 50, answers: { Q1: 'A', Q2: 'A', Q3: 'B', Q4: 'B' } },
      { responseId: 'R2', userId: 'S2', nama: 'S2', kelas: 'X', score: 50, answers: { Q1: 'B', Q2: 'B', Q3: 'A', Q4: 'A' } },
    ];
    const zeroAnalysis = computeItemAnalysis(questions, zeroVarResponses);
    assert.equal(zeroAnalysis.cronbachAlpha, 0);

    // Kasus 2: Korelasi sempurna antar item (S1 benar semua, S2 salah semua) -> alpha = 1
    const perfectAlphaResponses: StudentExamResponse[] = [
      { responseId: 'R1', userId: 'S1', nama: 'S1', kelas: 'X', score: 100, answers: { Q1: 'A', Q2: 'A', Q3: 'A', Q4: 'A' } },
      { responseId: 'R2', userId: 'S2', nama: 'S2', kelas: 'X', score: 0, answers: { Q1: 'B', Q2: 'B', Q3: 'B', Q4: 'B' } },
    ];
    const perfectAnalysis = computeItemAnalysis(questions, perfectAlphaResponses);
    assert.equal(perfectAnalysis.cronbachAlpha, 1);
  });

  it('supports image-only options and keeps Esai excluded from auto calculateScore', () => {
    const imgOpt1 = '<img src="https://cdn.example.com/opt1.webp" alt="A">';
    const imgOpt2 = '<img src="https://cdn.example.com/opt2.webp" alt="B">';
    const qImg = makeQuestion({
      question_id: 'Q-IMG',
      type: 'PG',
      options: [imgOpt1, imgOpt2],
      correct_answer: 'A',
      point: 10,
    });
    const qEssay = makeQuestion({
      question_id: 'Q-ESSAY',
      type: 'Esai',
      point: 0,
    });

    const res = calculateScore([qImg, qEssay], { 'Q-IMG': imgOpt1, 'Q-ESSAY': 'Jawaban esai' });
    assert.equal(res.score, 100);
    assert.equal(res.maxPoints, 10);

    const essayEval = evaluateQuestionScore(qEssay, 'Jawaban esai');
    assert.equal(essayEval.isEvaluated, false);
  });
});
