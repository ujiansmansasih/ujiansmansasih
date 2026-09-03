// src/lib/scoring.ts
// Engine penilaian ujian — migrasi dari fungsi submitExam di GAS

import { Question } from '@/types';

function stripHtml(str: string): string {
  return String(str || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function calculateScore(
  questions: Question[],
  answers: Record<string, unknown>
): { score: number; maxPoints: number; totalPoints: number } {
  let totalPoints = 0;
  let maxPoints = 0;

  for (const q of questions) {
    // Soal esai tanpa bobot nilai karena tidak bisa dihitung otomatis oleh aplikasi
    if (q.type === 'Esai') continue;

    const weight = Number(q.point) > 0 ? Number(q.point) : 10;
    maxPoints += weight;

    const userAns = answers[q.question_id];
    const keyRaw = q.correct_answer;

    // ── PG ──────────────────────────────────────────────────
    if (q.type === 'PG') {
      const cleanUser = stripHtml(String(userAns || ''));
      const cleanKey = String(keyRaw || '').trim();
      const mapHuruf = ['A', 'B', 'C', 'D', 'E'];
      const keyIndex = mapHuruf.indexOf(cleanKey.toUpperCase());

      let isCorrect = false;
      const optionsArr = Array.isArray(q.options) ? (q.options as string[]) : [];

      if (keyIndex !== -1 && optionsArr[keyIndex]) {
        const correctText = stripHtml(String(optionsArr[keyIndex]));
        if (cleanUser === correctText && correctText !== '') isCorrect = true;
      } else {
        if (cleanUser === stripHtml(cleanKey)) isCorrect = true;
      }
      if (isCorrect) totalPoints += weight;
    }

    // ── PG_KOMPLEKS ─────────────────────────────────────────
    else if (q.type === 'PG_KOMPLEKS') {
      let keyArr: string[] = [];
      try {
        const parsed = JSON.parse(keyRaw);
        keyArr = Array.isArray(parsed) ? parsed : [];
      } catch {
        keyArr = String(keyRaw || '').split(',').map(s => s.trim()).filter(Boolean);
      }

      let userArr: string[] = [];
      if (Array.isArray(userAns)) userArr = userAns as string[];
      else {
        try {
          const parsed = JSON.parse(String(userAns || '[]'));
          userArr = Array.isArray(parsed) ? parsed : [];
        } catch {
          userArr = String(userAns || '').split(',').map(s => s.trim()).filter(Boolean);
        }
      }

      const optionsArr = Array.isArray(q.options) ? (q.options as string[]) : [];
      const mapHuruf = ['A', 'B', 'C', 'D', 'E'];

      const realKeyValues = keyArr.map(k => {
        const idx = mapHuruf.indexOf(String(k).trim().toUpperCase());
        if (idx !== -1 && optionsArr[idx]) return stripHtml(String(optionsArr[idx]));
        return stripHtml(k);
      }).filter(v => v !== '');

      const realUserValues = userArr.map(u => stripHtml(String(u))).filter(v => v !== '');

      let matchCount = 0;
      let wrongCount = 0;
      realUserValues.forEach(val => {
        if (realKeyValues.includes(val)) matchCount++;
        else wrongCount++;
      });

      if (wrongCount === 0 && matchCount > 0 && realKeyValues.length > 0) {
        totalPoints += (matchCount / realKeyValues.length) * weight;
      }
    }

    // ── BS (Benar/Salah) ────────────────────────────────────
    else if (q.type === 'BS') {
      let keyObj: Record<string, string> = {};
      try {
        keyObj = JSON.parse(keyRaw);
      } catch {
        if (stripHtml(String(userAns || '')) === stripHtml(keyRaw)) {
          totalPoints += weight;
        }
        continue;
      }

      const ansObj = (typeof userAns === 'object' && userAns !== null)
        ? (userAns as Record<string, string>)
        : {};

      const totalRows = Object.keys(keyObj).length;
      if (totalRows > 0) {
        let matches = 0;
        for (const idx in keyObj) {
          const kVal = String(keyObj[idx]).trim().toLowerCase();
          const uVal = String((ansObj as Record<string, string>)[idx] || '').trim().toLowerCase();
          const isMatch =
            kVal === uVal ||
            (kVal === 'benar' && uVal === 'sesuai') ||
            (kVal === 'salah' && uVal === 'tidak sesuai');
          if (isMatch) matches++;
        }
        totalPoints += (matches / totalRows) * weight;
      }
    }

    // ── JODOH ────────────────────────────────────────────────
    else if (q.type === 'JODOH') {
      const correctPairs = Array.isArray(q.options)
        ? (q.options as Array<{ q: string; a: string }>)
        : [];

      if (correctPairs.length > 0 && userAns && typeof userAns === 'object') {
        let matches = 0;
        const userObj = userAns as Record<string, string>;
        correctPairs.forEach(pair => {
          if (userObj[pair.q] === pair.a) matches++;
        });
        totalPoints += (matches / correctPairs.length) * weight;
      }
    }

    // Esai: tidak dinilai otomatis
  }

  const score = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100) : 0;
  return { score, maxPoints, totalPoints };
}

// ── Helper: konversi nilai ke predikat KKM ─────────────────
export interface Predikat {
  label: string;
  keterangan: string;
  color: string;
  bg: string;
  border: string;
}

export function getPredikat(score: number): Predikat {
  if (score <= 50) return {
    label: 'Nilai Kurang',
    keterangan: 'di bawah KKM',
    color: '#dc2626',
    bg: '#fef2f2',
    border: '#fecaca',
  };
  if (score <= 75) return {
    label: 'Nilai Cukup',
    keterangan: 'sesuai KKM',
    color: '#d97706',
    bg: '#fffbeb',
    border: '#fde68a',
  };
  if (score <= 85) return {
    label: 'Nilai Baik',
    keterangan: 'di atas KKM',
    color: '#2563eb',
    bg: '#eff6ff',
    border: '#bfdbfe',
  };
  return {
    label: 'Nilai Sangat Baik',
    keterangan: 'di atas KKM',
    color: '#16a34a',
    bg: '#f0fdf4',
    border: '#bbf7d0',
  };
}