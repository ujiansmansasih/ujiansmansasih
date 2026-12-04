// src/lib/exam-analysis.ts
// Agregasi data Analisis Ujian: Pelanggaran Ujian, Durasi Ujian, dan Rerata Nilai Ujian

import { supabaseAdmin } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/supabase-pagination';
import { parseExamLog } from '@/lib/exam-log';
import { DEFAULT_JENIS_UJIAN, getActiveJenisUjian } from '@/lib/jenis-ujian';
import { formatClassCsvDisplay, sortClassLabels } from '@/lib/class-utils';
import { invalidateMonitorCache } from '@/lib/monitor-cache';
import {
  getScorePredikat,
  isExamViolationLogRow,
  roundTo,
  type AnalisisTab,
  type DurationAnalysisItem,
  type ExamAnalysisResult,
  type ScoreAnalysisItem,
  type ScoreSummaryMetrics,
  type ViolationAnalysisItem,
} from '@/lib/exam-analysis-utils';

export type {
  AnalisisTab,
  DurationAnalysisItem,
  ExamAnalysisResult,
  ScoreAnalysisItem,
  ScoreSummaryMetrics,
  ViolationAnalysisItem,
};

type ExamRow = {
  exam_id: string;
  subject: string;
  duration: number | null;
  jenis_ujian?: string | null;
};

type StudentRow = {
  user_id: string;
  nama: string;
  kelas: string;
};

type ResponseRow = {
  user_id: string;
  exam_id: string;
  score: number | null;
  start_time: string | null;
  submit_time: string | null;
  status: string | null;
};

type LogRow = {
  log_id?: string;
  user_id: string;
  exam_id: string;
  violation_count: number | null;
  details: string | null;
};

const IN_FILTER_EXAM_LIMIT = 200;

function summarizeScores(scores: number[] | undefined): ScoreSummaryMetrics {
  if (!scores || scores.length === 0) {
    return {
      jumlahUjian: 0,
      avgScore: null,
      minScore: null,
      maxScore: null,
      predikat: '-',
    };
  }
  const avg = roundTo(scores.reduce((a, b) => a + b, 0) / scores.length, 2);
  return {
    jumlahUjian: scores.length,
    avgScore: avg,
    minScore: roundTo(Math.min(...scores), 2),
    maxScore: roundTo(Math.max(...scores), 2),
    predikat: getScorePredikat(avg),
  };
}

