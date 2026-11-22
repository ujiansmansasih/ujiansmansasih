// src/lib/item-analysis.ts
// Enterprise Psychometric & Item Analysis Engine (Analisis Butir Soal)

import type { Question } from '@/types';
import {
  evaluateQuestionScore,
  normalizeQuestionType,
  parseQuestionOptions,
  resolveCorrectOptionIndices,
  resolveMultiCorrectOptionIndices,
  resolveStudentOptionIndices,
  stripOptionDisplayText,
  type QuestionEvaluation,
} from './scoring';

export interface DistractorStat {
  optionKey: string;
  optionText: string;
  isCorrect: boolean;
  totalSelected: number;
  pctTotal: number;
  upperSelected: number;
  pctUpper: number;
  lowerSelected: number;
  pctLower: number;
  isEffective: boolean; // Dipilih >= 5% dan lebih banyak/sama dipilih kelompok bawah
  statusMessage: string;
}

export interface ItemAnalysisResult {
  questionId: string;
  questionNumber: number;
  type: string;
  contentSnippet: string;
  point: number;
  totalParticipants: number;
  correctCount: number;
  incorrectCount: number;

  // Tingkat Kesukaran (P-value / Difficulty Index)
  difficultyIndex: number; // 0.0 - 1.0
  difficultyLabel: 'Mudah' | 'Sedang' | 'Sukar';
  difficultyColor: string;

  // Daya Pembeda (D-value / Discrimination Index)
  discriminationIndex: number; // -1.0 to 1.0
  discriminationLabel: 'Sangat Baik' | 'Baik' | 'Cukup' | 'Jelek / Ditolak';
  discriminationColor: string;
  discriminationBadgeBg: string;

  // Rekomendasi Status Butir Soal
  recommendation: 'Diterima' | 'Diterima dengan Perbaikan' | 'Direvisi Total' | 'Dibuang / Diganti';
  recommendationColor: string;

  // Analisis Pengecoh (Distractor Analysis)
  distractors: DistractorStat[];
}

export interface ExamPsychometricsSummary {
  totalParticipants: number;
  totalQuestions: number;
  meanScore: number;
  medianScore: number;
  maxScore: number;
  minScore: number;
  stdDev: number;
  cronbachAlpha: number;
  reliabilityLabel: 'Sangat Tinggi' | 'Tinggi' | 'Sedang' | 'Rendah';

  // Breakdown Kesukaran
  difficultySummary: {
    mudah: number;
    sedang: number;
    sukar: number;
  };

  // Breakdown Daya Beda
  discriminationSummary: {
    sangatBaik: number;
    baik: number;
    cukup: number;
    jelek: number;
  };

  // Items
  items: ItemAnalysisResult[];
}

