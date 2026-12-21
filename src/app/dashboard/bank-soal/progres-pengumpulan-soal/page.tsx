'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isJenjangClass, matchesClassFilter, parseClassCsv } from '@/lib/class-utils';
import { parseGuruScopes } from '@/lib/guru-scope';
import { resolveActiveJenisUjian } from '@/lib/app-config-utils';
import { fetchAppConfigClient } from '@/lib/client-config-fetcher';
import { SessionUser } from '@/types';

type ProgressQuestion = {
  bankId: string;
  subject: string;
  kelas: string;
  point: number;
};

type ClassProgress = {
  kelas: string;
  totalPoint: number;
  targetPoint: number;
  percent: number;
  questionCount: number;
};

type SubjectProgress = {
  subject: string;
  totalPoint: number;
  targetPoint: number;
  percent: number;
  questionCount: number;
  classRows: ClassProgress[];
};

const TARGET_POINT_PER_CLASS = 100;
const GRADIENT_LINE = 'linear-gradient(90deg, #ef4444 0%, #f59e0b 50%, #22c55e 100%)';

const numberFormatter = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'id', { sensitivity: 'base' })
  );
}

function normalizeStringList(raw: unknown): string[] {
  const uniq = (arr: string[]) => uniqueSorted(arr.map((value) => String(value || '')));
  if (Array.isArray(raw)) return uniq(raw as string[]);
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return uniq(parsed as string[]);
    } catch {
      // fallback split string biasa
    }
    return uniq(text.split(','));
  }
  return [];
}

function parsePoint(raw: unknown): number {
  const parsed = Number(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

function clampProgress(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  if (percent >= 100) return 100;
  return percent;
}

function formatPercent(percent: number): string {
  const safe = Number.isFinite(percent) ? percent : 0;
  return `${safe.toFixed(1)}%`;
}

function formatPoint(point: number): string {
  return numberFormatter.format(point || 0);
}

function getStatusClass(percent: number): string {
  if (percent >= 100) return 'border border-green-200 bg-green-100 text-green-700';
  if (percent >= 50) return 'border border-amber-200 bg-amber-50 text-amber-700';
  return 'border border-rose-200 bg-rose-50 text-rose-700';
}

function getStatusLabel(percent: number): string {
  if (percent >= 100) return 'Tuntas';
  if (percent >= 75) return 'Mendekati Target';
  if (percent >= 50) return 'Sedang Proses';
  return 'Perlu Ditingkatkan';
}

function buildRingBackground(percent: number): string {
  const safe = clampProgress(percent);
  if (safe <= 0) {
    return 'conic-gradient(from -90deg, #e2e8f0 0%, #e2e8f0 100%)';
  }
  if (safe < 50) {
    return `conic-gradient(from -90deg, #ef4444 0%, #f59e0b ${safe}%, #e2e8f0 ${safe}%, #e2e8f0 100%)`;
  }
  if (safe < 100) {
    return `conic-gradient(from -90deg, #ef4444 0%, #f59e0b 50%, #22c55e ${safe}%, #e2e8f0 ${safe}%, #e2e8f0 100%)`;
  }
  return 'conic-gradient(from -90deg, #ef4444 0%, #f59e0b 50%, #22c55e 100%)';
}

function ProgressRing({
  percent,
  size = 72,
  thickness = 8,
}: {
  percent: number;
  size?: number;
  thickness?: number;
}) {
  const safe = clampProgress(percent);
  const innerSize = Math.max(0, size - thickness * 2);
  return (
    <div
      className="relative flex items-center justify-center rounded-full shadow-sm"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        background: buildRingBackground(safe),
      }}
    >
      <div
        className="flex items-center justify-center rounded-full bg-white"
        style={{ width: `${innerSize}px`, height: `${innerSize}px` }}
      >
        <span className="text-[11px] font-bold text-slate-700">{safe.toFixed(0)}%</span>
      </div>
    </div>
  );
}

function GradientProgressBar({ percent, heightClass = 'h-2' }: { percent: number; heightClass?: string }) {
  const safe = clampProgress(percent);
  return (
    <div className={`relative w-full rounded-full overflow-hidden bg-slate-100 ${heightClass}`}>
      <div className="absolute inset-0" style={{ background: GRADIENT_LINE }} />
      <div className="absolute inset-y-0 right-0 bg-slate-100" style={{ left: `${safe}%` }} />
    </div>
  );
}

export default function ProgresPengumpulanSoalPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [questions, setQuestions] = useState<ProgressQuestion[]>([]);
  const [listMapel, setListMapel] = useState<string[]>([]);
  const [listKelas, setListKelas] = useState<string[]>([]);
  const [examClassesBySubject, setExamClassesBySubject] = useState<Record<string, string[]>>({});
  const [onlyRelevantClasses, setOnlyRelevantClasses] = useState(true);
  const [filterSubject, setFilterSubject] = useState('');
  const [filterKelas, setFilterKelas] = useState('');
  const [activeJenisUjian, setActiveJenisUjian] = useState<string>('');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  const loadData = useCallback(async (activeSession: SessionUser) => {
    setLoading(true);
    setErrorMessage('');

    try {
      const authParams = new URLSearchParams({ userID: activeSession.userID, token: activeSession.token });
      const bankParams = new URLSearchParams({ userID: activeSession.userID, token: activeSession.token, jenis_ujian: 'ACTIVE' });
      const [cfgData, questionRes, examsRes] = await Promise.all([
        fetchAppConfigClient(),
        fetch(`/api/question-bank?${bankParams.toString()}`),
        fetch(`/api/exams?${authParams.toString()}`),
      ]);

      const cfgPayload: Record<string, unknown> = (cfgData as Record<string, unknown> | null) || {};
      const questionPayload = questionRes.ok ? await questionRes.json() : [];
      const examsPayload = examsRes.ok ? await examsRes.json() : [];

      const nextExamClassesBySubject: Record<string, string[]> = {};
      if (Array.isArray(examsPayload)) {
        for (const exam of examsPayload) {
          const raw = exam && typeof exam === 'object' ? exam as Record<string, unknown> : {};
          const subjNorm = normalizeText(raw.subject);
          if (!subjNorm) continue;
          const examClasses = parseClassCsv(String(raw.kelas || '')).filter((k) => !isJenjangClass(k));
          if (examClasses.length === 0) continue;
          nextExamClassesBySubject[subjNorm] = uniqueSorted([
            ...(nextExamClassesBySubject[subjNorm] || []),
            ...examClasses,
          ]);
        }
      }

      const currentActiveJenis = resolveActiveJenisUjian(cfgPayload);
      setActiveJenisUjian(currentActiveJenis);

      let nextMapel = normalizeStringList(cfgPayload.listMapel);
      let nextKelas = normalizeStringList(cfgPayload.listKelas).filter((k) => !isJenjangClass(k));

      if (activeSession.role === 'Guru') {
        const scopes = parseGuruScopes(activeSession.kelas || '');
        if (scopes.length === 0) {
          nextMapel = [];
          nextKelas = [];
        } else {
          const scopeSubjects = uniqueSorted(scopes.map((scope) => scope.subject));
          nextMapel = scopeSubjects;

          const explicitScopeKelas = uniqueSorted(scopes.flatMap((scope) => scope.kelas)).filter((k) => !isJenjangClass(k));
          if (explicitScopeKelas.length > 0) {
            const scopedKelas = nextKelas.filter((kelas) =>
              explicitScopeKelas.some((scopeKelas) => matchesClassFilter(kelas, scopeKelas))
            );
            nextKelas = scopedKelas.length > 0 ? scopedKelas : explicitScopeKelas;
          }
        }
      }

      const parsedQuestions: ProgressQuestion[] = (Array.isArray(questionPayload) ? questionPayload : [])
        .map((row: unknown) => {
          const raw = row && typeof row === 'object' ? row as Record<string, unknown> : {};
          const qType = String(raw.type || '').trim().toLowerCase();
          return {
            bankId: String(raw.bank_id || raw.id || '').trim(),
            subject: String(raw.subject || '').trim(),
            kelas: String(raw.kelas || '').trim(),
            point: qType === 'esai' || qType === 'essay' ? 0 : parsePoint(raw.point),
          };
        })
        .filter((row) => row.subject);

      const mapelFromData = uniqueSorted(parsedQuestions.map((row) => row.subject));
      const kelasFromData = uniqueSorted(
        parsedQuestions
          .flatMap((row) => parseClassCsv(row.kelas))
          .filter((k) => !isJenjangClass(k))
      );

      if (nextMapel.length === 0) nextMapel = mapelFromData;
      else nextMapel = uniqueSorted([...nextMapel, ...mapelFromData]);

      if (nextKelas.length === 0) nextKelas = kelasFromData;
      else nextKelas = uniqueSorted([...nextKelas, ...kelasFromData]).filter((k) => !isJenjangClass(k));

      setQuestions(parsedQuestions);
      setListMapel(nextMapel);
      setListKelas(nextKelas);
      setExamClassesBySubject(nextExamClassesBySubject);
      if (activeSession.role === 'Guru' && nextMapel.length > 0) {
        setFilterSubject((prev) => prev || nextMapel[0]);
      }
      setLastUpdatedAt(new Date());
    } catch (err) {
      setErrorMessage(`Gagal memuat data progres: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const nextSession = JSON.parse(raw) as SessionUser;
    setSession(nextSession);
    void loadData(nextSession);
  }, [loadData]);

  const subjectOptions = useMemo(() => {
    if (listMapel.length > 0) return listMapel;
    return uniqueSorted(questions.map((row) => row.subject));
  }, [listMapel, questions]);

  const classOptions = useMemo(() => {
    const raw = listKelas.length > 0 ? listKelas : questions.flatMap((row) => parseClassCsv(row.kelas));
    return uniqueSorted(raw.filter((k) => !isJenjangClass(k)));
  }, [listKelas, questions]);

  useEffect(() => {
    if (filterSubject && !subjectOptions.includes(filterSubject)) {
      setFilterSubject('');
    }
  }, [filterSubject, subjectOptions]);

  useEffect(() => {
    if (filterKelas && !classOptions.includes(filterKelas)) {
      setFilterKelas('');
    }
  }, [classOptions, filterKelas]);

  const subjectProgressRows = useMemo(() => {
    const filteredSubjects = subjectOptions.filter((subject) => {
      if (!filterSubject) return true;
      return normalizeText(subject) === normalizeText(filterSubject);
    });

    const filteredClasses = classOptions.filter((kelas) => {
      if (!filterKelas) return true;
      return normalizeText(kelas) === normalizeText(filterKelas);
    });

    const classTargets = filteredClasses.length > 0 ? filteredClasses : ['Semua Kelas'];

    return filteredSubjects.map((subject): SubjectProgress => {
      const subjectNorm = normalizeText(subject);
      const subjectQuestions = questions.filter((row) => normalizeText(row.subject) === subjectNorm);

      let effectiveClassTargets = classTargets;
      if (!filterKelas && onlyRelevantClasses) {
        const scheduledClasses = (examClassesBySubject[subjectNorm] || []).filter((k) =>
          classOptions.length === 0 ? true : classOptions.some((opt) => normalizeText(opt) === normalizeText(k))
        );
        const filledClasses = classOptions.filter((kelas) =>
          subjectQuestions.some((row) => matchesClassFilter(row.kelas, kelas))
        );
        const relevantClasses = uniqueSorted([...scheduledClasses, ...filledClasses]);
        if (relevantClasses.length > 0) {
          effectiveClassTargets = relevantClasses;
        }
      }

      const classRows: ClassProgress[] = effectiveClassTargets.map((kelas) => {
        const matchedQuestions = kelas === 'Semua Kelas'
          ? subjectQuestions
          : subjectQuestions.filter((row) => matchesClassFilter(row.kelas, kelas));

        const totalPoint = matchedQuestions.reduce((sum, row) => sum + row.point, 0);
        const targetPoint = TARGET_POINT_PER_CLASS;
        const percent = targetPoint > 0 ? (totalPoint / targetPoint) * 100 : 0;

        return {
          kelas,
          totalPoint,
          targetPoint,
          percent,
          questionCount: matchedQuestions.length,
        };
      });

      const totalPoint = classRows.reduce((sum, row) => sum + row.totalPoint, 0);
      const targetPoint = classRows.reduce((sum, row) => sum + row.targetPoint, 0);
      const percent = targetPoint > 0 ? (totalPoint / targetPoint) * 100 : 0;

      return {
        subject,
        totalPoint,
        targetPoint,
        percent,
        questionCount: classRows.reduce((sum, row) => sum + row.questionCount, 0),
        classRows,
      };
    });
  }, [classOptions, examClassesBySubject, filterKelas, filterSubject, onlyRelevantClasses, questions, subjectOptions]);

  const summary = useMemo(() => {
    const totalMapel = subjectProgressRows.length;
    const totalKelas = subjectProgressRows.reduce((sum, row) => sum + row.classRows.length, 0);
    const totalPoint = subjectProgressRows.reduce((sum, row) => sum + row.totalPoint, 0);
    const totalTarget = subjectProgressRows.reduce((sum, row) => sum + row.targetPoint, 0);
    const percent = totalTarget > 0 ? (totalPoint / totalTarget) * 100 : 0;
    const completedMapel = subjectProgressRows.filter((row) => row.percent >= 100).length;

    return { totalMapel, totalKelas, totalPoint, totalTarget, percent, completedMapel };
  }, [subjectProgressRows]);

  async function handleRefresh() {
    if (!session) return;
    await loadData(session);
  }

  if (!session) {
    return (
      <div className="min-h-[40vh] flex items-center justify-center">
        <i className="fas fa-circle-notch fa-spin text-3xl text-blue-500" />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 space-y-2.5 fade-in pb-1">
      <div className="flex-shrink-0 space-y-2">
        {/* Header Title & Actions */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading">Progres Pengumpulan Soal</h1>
              {activeJenisUjian && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 text-blue-800 border border-blue-200">
                  {activeJenisUjian}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Pantau progres poin bank soal aktif per mapel dan kelas (target {TARGET_POINT_PER_CLASS} poin/kelas untuk 4 tipe soal selain Esai; Esai dikoreksi &amp; dinilai manual).
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <Link
              href="/dashboard/bank-soal"
              prefetch={false}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-300 text-slate-600 font-semibold text-xs hover:bg-slate-50 transition-all"
            >
              <i className="fas fa-arrow-left text-[11px]" /> Kembali ke Bank Soal
            </Link>
            <button
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 font-semibold text-xs hover:bg-blue-100 transition-all"
              disabled={loading}
            >
              <i className={`fas ${loading ? 'fa-circle-notch fa-spin' : 'fa-rotate-right'} text-[11px]`} />
              Muat Ulang
            </button>
          </div>
        </div>

        {/* Toolbar Segaris Minimalis: Ringkasan & Filter dalam satu baris seukuran teks */}
        <div className="dash-card px-3 py-2 flex items-center justify-between gap-2.5 flex-wrap text-xs">
          {/* Ringkasan Statistik seukuran teks */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 font-semibold px-2 py-1 rounded-md border border-slate-200">
              <i className="fas fa-book text-slate-500 text-[10px]" />
              <span>Mapel: <strong>{summary.totalMapel}</strong></span>
            </span>
            <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 font-semibold px-2 py-1 rounded-md border border-slate-200">
              <i className="fas fa-chalkboard text-slate-500 text-[10px]" />
              <span>Kelas: <strong>{summary.totalKelas}</strong></span>
            </span>
            <span className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 font-semibold px-2 py-1 rounded-md border border-blue-200">
              <i className="fas fa-chart-line text-blue-500 text-[10px]" />
              <span>Total: <strong>{formatPoint(summary.totalPoint)} / {formatPoint(summary.totalTarget)}</strong> ({formatPercent(summary.percent)})</span>
            </span>
            <span className={`inline-flex items-center gap-1 font-semibold px-2 py-1 rounded-md border ${
              summary.completedMapel === summary.totalMapel && summary.totalMapel > 0
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                : 'bg-amber-50 text-amber-700 border-amber-300'
            }`}>
              <i className="fas fa-check-circle text-[10px]" />
              <span>Tuntas: <strong>{summary.completedMapel} Mapel</strong></span>
            </span>
          </div>

          {/* Filter Tampilan seukuran teks di baris yang sama */}
          <div className="flex items-center gap-2 flex-wrap">
            {!filterKelas && (
              <button
                type="button"
                onClick={() => setOnlyRelevantClasses((prev) => !prev)}
                title={onlyRelevantClasses
                  ? 'Menampilkan kelas yang diujikan / memiliki soal pada mapel terkait. Klik untuk menampilkan semua kelas.'
                  : 'Menampilkan seluruh kelas di sekolah untuk setiap mapel. Klik untuk hanya menghitung kelas yang diujikan/terisi.'}
                className={`h-8 text-xs font-semibold rounded-lg border px-2.5 py-1 inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  onlyRelevantClasses
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <i className={`fas ${onlyRelevantClasses ? 'fa-filter-circle-xmark' : 'fa-layer-group'} text-[11px]`} />
                <span>{onlyRelevantClasses ? 'Kelas Diujikan/Terisi' : 'Semua Kelas'}</span>
              </button>
            )}
            <select
              aria-label="Filter Mapel"
              value={filterSubject}
              onChange={(e) => setFilterSubject(e.target.value)}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer w-auto min-w-[130px] max-w-[200px]"
            >
              {subjectOptions.length !== 1 && <option value="">Semua Mapel</option>}
              {subjectOptions.map((subject) => <option key={subject} value={subject}>{subject}</option>)}
            </select>
            <select
              aria-label="Filter Kelas"
              value={filterKelas}
              onChange={(e) => setFilterKelas(e.target.value)}
              className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all shadow-2xs cursor-pointer w-auto min-w-[110px] max-w-[160px]"
            >
              <option value="">Semua Kelas</option>
              {classOptions.map((kelas) => <option key={kelas} value={kelas}>{kelas}</option>)}
            </select>
          </div>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex-shrink-0">
          <i className="fas fa-circle-exclamation mr-1.5" />
          {errorMessage}
        </div>
      )}

      {loading ? (
        <div className="dash-card p-6 text-center">
          <i className="fas fa-circle-notch fa-spin text-2xl text-blue-500" />
          <p className="text-xs text-slate-500 mt-2">Memuat progres pengumpulan soal...</p>
        </div>
      ) : subjectProgressRows.length === 0 ? (
        <div className="dash-card p-6 text-center">
          <i className="fas fa-inbox text-2xl text-slate-300" />
          <p className="text-xs text-slate-500 mt-2">Belum ada data mapel/kelas untuk ditampilkan.</p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1">
          {subjectProgressRows.map((subjectRow) => {
            const statusClass = getStatusClass(subjectRow.percent);
            const statusLabel = getStatusLabel(subjectRow.percent);
            return (
              <div key={subjectRow.subject} className="dash-card p-3">
                <div className="flex items-center justify-between flex-wrap gap-2.5 mb-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-800">{subjectRow.subject}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {subjectRow.questionCount} butir terdata, total {formatPoint(subjectRow.totalPoint)} / {formatPoint(subjectRow.targetPoint)} poin.
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <ProgressRing percent={subjectRow.percent} size={50} thickness={6} />
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusClass}`}>
                      {statusLabel}
                    </span>
                  </div>
                </div>

                <div className="mb-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 mb-1">
                    <span>Progres mapel</span>
                    <span>{formatPercent(subjectRow.percent)}</span>
                  </div>
                  <GradientProgressBar percent={subjectRow.percent} heightClass="h-1.5" />
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="min-w-full text-xs">
                    <thead className="bg-slate-50">
                      <tr className="text-slate-600">
                        <th className="text-left px-2.5 py-1.5 font-semibold">Kelas</th>
                        <th className="text-left px-2.5 py-1.5 font-semibold">Butir Soal</th>
                        <th className="text-left px-2.5 py-1.5 font-semibold">Poin</th>
                        <th className="text-left px-2.5 py-1.5 font-semibold">Target</th>
                        <th className="text-left px-2.5 py-1.5 font-semibold">Progres</th>
                        <th className="text-left px-2.5 py-1.5 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {subjectRow.classRows.map((classRow) => {
                        const classStatusClass = getStatusClass(classRow.percent);
                        const classStatusLabel = getStatusLabel(classRow.percent);
                        return (
                          <tr key={`${subjectRow.subject}-${classRow.kelas}`} className="border-t border-slate-100">
                            <td className="px-2.5 py-1.5 text-slate-700 font-medium">{classRow.kelas}</td>
                            <td className="px-2.5 py-1.5 text-slate-600">{classRow.questionCount}</td>
                            <td className="px-2.5 py-1.5 text-slate-700 font-semibold">{formatPoint(classRow.totalPoint)}</td>
                            <td className="px-2.5 py-1.5 text-slate-600">{formatPoint(classRow.targetPoint)}</td>
                            <td className="px-2.5 py-1.5 text-slate-700 font-semibold min-w-[160px]">
                              <div className="space-y-0.5">
                                <span>{formatPercent(classRow.percent)}</span>
                                <GradientProgressBar percent={classRow.percent} heightClass="h-1.5" />
                              </div>
                            </td>
                            <td className="px-2.5 py-1.5">
                              <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${classStatusClass}`}>
                                {classStatusLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