export async function computeExamAnalysis(options?: {
  jenisUjian?: string;
  subject?: string;
}): Promise<ExamAnalysisResult> {
  const selectedJenisUjian = (options?.jenisUjian || '').trim();
  const selectedSubject = (options?.subject || '').trim();

  const [activeJenisUjian, examsRes, studentsRes] = await Promise.all([
    getActiveJenisUjian(),
    supabaseAdmin
      .from('exams')
      .select('exam_id, subject, duration, jenis_ujian'),
    supabaseAdmin
      .from('users')
      .select('user_id, nama, kelas')
      .eq('role', 'Siswa')
      .eq('is_active', true),
  ]);

  if (examsRes.error) throw examsRes.error;
  if (studentsRes.error) throw studentsRes.error;

  const allExams = (examsRes.data || []) as ExamRow[];
  const students = (studentsRes.data || []) as StudentRow[];

  const jenisSet = new Set<string>();
  const subjectSet = new Set<string>();
  for (const e of allExams) {
    const ju = String(e.jenis_ujian || DEFAULT_JENIS_UJIAN).trim();
    if (ju) jenisSet.add(ju);
    if (e.subject) subjectSet.add(e.subject);
  }

  const filteredExams = allExams.filter((e) => {
    const ju = String(e.jenis_ujian || DEFAULT_JENIS_UJIAN).trim();
    if (selectedJenisUjian && ju !== selectedJenisUjian) return false;
    if (selectedSubject && e.subject !== selectedSubject) return false;
    return true;
  });

  const examMap = new Map<string, ExamRow>();
  for (const e of filteredExams) {
    examMap.set(e.exam_id, e);
  }
  const examIds = Array.from(examMap.keys());

  const displayKelas = (raw: unknown) => {
    const formatted = formatClassCsvDisplay(raw, ', ');
    return formatted || '-';
  };

  const classSet = new Set<string>();
  for (const s of students) {
    const k = displayKelas(s.kelas);
    if (k && k !== '-') classSet.add(k);
  }

  const [responsesRes, logsRes] = examIds.length === 0
    ? [
        { data: [] as ResponseRow[], error: null },
        { data: [] as LogRow[], error: null },
      ]
    : await Promise.all([
        fetchAllRows<ResponseRow>((from, to) => {
          let q = supabaseAdmin
            .from('responses')
            .select('user_id, exam_id, score, start_time, submit_time, status')
            .in('status', ['Completed', 'completed', 'Selesai', 'selesai', 'Curang', 'curang']);
          if (examIds.length <= IN_FILTER_EXAM_LIMIT) {
            q = q.in('exam_id', examIds);
          }
          return q.order('response_id', { ascending: true }).range(from, to);
        }),
        fetchAllRows<LogRow>((from, to) => {
          let q = supabaseAdmin
            .from('logs')
            .select('user_id, exam_id, violation_count, details')
            .gt('violation_count', 0);
          if (examIds.length <= IN_FILTER_EXAM_LIMIT) {
            q = q.in('exam_id', examIds);
          }
          return q.order('log_id', { ascending: true }).range(from, to);
        }),
      ]);

  if (responsesRes.error) throw responsesRes.error;
  if (logsRes.error) throw logsRes.error;

  // Agregasi pelanggaran per siswa
  const violationAgg = new Map<
    string,
    {
      total: number;
      kejadian: number;
      examIds: Set<string>;
      tabSwitch: number;
      other: number;
    }
  >();

  for (const log of logsRes.data) {
    if (!examMap.has(log.exam_id)) continue;
    if (!isExamViolationLogRow(log)) continue;
    const increment = Number(log.violation_count);
    const parsed = parseExamLog(log.details);

    let entry = violationAgg.get(log.user_id);
    if (!entry) {
      entry = {
        total: 0,
        kejadian: 0,
        examIds: new Set<string>(),
        tabSwitch: 0,
        other: 0,
      };
      violationAgg.set(log.user_id, entry);
    }

    entry.total += increment;
    entry.kejadian += 1;
    entry.examIds.add(log.exam_id);
    if (parsed?.eventType === 'VIOLATION_TAB_SWITCH') {
      entry.tabSwitch += increment;
    } else {
      entry.other += increment;
    }
  }

  // Agregasi durasi & nilai per siswa
  const scoreAgg = new Map<string, number[]>();
  const completedScoreAgg = new Map<string, number[]>();
  const curangCountAgg = new Map<string, number>();
  const durationAgg = new Map<string, { minutes: number[]; pcts: number[] }>();

  for (const r of responsesRes.data) {
    const exam = examMap.get(r.exam_id);
    if (!exam) continue;

    const statusNorm = String(r.status || '').trim().toLowerCase();
    const isCurang = statusNorm === 'curang';
    if (isCurang) {
      curangCountAgg.set(r.user_id, (curangCountAgg.get(r.user_id) || 0) + 1);
    }

    const scoreNum = Number(r.score);
    if (r.score !== null && Number.isFinite(scoreNum)) {
      const list = scoreAgg.get(r.user_id) || [];
      list.push(scoreNum);
      scoreAgg.set(r.user_id, list);

      if (!isCurang) {
        const completedList = completedScoreAgg.get(r.user_id) || [];
        completedList.push(scoreNum);
        completedScoreAgg.set(r.user_id, completedList);
      }
    }

    if (r.start_time && r.submit_time) {
      const startMs = new Date(r.start_time).getTime();
      const submitMs = new Date(r.submit_time).getTime();
      if (Number.isFinite(startMs) && Number.isFinite(submitMs) && submitMs > startMs) {
        const diffMin = (submitMs - startMs) / 60000;
        // Batasi anomali durasi ekstrem (misal > 1440 menit / 24 jam) tetap tercatat apa adanya atau hanya valid > 0
        const entry = durationAgg.get(r.user_id) || { minutes: [], pcts: [] };
        entry.minutes.push(diffMin);
        const alloc = Number(exam.duration);
        if (Number.isFinite(alloc) && alloc > 0) {
          entry.pcts.push(Math.min(100, (diffMin / alloc) * 100));
        }
        durationAgg.set(r.user_id, entry);
      }
    }
  }

  const pelanggaran: ViolationAnalysisItem[] = students.map((s) => {
    const v = violationAgg.get(s.user_id);
    return {
      userId: s.user_id,
      nama: s.nama,
      kelas: displayKelas(s.kelas),
      totalPelanggaran: v ? v.total : 0,
      jumlahKejadian: v ? v.kejadian : 0,
      jumlahUjianMelanggar: v ? v.examIds.size : 0,
      tabSwitchCount: v ? v.tabSwitch : 0,
      otherViolationCount: v ? v.other : 0,
    };
  });

  const durasi: DurationAnalysisItem[] = students.map((s) => {
    const d = durationAgg.get(s.user_id);
    if (!d || d.minutes.length === 0) {
      return {
        userId: s.user_id,
        nama: s.nama,
        kelas: displayKelas(s.kelas),
        jumlahUjian: 0,
        avgDurationMinutes: null,
        minDurationMinutes: null,
        maxDurationMinutes: null,
        avgDurationPct: null,
      };
    }
    const sum = d.minutes.reduce((a, b) => a + b, 0);
    const avg = sum / d.minutes.length;
    const min = Math.min(...d.minutes);
    const max = Math.max(...d.minutes);
    const avgPct =
      d.pcts.length > 0
        ? roundTo(d.pcts.reduce((a, b) => a + b, 0) / d.pcts.length, 1)
        : null;
    return {
      userId: s.user_id,
      nama: s.nama,
      kelas: displayKelas(s.kelas),
      jumlahUjian: d.minutes.length,
      avgDurationMinutes: roundTo(avg, 1),
      minDurationMinutes: roundTo(min, 1),
      maxDurationMinutes: roundTo(max, 1),
      avgDurationPct: avgPct,
    };
  });

  const nilai: ScoreAnalysisItem[] = students.map((s) => {
    const allSummary = summarizeScores(scoreAgg.get(s.user_id));
    const completedSummary = summarizeScores(completedScoreAgg.get(s.user_id));
    return {
      userId: s.user_id,
      nama: s.nama,
      kelas: displayKelas(s.kelas),
      ...allSummary,
      curangCount: curangCountAgg.get(s.user_id) || 0,
      completedOnly: completedSummary,
    };
  });

  return {
    activeJenisUjian,
    selectedJenisUjian,
    selectedSubject,
    classes: sortClassLabels(Array.from(classSet)),
    subjects: Array.from(subjectSet).sort((a, b) => a.localeCompare(b, 'id')),
    jenisUjianList: Array.from(jenisSet).sort((a, b) => a.localeCompare(b, 'id')),
    pelanggaran,
    durasi,
    nilai,
  };
}