export interface StudentExamResponse {
  responseId: string;
  userId: string;
  nama: string;
  kelas: string;
  score: number;
  answers: Record<string, unknown>;
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function computePopulationVariance(values: number[]): number {
  if (values.length === 0) return 0;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  return values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / values.length;
}

export function computeItemAnalysis(
  questions: Question[],
  responses: StudentExamResponse[]
): ExamPsychometricsSummary {
  const totalParticipants = responses.length;
  const totalQuestions = questions.length;

  if (totalParticipants === 0 || totalQuestions === 0) {
    return {
      totalParticipants: 0,
      totalQuestions: 0,
      meanScore: 0,
      medianScore: 0,
      maxScore: 0,
      minScore: 0,
      stdDev: 0,
      cronbachAlpha: 0,
      reliabilityLabel: 'Rendah',
      difficultySummary: { mudah: 0, sedang: 0, sukar: 0 },
      discriminationSummary: { sangatBaik: 0, baik: 0, cukup: 0, jelek: 0 },
      items: [],
    };
  }

  // 1. Hitung statistik skor peserta
  const sortedResponses = [...responses].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.userId || '').localeCompare(String(b.userId || ''));
  });
  const scores = sortedResponses.map((r) => r.score);
  const sumScore = scores.reduce((acc, v) => acc + v, 0);
  const meanScore = roundTo(sumScore / totalParticipants, 2);

  const mid = Math.floor(scores.length / 2);
  const medianScore =
    scores.length % 2 !== 0
      ? scores[mid]
      : roundTo((scores[mid - 1] + scores[mid]) / 2, 2);
  const maxScore = scores[0];
  const minScore = scores[scores.length - 1];

  const varianceScore = computePopulationVariance(scores);
  const stdDev = roundTo(Math.sqrt(varianceScore), 2);

  // 2. Kelompok Atas (Upper 27%) dan Kelompok Bawah (Lower 27%)
  const groupSize = Math.max(1, Math.round(totalParticipants * 0.27));
  const upperGroup = sortedResponses.slice(0, groupSize);
  const lowerGroup = sortedResponses.slice(Math.max(0, totalParticipants - groupSize));

  // 3. Evaluasi seluruh soal untuk semua peserta memakai engine scoring yang sama
  const items: ItemAnalysisResult[] = [];
  const itemScoreVectorsForAlpha: number[][] = [];

  let countMudah = 0;
  let countSedang = 0;
  let countSukar = 0;

  let countSangatBaik = 0;
  let countBaik = 0;
  let countCukup = 0;
  let countJelek = 0;

  questions.forEach((q, idx) => {
    const qid = q.question_id;
    const qType = normalizeQuestionType(q.type);

    const evalByResponse = new Map<StudentExamResponse, QuestionEvaluation>();
    let sumRatio = 0;
    let hasEvaluatedResponse = false;

    for (const r of sortedResponses) {
      const evaluation = evaluateQuestionScore(q, r.answers?.[qid], r.answers);
      evalByResponse.set(r, evaluation);
      sumRatio += evaluation.ratio;
      if (evaluation.isEvaluated) hasEvaluatedResponse = true;
    }

    // Jika butir soal ikut dinilai (semua non-Esai, atau Esai yang sudah memiliki kunci/nilai manual),
    // masukkan vektor skor poin item (dalam skala yang seragam dengan total skor mentah tes) ke Cronbach's Alpha.
    if (qType !== 'ESAI' || hasEvaluatedResponse) {
      itemScoreVectorsForAlpha.push(
        sortedResponses.map((r) => evalByResponse.get(r)?.earnedPoints ?? 0)
      );
    }

    const correctCount = roundTo(sumRatio, 1);
    const incorrectCount = Math.max(0, roundTo(totalParticipants - correctCount, 1));

    // Tingkat Kesukaran P = rata-rata rasio kebenaran seluruh peserta
    const P = roundTo(sumRatio / totalParticipants, 3);
    let difficultyLabel: 'Mudah' | 'Sedang' | 'Sukar' = 'Sedang';
    let difficultyColor = 'text-emerald-600 bg-emerald-50 border-emerald-200';

    if (P > 0.70) {
      difficultyLabel = 'Mudah';
      difficultyColor = 'text-sky-600 bg-sky-50 border-sky-200';
      countMudah += 1;
    } else if (P >= 0.30) {
      difficultyLabel = 'Sedang';
      difficultyColor = 'text-emerald-600 bg-emerald-50 border-emerald-200';
      countSedang += 1;
    } else {
      difficultyLabel = 'Sukar';
      difficultyColor = 'text-rose-600 bg-rose-50 border-rose-200';
      countSukar += 1;
    }

    // Daya Pembeda D = rata-rata rasio Kelompok Atas - rata-rata rasio Kelompok Bawah
    let upperSumRatio = 0;
    for (const r of upperGroup) {
      upperSumRatio += evalByResponse.get(r)?.ratio ?? 0;
    }

    let lowerSumRatio = 0;
    for (const r of lowerGroup) {
      lowerSumRatio += evalByResponse.get(r)?.ratio ?? 0;
    }

    const D = roundTo((upperSumRatio - lowerSumRatio) / groupSize, 3);

    let discriminationLabel: 'Sangat Baik' | 'Baik' | 'Cukup' | 'Jelek / Ditolak' = 'Baik';
    let discriminationColor = 'text-emerald-600';
    let discriminationBadgeBg = 'bg-emerald-50 text-emerald-700 border-emerald-200';

    if (D >= 0.40) {
      discriminationLabel = 'Sangat Baik';
      discriminationColor = 'text-emerald-600';
      discriminationBadgeBg = 'bg-emerald-50 text-emerald-700 border-emerald-200';
      countSangatBaik += 1;
    } else if (D >= 0.30) {
      discriminationLabel = 'Baik';
      discriminationColor = 'text-blue-600';
      discriminationBadgeBg = 'bg-blue-50 text-blue-700 border-blue-200';
      countBaik += 1;
    } else if (D >= 0.20) {
      discriminationLabel = 'Cukup';
      discriminationColor = 'text-amber-600';
      discriminationBadgeBg = 'bg-amber-50 text-amber-700 border-amber-200';
      countCukup += 1;
    } else {
      discriminationLabel = 'Jelek / Ditolak';
      discriminationColor = 'text-rose-600';
      discriminationBadgeBg = 'bg-rose-50 text-rose-700 border-rose-200';
      countJelek += 1;
    }

    // Rekomendasi
    let recommendation: 'Diterima' | 'Diterima dengan Perbaikan' | 'Direvisi Total' | 'Dibuang / Diganti' = 'Diterima';
    let recommendationColor = 'text-emerald-700 bg-emerald-100/70 border-emerald-300';

    if (D >= 0.30 && P >= 0.25 && P <= 0.75) {
      recommendation = 'Diterima';
      recommendationColor = 'text-emerald-700 bg-emerald-100/70 border-emerald-300';
    } else if (D >= 0.20 && D < 0.30) {
      recommendation = 'Diterima dengan Perbaikan';
      recommendationColor = 'text-blue-700 bg-blue-100/70 border-blue-300';
    } else if (D >= 0.10 && D < 0.20) {
      recommendation = 'Direvisi Total';
      recommendationColor = 'text-amber-700 bg-amber-100/70 border-amber-300';
    } else {
      recommendation = 'Dibuang / Diganti';
      recommendationColor = 'text-rose-700 bg-rose-100/70 border-rose-300';
    }

    // 4. Analisis Pengecoh (PG dan PG_KOMPLEKS)
    const normalizedOptions = parseQuestionOptions(q.options);
    const distractors: DistractorStat[] = [];

    if ((qType === 'PG' || qType === 'PG_KOMPLEKS') && normalizedOptions.length > 0) {
      const isMulti = qType === 'PG_KOMPLEKS';
      const correctIndices = new Set(
        isMulti
          ? resolveMultiCorrectOptionIndices(normalizedOptions, q.correct_answer)
          : resolveCorrectOptionIndices(normalizedOptions, q.correct_answer)
      );

      const totalCounts = new Array<number>(normalizedOptions.length).fill(0);
      const upperCounts = new Array<number>(normalizedOptions.length).fill(0);
      const lowerCounts = new Array<number>(normalizedOptions.length).fill(0);

      for (const r of sortedResponses) {
        const selected = evalByResponse.get(r)?.selectedOptionIndices
          ?? resolveStudentOptionIndices(normalizedOptions, r.answers?.[qid], isMulti);
        for (const optIdx of selected) {
          if (optIdx >= 0 && optIdx < totalCounts.length) totalCounts[optIdx] += 1;
        }
      }

      for (const r of upperGroup) {
        const selected = evalByResponse.get(r)?.selectedOptionIndices
          ?? resolveStudentOptionIndices(normalizedOptions, r.answers?.[qid], isMulti);
        for (const optIdx of selected) {
          if (optIdx >= 0 && optIdx < upperCounts.length) upperCounts[optIdx] += 1;
        }
      }

      for (const r of lowerGroup) {
        const selected = evalByResponse.get(r)?.selectedOptionIndices
          ?? resolveStudentOptionIndices(normalizedOptions, r.answers?.[qid], isMulti);
        for (const optIdx of selected) {
          if (optIdx >= 0 && optIdx < lowerCounts.length) lowerCounts[optIdx] += 1;
        }
      }

      normalizedOptions.forEach((opt, optIdx) => {
        const isKeyCorrect = correctIndices.has(optIdx);
        const selectedTotal = totalCounts[optIdx];
        const selectedUpper = upperCounts[optIdx];
        const selectedLower = lowerCounts[optIdx];

        const pctTotal = roundTo((selectedTotal / totalParticipants) * 100, 1);
        const pctUpper = roundTo((selectedUpper / groupSize) * 100, 1);
        const pctLower = roundTo((selectedLower / groupSize) * 100, 1);

        let isEffective = false;
        let statusMessage = '';

        if (isKeyCorrect) {
          isEffective = true;
          statusMessage = 'Kunci Jawaban';
        } else if (pctTotal >= 5.0 && selectedLower >= selectedUpper) {
          isEffective = true;
          statusMessage = 'Berfungsi Baik';
        } else if (pctTotal === 0) {
          isEffective = false;
          statusMessage = 'Tidak Berfungsi (0% Pemilih)';
        } else if (selectedUpper > selectedLower) {
          isEffective = false;
          statusMessage = 'Menyesatkan (Lebih banyak dipilih siswa pandai)';
        } else {
          isEffective = false;
          statusMessage = 'Kurang Efektif (< 5% Pemilih)';
        }

        distractors.push({
          optionKey: opt.key,
          optionText: stripOptionDisplayText(opt.rawText) || opt.key,
          isCorrect: isKeyCorrect,
          totalSelected: selectedTotal,
          pctTotal,
          upperSelected: selectedUpper,
          pctUpper,
          lowerSelected: selectedLower,
          pctLower,
          isEffective,
          statusMessage,
        });
      });
    }

    // Potong cuplikan soal agar ringkas di tabel
    const plainContent = (q.content || '')
      .replace(/<[^>]*>?/gm, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const contentSnippet = plainContent.length > 85 ? plainContent.substring(0, 85) + '...' : plainContent;

    items.push({
      questionId: qid,
      questionNumber: idx + 1,
      type: q.type,
      contentSnippet: contentSnippet || `Soal #${idx + 1}`,
      point: q.point || 1,
      totalParticipants,
      correctCount,
      incorrectCount,
      difficultyIndex: P,
      difficultyLabel,
      difficultyColor,
      discriminationIndex: D,
      discriminationLabel,
      discriminationColor,
      discriminationBadgeBg,
      recommendation,
      recommendationColor,
      distractors,
    });
  });

  // 5. Hitung Reliabilitas Cronbach's Alpha menggunakan skala poin item yang konsisten
  let cronbachAlpha = 0;
  const k = itemScoreVectorsForAlpha.length;
  if (k > 1 && totalParticipants > 1) {
    const sumItemVariance = itemScoreVectorsForAlpha.reduce(
      (acc, vec) => acc + computePopulationVariance(vec),
      0
    );
    const totalRawScores = sortedResponses.map((_, studentIdx) =>
      itemScoreVectorsForAlpha.reduce((acc, vec) => acc + vec[studentIdx], 0)
    );
    const totalRawVariance = computePopulationVariance(totalRawScores);

    if (totalRawVariance > 0) {
      const alphaRaw = (k / (k - 1)) * (1 - sumItemVariance / totalRawVariance);
      cronbachAlpha = Math.max(0, Math.min(1, roundTo(alphaRaw, 3)));
    }
  }

  let reliabilityLabel: 'Sangat Tinggi' | 'Tinggi' | 'Sedang' | 'Rendah' = 'Sedang';
  if (cronbachAlpha >= 0.80) reliabilityLabel = 'Sangat Tinggi';
  else if (cronbachAlpha >= 0.60) reliabilityLabel = 'Tinggi';
  else if (cronbachAlpha >= 0.40) reliabilityLabel = 'Sedang';
  else reliabilityLabel = 'Rendah';

  return {
    totalParticipants,
    totalQuestions,
    meanScore,
    medianScore,
    maxScore,
    minScore,
    stdDev,
    cronbachAlpha,
    reliabilityLabel,
    difficultySummary: {
      mudah: countMudah,
      sedang: countSedang,
      sukar: countSukar,
    },
    discriminationSummary: {
      sangatBaik: countSangatBaik,
      baik: countBaik,
      cukup: countCukup,
      jelek: countJelek,
    },
    items,
  };
}
