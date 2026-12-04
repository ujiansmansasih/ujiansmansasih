import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Question } from '../../types';
import {
  buildDisplayScoreItems,
  isExamViolationLogRow,
  scaleScoreValue,
  type ScoreAnalysisItem,
} from '../exam-analysis-utils';
import { encodeExamLog } from '../exam-log';
import {
  calculateScore,
  calculateScoreWithManualEssays,
  evaluateQuestionScore,
  getEffectiveEssayMaxPoint,
} from '../scoring';

function makeScoreItem(
  overrides: Partial<ScoreAnalysisItem> & Pick<ScoreAnalysisItem, 'userId' | 'nama' | 'kelas'>
): ScoreAnalysisItem {
  return {
    jumlahUjian: 2,
    avgScore: 77,
    minScore: 57,
    maxScore: 97,
    predikat: 'C',
    curangCount: 0,
    completedOnly: {
      jumlahUjian: 2,
      avgScore: 77,
      minScore: 57,
      maxScore: 97,
      predikat: 'C',
    },
    ...overrides,
  };
}

function makeQuestion(overrides: Partial<Question> & Pick<Question, 'question_id' | 'type'>): Question {
  return {
    exam_id: 'EXM-ESSAY-1',
    content: '<p>Soal</p>',
    options: [],
    correct_answer: '',
    is_required: true,
    point: 10,
    ...overrides,
  };
}

describe('exam analysis scaling & curang filter', () => {
  const sampleItems: ScoreAnalysisItem[] = [
    makeScoreItem({
      userId: 'S1',
      nama: 'Andi',
      kelas: 'X-A',
      jumlahUjian: 2,
      avgScore: 77,
      minScore: 57,
      maxScore: 97,
      predikat: 'C',
      curangCount: 0,
      completedOnly: {
        jumlahUjian: 2,
        avgScore: 77,
        minScore: 57,
        maxScore: 97,
        predikat: 'C',
      },
    }),
    makeScoreItem({
      userId: 'S2',
      nama: 'Budi',
      kelas: 'X-A',
      jumlahUjian: 3,
      avgScore: 51.33,
      minScore: 0,
      maxScore: 97,
      predikat: 'D',
      curangCount: 1,
      completedOnly: {
        jumlahUjian: 2,
        avgScore: 77,
        minScore: 57,
        maxScore: 97,
        predikat: 'C',
      },
    }),
    makeScoreItem({
      userId: 'S3',
      nama: 'Citra',
      kelas: 'X-B',
      jumlahUjian: 0,
      avgScore: null,
      minScore: null,
      maxScore: null,
      predikat: '-',
      curangCount: 0,
      completedOnly: {
        jumlahUjian: 0,
        avgScore: null,
        minScore: null,
        maxScore: null,
        predikat: '-',
      },
    }),
  ];

  it('keeps raw scores unchanged in raw mode and exposes cohort bounds', () => {
    const res = buildDisplayScoreItems(sampleItems, {
      includeCurang: true,
      scale: { mode: 'raw', targetMin: 0, targetMax: 100 },
    });

    assert.deepEqual(res.bounds, { actualMin: 0, actualMax: 97 });
    assert.equal(res.items[0].minScore, 57);
    assert.equal(res.items[0].maxScore, 97);
    assert.equal(res.items[1].minScore, 0);
    assert.equal(res.items[1].maxScore, 97);
    assert.equal(res.items[2].avgScore, null);
  });

  it('scales proportionally to target max 100 while preserving 0 -> 0', () => {
    const res = buildDisplayScoreItems(sampleItems, {
      includeCurang: true,
      scale: { mode: 'proportional', targetMin: 0, targetMax: 100 },
    });

    assert.deepEqual(res.bounds, { actualMin: 0, actualMax: 97 });
    assert.equal(res.items[0].maxScore, 100);
    assert.equal(res.items[0].minScore, 58.76);
    assert.equal(res.items[0].rawMaxScore, 97);
    assert.equal(res.items[1].minScore, 0);
    assert.equal(res.items[1].maxScore, 100);
    assert.equal(res.items[0].predikat, 'C'); // 77/97*100 = 79.38 -> C
  });

  it('excludes Curang scores when includeCurang is false and scales linear min-max cleanly', () => {
    const res = buildDisplayScoreItems(sampleItems, {
      includeCurang: false,
      scale: { mode: 'linear', targetMin: 75, targetMax: 100 },
    });

    assert.deepEqual(res.bounds, { actualMin: 57, actualMax: 97 });
    assert.equal(res.items[1].jumlahUjian, 2);
    assert.equal(res.items[1].minScore, 75);
    assert.equal(res.items[1].maxScore, 100);
    assert.equal(res.items[1].avgScore, 87.5);
    assert.equal(res.items[1].predikat, 'B');
  });

  it('handles degenerate bounds (all 0 or constant scores) without NaN or >100', () => {
    assert.equal(
      scaleScoreValue(0, { actualMin: 0, actualMax: 0 }, { mode: 'proportional', targetMin: 0, targetMax: 100 }),
      0
    );
    assert.equal(
      scaleScoreValue(80, { actualMin: 80, actualMax: 80 }, { mode: 'linear', targetMin: 75, targetMax: 100 }),
      80
    );
  });
});