function chunkList<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Menghapus log pelanggaran ujian untuk siswa terpilih, dibatasi pada filter jenisUjian/subject jika aktif.
 * Log non-pelanggaran (mulai/submit/reset/paksa selesai) dipertahankan agar jejak sesi tidak hilang.
 */
export async function deleteExamViolationLogs(options: {
  userIds: string[];
  jenisUjian?: string;
  subject?: string;
}): Promise<{ deletedCount: number; affectedExamIds: string[] }> {
  const uniqueUserIds = Array.from(
    new Set(options.userIds.map((id) => String(id || '').trim()).filter(Boolean))
  );
  if (uniqueUserIds.length === 0) {
    return { deletedCount: 0, affectedExamIds: [] };
  }

  const selectedJenisUjian = (options.jenisUjian || '').trim();
  const selectedSubject = (options.subject || '').trim();
  let allowedExamIds: Set<string> | null = null;

  if (selectedJenisUjian || selectedSubject) {
    const { data: examsData, error: examsErr } = await supabaseAdmin
      .from('exams')
      .select('exam_id, subject, jenis_ujian');
    if (examsErr) throw examsErr;

    allowedExamIds = new Set(
      ((examsData || []) as ExamRow[])
        .filter((e) => {
          const ju = String(e.jenis_ujian || DEFAULT_JENIS_UJIAN).trim();
          if (selectedJenisUjian && ju !== selectedJenisUjian) return false;
          if (selectedSubject && e.subject !== selectedSubject) return false;
          return true;
        })
        .map((e) => e.exam_id)
    );

    if (allowedExamIds.size === 0) {
      return { deletedCount: 0, affectedExamIds: [] };
    }
  }

  const allowedExamArray = allowedExamIds ? Array.from(allowedExamIds) : [];
  const logIdsToDelete: string[] = [];
  const affectedExamSet = new Set<string>();

  for (const userChunk of chunkList(uniqueUserIds, IN_FILTER_EXAM_LIMIT)) {
    const rowsRes = await fetchAllRows<LogRow & { log_id: string }>((from, to) => {
      let q = supabaseAdmin
        .from('logs')
        .select('log_id, user_id, exam_id, violation_count, details')
        .in('user_id', userChunk)
        .gt('violation_count', 0);
      if (allowedExamIds && allowedExamArray.length <= IN_FILTER_EXAM_LIMIT) {
        q = q.in('exam_id', allowedExamArray);
      }
      return q.order('log_id', { ascending: true }).range(from, to);
    });
    if (rowsRes.error) throw rowsRes.error;

    for (const row of rowsRes.data) {
      if (allowedExamIds && !allowedExamIds.has(row.exam_id)) continue;
      if (!isExamViolationLogRow(row)) continue;
      if (row.log_id) {
        logIdsToDelete.push(row.log_id);
        affectedExamSet.add(row.exam_id);
      }
    }
  }

  if (logIdsToDelete.length === 0) {
    return { deletedCount: 0, affectedExamIds: [] };
  }

  for (const logChunk of chunkList(logIdsToDelete, IN_FILTER_EXAM_LIMIT)) {
    const { error: delErr } = await supabaseAdmin
      .from('logs')
      .delete()
      .in('log_id', logChunk);
    if (delErr) throw delErr;
  }

  for (const examId of affectedExamSet) {
    invalidateMonitorCache(examId);
  }

  return {
    deletedCount: logIdsToDelete.length,
    affectedExamIds: Array.from(affectedExamSet),
  };
}
