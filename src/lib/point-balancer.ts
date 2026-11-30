// Kalkulator penyesuaian otomatis poin soal non-Esai agar total poin tepat 100 per paket kelas.

export type BalanceStrategy = 'even' | 'complex_first';

export interface BalanceQuestionInput {
  bank_id: string;
  type: string;
  point: number;
  content?: string;
}

export interface BalanceQuestionChange {
  bank_id: string;
  type: string;
  content: string;
  oldPoint: number;
  newPoint: number;
}

export interface BalancePlanResult {
  possible: boolean;
  reason?: string;
  targetTotal: number;
  beforeTotal: number;
  afterTotal: number;
  nonEssayCount: number;
  essayCount: number;
  changes: BalanceQuestionChange[];
}

const TARGET_TOTAL = 100;

function isEssayType(type: unknown): boolean {
  const norm = String(type || '').trim().toLowerCase();
  return norm === 'esai' || norm === 'essay';
}

function getAddPriorityRank(type: string): number {
  const upper = String(type || '').trim().toUpperCase();
  if (upper === 'PG_KOMPLEKS') return 0;
  if (upper === 'JODOH') return 1;
  if (upper === 'BS') return 2;
  return 3; // PG
}

function getReducePriorityRank(type: string): number {
  const upper = String(type || '').trim().toUpperCase();
  if (upper === 'PG') return 0;
  if (upper === 'BS') return 1;
  if (upper === 'JODOH') return 2;
  return 3; // PG_KOMPLEKS
}

/**
 * Menghitung rencana perubahan poin untuk daftar soal dalam 1 kelas + mapel
 * agar total poin soal non-Esai (PG, PG_KOMPLEKS, BS, JODOH) tepat 100.
 * Soal Esai tetap 0 poin (koreksi manual).
 */
export function computeBalanceTo100Plan(
  questions: BalanceQuestionInput[],
  strategy: BalanceStrategy = 'even'
): BalancePlanResult {
  const essayCount = questions.filter((q) => isEssayType(q.type)).length;
  const nonEssay = questions.filter((q) => !isEssayType(q.type));

  if (nonEssay.length === 0) {
    return {
      possible: false,
      reason: 'Tidak ada soal non-Esai (PG, PG Kompleks, Benar/Salah, Menjodohkan) pada kelas ini. Soal Esai dinilai manual tanpa bobot poin.',
      targetTotal: TARGET_TOTAL,
      beforeTotal: 0,
      afterTotal: 0,
      nonEssayCount: 0,
      essayCount,
      changes: [],
    };
  }

  // Pastikan poin awal tiap soal non-Esai dibulatkan minimal 1 jika <= 0, namun hitung beforeTotal dari data asli
  const beforeTotal = nonEssay.reduce((sum, q) => sum + (Number(q.point) || 0), 0);

  if (nonEssay.length > TARGET_TOTAL) {
    return {
      possible: false,
      reason: `Jumlah soal non-Esai adalah ${nonEssay.length} butir (> 100). Dengan minimal 1 poin per soal, total minimal adalah ${nonEssay.length} poin.`,
      targetTotal: TARGET_TOTAL,
      beforeTotal,
      afterTotal: beforeTotal,
      nonEssayCount: nonEssay.length,
      essayCount,
      changes: [],
    };
  }

  // Salin working state dengan poin bulat >= 1
  const working = nonEssay.map((q, index) => ({
    index,
    bank_id: q.bank_id,
    type: q.type,
    content: String(q.content || ''),
    oldPoint: Number(q.point) || 0,
    newPoint: Math.max(1, Math.round(Number(q.point) || 0)),
  }));

  let currentTotal = working.reduce((sum, item) => sum + item.newPoint, 0);

  // Tambah poin jika currentTotal < 100
  while (currentTotal < TARGET_TOTAL) {
    working.sort((a, b) => {
      if (strategy === 'complex_first') {
        const rankDiff = getAddPriorityRank(a.type) - getAddPriorityRank(b.type);
        if (rankDiff !== 0) return rankDiff;
      }
      if (a.newPoint !== b.newPoint) return a.newPoint - b.newPoint;
      return a.index - b.index;
    });

    const stepCount = Math.min(TARGET_TOTAL - currentTotal, working.length);
    for (let i = 0; i < stepCount; i++) {
      working[i].newPoint += 1;
      currentTotal += 1;
    }
  }

  // Kurangi poin jika currentTotal > 100 (tetap jaga minimal 1 poin per soal)
  while (currentTotal > TARGET_TOTAL) {
    const reducible = working.filter((item) => item.newPoint > 1);
    if (reducible.length === 0) break;

    reducible.sort((a, b) => {
      if (strategy === 'complex_first') {
        const rankDiff = getReducePriorityRank(a.type) - getReducePriorityRank(b.type);
        if (rankDiff !== 0) return rankDiff;
      }
      if (b.newPoint !== a.newPoint) return b.newPoint - a.newPoint;
      return a.index - b.index;
    });

    const stepCount = Math.min(currentTotal - TARGET_TOTAL, reducible.length);
    for (let i = 0; i < stepCount; i++) {
      reducible[i].newPoint -= 1;
      currentTotal -= 1;
    }
  }

  // Kembalikan urutan asli dan ambil hanya yang berubah
  working.sort((a, b) => a.index - b.index);
  const changes: BalanceQuestionChange[] = working
    .filter((item) => item.newPoint !== item.oldPoint)
    .map((item) => ({
      bank_id: item.bank_id,
      type: item.type,
      content: item.content,
      oldPoint: item.oldPoint,
      newPoint: item.newPoint,
    }));

  return {
    possible: currentTotal === TARGET_TOTAL,
    reason: currentTotal === TARGET_TOTAL ? undefined : 'Tidak dapat mencapai tepat 100 poin.',
    targetTotal: TARGET_TOTAL,
    beforeTotal,
    afterTotal: currentTotal,
    nonEssayCount: nonEssay.length,
    essayCount,
    changes,
  };
}