describe('manual essay scoring with zero-point questions', () => {
  it('uses fallback max 10 for zero-point essays without altering automatic calculateScore', () => {
    const qPg = makeQuestion({
      question_id: 'Q1',
      type: 'PG',
      options: ['A', 'B'],
      correct_answer: 'A',
      point: 100,
    });
    const qEssayZero = makeQuestion({
      question_id: 'Q2',
      type: 'Esai',
      point: 0,
    });

    assert.equal(getEffectiveEssayMaxPoint(0), 10);
    assert.equal(getEffectiveEssayMaxPoint(25), 25);

    const unscored = calculateScoreWithManualEssays([qPg, qEssayZero], {
      Q1: 'A',
      Q2: 'Jawaban siswa',
    });
    assert.equal(unscored.hasScoredEssay, false);
    assert.equal(unscored.score, 100);

    const fullEssay = calculateScoreWithManualEssays([qPg, qEssayZero], {
      Q1: 'A',
      Q2: 'Jawaban siswa',
      __essay_score__Q2: 10,
    });
    assert.equal(fullEssay.hasScoredEssay, true);
    assert.equal(fullEssay.esaiManualPoin, 10);
    assert.equal(fullEssay.esaiMaxPoin, 10);
    assert.equal(fullEssay.score, 100);

    const partialEssay = calculateScoreWithManualEssays([qPg, qEssayZero], {
      Q1: 'A',
      Q2: 'Jawaban siswa',
      __essay_score__Q2: 5,
    });
    assert.equal(partialEssay.score, 95); // (100 + 5) / 110 * 100 = 95.45 -> 95

    // Item-analysis / evaluateQuestionScore konsisten ketika __essay_score__ tersimpan
    const evaluated = evaluateQuestionScore(qEssayZero, 'Jawaban siswa', {
      __essay_score__Q2: 10,
    });
    assert.equal(evaluated.isEvaluated, true);
    assert.equal(evaluated.maxPoints, 10);
    assert.equal(evaluated.earnedPoints, 10);
    assert.equal(evaluated.isFullCorrect, true);

    // calculateScore untuk ujian langsung tetap mengabaikan soal esai
    const autoOnly = calculateScore([qPg, qEssayZero], {
      Q1: 'A',
      Q2: 'Jawaban siswa',
      __essay_score__Q2: 0,
    });
    assert.equal(autoOnly.score, 100);
    assert.equal(autoOnly.maxPoints, 100);
  });
});

describe('isExamViolationLogRow classification', () => {
  it('recognizes structured and legacy violation logs while excluding non-violation logs', () => {
    assert.equal(
      isExamViolationLogRow({
        violation_count: 1,
        details: encodeExamLog({ eventType: 'VIOLATION_TAB_SWITCH', message: 'Pindah tab' }),
      }),
      true
    );
    assert.equal(
      isExamViolationLogRow({
        violation_count: 1,
        details: 'Pelanggaran ke-1: keluar layar penuh',
      }),
      true
    );
    assert.equal(
      isExamViolationLogRow({
        violation_count: 1,
        details: encodeExamLog({ eventType: 'MONITOR_RESET', message: 'Di-reset admin' }),
      }),
      false
    );
    assert.equal(
      isExamViolationLogRow({
        violation_count: 0,
        details: encodeExamLog({ eventType: 'VIOLATION_OTHER', message: 'Count nol' }),
      }),
      false
    );
  });
});
