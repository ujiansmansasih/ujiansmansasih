// src/lib/item-analysis.ts
// Enterprise Psychometric & Item Analysis Engine (Analisis Butir Soal)

import { Question } from '@/types';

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
  isEffective: boolean; // Dipilih >= 5% dan lebih banyak dipilih kelompok bawah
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

function parseOptions(raw: unknown): Array<{ key?: string; text?: string; label?: string } | string> {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeOptionText(opt: unknown, index: number): { key: string; text: string } {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const defaultKey = letters[index] || String(index + 1);

  if (typeof opt === 'string') {
    return { key: defaultKey, text: opt };
  }
  if (opt && typeof opt === 'object') {
    const o = opt as Record<string, unknown>;
    const key = String(o.key || o.label || defaultKey).trim();
    const text = String(o.text || o.content || o.value || key).trim();
    return { key, text };
  }
  return { key: defaultKey, text: String(opt ?? '') };
}

function isAnswerCorrect(q: Question, studentAns: unknown): boolean {
  if (studentAns === undefined || studentAns === null || studentAns === '') return false;

  const qType = String(q.type || '').toUpperCase();

  if (qType === 'PG' || qType === 'BS' || qType === 'BENAR_SALAH') {
    return String(studentAns).trim().toLowerCase() === String(q.correct_answer || '').trim().toLowerCase();
  }

  if (qType === 'PG_KOMPLEKS') {
    let studentArr: string[] = [];
    if (Array.isArray(studentAns)) {
      studentArr = studentAns.map(v => String(v).trim().toLowerCase()).sort();
    } else if (typeof studentAns === 'string') {
      try {
        const p = JSON.parse(studentAns);
        if (Array.isArray(p)) studentArr = p.map(v => String(v).trim().toLowerCase()).sort();
      } catch {
        studentArr = studentAns.split(',').map(v => v.trim().toLowerCase()).sort();
      }
    }

    let keyArr: string[] = [];
    try {
      const p = JSON.parse(q.correct_answer || '[]');
      if (Array.isArray(p)) keyArr = p.map(v => String(v).trim().toLowerCase()).sort();
    } catch {
      keyArr = String(q.correct_answer || '').split(',').map(v => v.trim().toLowerCase()).sort();
    }

    if (studentArr.length !== keyArr.length) return false;
    return studentArr.every((val, idx) => val === keyArr[idx]);
  }

  if (qType === 'JODOH' || qType === 'MENJODOHKAN' || qType === 'ISIAN') {
    return String(studentAns).trim().toLowerCase() === String(q.correct_answer || '').trim().toLowerCase();
  }

  return false;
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

  // 1. Hitung statistik skor
  const sortedResponses = [...responses].sort((a, b) => b.score - a.score);
  const scores = sortedResponses.map(r => r.score);
  const sumScore = scores.reduce((acc, v) => acc + v, 0);
  const meanScore = Math.round((sumScore / totalParticipants) * 100) / 100;
  
  const mid = Math.floor(scores.length / 2);
  const medianScore = scores.length % 2 !== 0 ? scores[mid] : Math.round(((scores[mid - 1] + scores[mid]) / 2) * 100) / 100;
  const maxScore = scores[0];
  const minScore = scores[scores.length - 1];

  const varianceScore = scores.reduce((acc, v) => acc + Math.pow(v - meanScore, 2), 0) / totalParticipants;
  const stdDev = Math.round(Math.sqrt(varianceScore) * 100) / 100;

  // 2. Kelompok Atas (Upper 27%) dan Kelompok Bawah (Lower 27%)
  const groupSize = Math.max(1, Math.round(totalParticipants * 0.27));
  const upperGroup = sortedResponses.slice(0, groupSize);
  const lowerGroup = sortedResponses.slice(Math.max(0, totalParticipants - groupSize));

  // 3. Analisis Butir Soal per nomor
  const items: ItemAnalysisResult[] = [];
  const itemVariances: number[] = [];

  let countMudah = 0;
  let countSedang = 0;
  let countSukar = 0;

  let countSangatBaik = 0;
  let countBaik = 0;
  let countCukup = 0;
  let countJelek = 0;

  questions.forEach((q, idx) => {
    const qid = q.question_id;

    // Periksa kebenaran seluruh peserta
    let correctCount = 0;
    const isStudentCorrectList: boolean[] = [];

    responses.forEach(r => {
      const ans = r.answers?.[qid];
      const correct = isAnswerCorrect(q, ans);
      if (correct) correctCount += 1;
      isStudentCorrectList.push(correct);
    });

    const incorrectCount = totalParticipants - correctCount;

    // Tingkat Kesukaran P = B / N
    const P = Math.round((correctCount / totalParticipants) * 1000) / 1000;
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

    // Daya Pembeda D = (Bu - Bl) / n
    let upperCorrect = 0;
    upperGroup.forEach(r => {
      if (isAnswerCorrect(q, r.answers?.[qid])) upperCorrect += 1;
    });

    let lowerCorrect = 0;
    lowerGroup.forEach(r => {
      if (isAnswerCorrect(q, r.answers?.[qid])) lowerCorrect += 1;
    });

    const D = Math.round(((upperCorrect - lowerCorrect) / groupSize) * 1000) / 1000;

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

    // Variansi item untuk Cronbach Alpha: p * q
    const p_item = correctCount / totalParticipants;
    const q_item = 1 - p_item;
    itemVariances.push(p_item * q_item);

    // 4. Analisis Pengecoh (Distractor Analysis untuk Pilihan Ganda)
    const rawOptions = parseOptions(q.options);
    const distractors: DistractorStat[] = [];

    if (q.type === 'PG' && rawOptions.length > 0) {
      rawOptions.forEach((rawOpt, optIdx) => {
        const { key, text } = normalizeOptionText(rawOpt, optIdx);
        const isKeyCorrect = key.toLowerCase() === String(q.correct_answer || '').trim().toLowerCase();

        let selectedTotal = 0;
        let selectedUpper = 0;
        let selectedLower = 0;

        responses.forEach(r => {
          const ans = String(r.answers?.[qid] || '').trim().toUpperCase();
          if (ans === key.toUpperCase()) selectedTotal += 1;
        });

        upperGroup.forEach(r => {
          const ans = String(r.answers?.[qid] || '').trim().toUpperCase();
          if (ans === key.toUpperCase()) selectedUpper += 1;
        });

        lowerGroup.forEach(r => {
          const ans = String(r.answers?.[qid] || '').trim().toUpperCase();
          if (ans === key.toUpperCase()) selectedLower += 1;
        });

        const pctTotal = Math.round((selectedTotal / totalParticipants) * 1000) / 10;
        const pctUpper = Math.round((selectedUpper / groupSize) * 1000) / 10;
        const pctLower = Math.round((selectedLower / groupSize) * 1000) / 10;

        let isEffective = false;
        let statusMessage = '';

        if (isKeyCorrect) {
          isEffective = true;
          statusMessage = 'Kunci Jawaban';
        } else {
          // Pengecoh baik jika dipilih minimal 5% peserta dan lebih banyak dipilih kelompok bawah
          if (pctTotal >= 5.0 && selectedLower >= selectedUpper) {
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
        }

        distractors.push({
          optionKey: key,
          optionText: text,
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
    const plainContent = (q.content || '').replace(/<[^>]*>?/gm, '').replace(/\s+/g, ' ').trim();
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

  // 5. Hitung Reliabilitas Cronbach's Alpha / KR-20
  const sumItemVariance = itemVariances.reduce((acc, v) => acc + v, 0);
  let cronbachAlpha = 0;
  if (totalQuestions > 1 && varianceScore > 0) {
    const alphaRaw = (totalQuestions / (totalQuestions - 1)) * (1 - (sumItemVariance / varianceScore));
    cronbachAlpha = Math.max(0, Math.min(1, Math.round(alphaRaw * 1000) / 1000));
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
