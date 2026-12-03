'use client';
import { useEffect, useMemo, useState } from 'react';
import { SessionUser, Exam } from '@/types';
import type { ExamIntegritySummary } from '@/lib/exam-security';
import { getEffectiveEssayMaxPoint, getPredikat } from '@/lib/scoring';
import { formatDateTimeWib } from '@/lib/timezone';
import {
  extractConfigMap,
  getJenisUjianShortLabel,
  pickNonEmptyString,
  resolveActiveJenisUjian,
} from '@/lib/app-config-utils';
import ItemAnalysisView from './item-analysis-view';
import AuditTrailModal from './audit-trail-modal';
import { createAuthHeaders } from '@/lib/role-access';

interface StudentResult {
  responseId: string;
  studentId: string;
  name: string;
  class: string;
  score: number;
  startTime: string;
  submitTime: string;
  status: string;
  examId: string;
  integrity?: ExamIntegritySummary;
}

interface DetailData {
  response: {
    response_id?: string;
    answers_json: Record<string, unknown>;
    score: number;
    start_time: string;
    submit_time: string;
    status: string;
  };
  student: { nama: string; kelas: string };
  questions: Array<{
    question_id: string;
    type: string;
    content: string;
    options: unknown;
    correct_answer: string;
    point: number;
  }>;
  exam: { subject: string; kelas: string; start_date: string };
}

export default function HasilUjianPage() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [results, setResults] = useState<StudentResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [detailData, setDetailData] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showDetail, setShowDetail] = useState(false);
  const [detailFilterTab, setDetailFilterTab] = useState<'all' | 'wrong' | 'correct' | 'essay'>('all');

  // State penilaian esai
  const [essayScores, setEssayScores] = useState<Record<string, number>>({});
  const [savingEssay, setSavingEssay] = useState(false);
  const [essaySaved, setEssaySaved] = useState(false);
  const [activeResponseId, setActiveResponseId] = useState<string>('');
  const [selectedResponses, setSelectedResponses] = useState<Set<string>>(new Set());
  const [printingBatch, setPrintingBatch] = useState(false);
  const [mainTab, setMainTab] = useState<'rekap' | 'analisis'>('rekap');
  const [auditStudentId, setAuditStudentId] = useState<string | null>(null);
  const [printBrandFooter, setPrintBrandFooter] = useState('SIMUTU SMANSASIH');

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    async function loadExams() {
      try {
        const [res, cfgRes] = await Promise.all([
          fetch('/api/exams', { headers: createAuthHeaders(s) }),
          fetch('/api/config', { cache: 'no-store' }),
        ]);
        const data = await res.json();
        if (cfgRes.ok) {
          const cfgPayload = await cfgRes.json();
          const cfgMap = extractConfigMap(cfgPayload);
          const shortJenis = getJenisUjianShortLabel(resolveActiveJenisUjian(cfgMap));
          const footer = pickNonEmptyString(cfgMap.footer_name, cfgMap.app_name, 'SMANSASIH');
          setPrintBrandFooter(`${shortJenis} - ${footer}`);
        }
        const sorted = (Array.isArray(data) ? data : []).sort((a: Exam, b: Exam) => {
          const subCmp = String(a.subject || '').localeCompare(String(b.subject || ''), 'id', { sensitivity: 'base' });
          if (subCmp !== 0) return subCmp;
          return String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id', { sensitivity: 'base' });
        });
        setExams(sorted);
      } catch {
        setExams([]);
      }
    }

    void loadExams();
  }, []);

  useEffect(() => {
    const style = document.createElement('style');
    style.id = 'print-style';
    style.innerHTML = `
      @media print {
        @page { size: A4 portrait; margin: 8mm 10mm; }
        body * { display: none !important; }
        #print-root,
        #print-root * { display: block !important; }
        #print-root {
          position: fixed !important;
          top: 0 !important; left: 0 !important;
          width: 100% !important; height: auto !important;
          z-index: 999999 !important;
          background: white !important;
        }
        #print-root table { display: table !important; }
        #print-root thead { display: table-header-group !important; }
        #print-root tbody { display: table-row-group !important; }
        #print-root tr { display: table-row !important; }
        #print-root td, #print-root th { display: table-cell !important; }
        #print-root span, #print-root strong, #print-root em { display: inline !important; }
        #print-root img { display: inline-block !important; }
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      #print-root { display: none; }
    `;
    document.head.appendChild(style);
    return () => { document.getElementById('print-style')?.remove(); };
  }, []);

  useEffect(() => {
    if (!selectedExam) {
      setResults([]);
      return;
    }
    setFilterClass('');
    setFilterStatus('');
    setSelectedResponses(new Set());
    const s = (() => {
      try {
        const raw = sessionStorage.getItem('ujianSession');
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    })();
    if (!s) return;

    async function loadSelectedResults() {
      setLoading(true);
      try {
        const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${s.userID}&token=${s.token}`);
        const data = await res.json();
        const sorted = (Array.isArray(data) ? data : []).sort((a: StudentResult, b: StudentResult) => {
          const classCmp = String(a.class || '').localeCompare(String(b.class || ''), 'id', { numeric: true, sensitivity: 'base' });
          if (classCmp !== 0) return classCmp;
          return String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
        });
        setResults(sorted);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }

    void loadSelectedResults();
  }, [selectedExam]);

  async function loadDetail(responseId: string) {
    if (!session) return;
    setDetailLoading(true);
    setShowDetail(true);
    setActiveResponseId(responseId);
    setEssaySaved(false);
    setDetailFilterTab('all');

    try {
      const res = await fetch(`/api/responses/detail?responseId=${responseId}&userID=${session.userID}&token=${session.token}`);
      const data = await res.json();
      if (!res.ok || !data?.response) {
        setDetailData(null);
        setEssayScores({});
        alert(String(data?.error || data?.message || 'Gagal memuat detail jawaban siswa.'));
        setShowDetail(false);
        return;
      }
      setDetailData(data);

      // Load nilai esai yang sudah tersimpan
      if (data?.response?.answers_json) {
        const saved: Record<string, number> = {};
        const aj = data.response.answers_json as Record<string, unknown>;
        for (const [k, v] of Object.entries(aj)) {
          if (k.startsWith('__essay_score__')) {
            const qid = k.replace('__essay_score__', '');
            const parsed = parseFloat(String(v));
            if (Number.isFinite(parsed)) {
              saved[qid] = parsed;
            }
          }
        }
        setEssayScores(saved);
      } else {
        setEssayScores({});
      }
    } catch {
      setDetailData(null);
    } finally {
      setDetailLoading(false);
    }
  }

  async function saveEssayScores() {
    if (!session || !detailData || !activeResponseId) return;
    setSavingEssay(true);
    setEssaySaved(false);
    const res = await fetch('/api/responses/detail', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userID: session.userID,
        token: session.token,
        responseId: activeResponseId,
        essayScores,
      }),
    });
    const data = await res.json();
    if (data.success) {
      setEssaySaved(true);
      setResults(prev => prev.map(r =>
        r.responseId === activeResponseId ? { ...r, score: data.newScore } : r
      ));
      setDetailData(prev => prev
        ? { ...prev, response: { ...prev.response, score: data.newScore } }
        : prev
      );
      setTimeout(() => setEssaySaved(false), 3000);
    } else {
      alert('Gagal menyimpan: ' + data.message);
    }
    setSavingEssay(false);
  }

  function printDetail() {
    if (!detailData) return;
    const el = document.getElementById('print-content');
    if (!el) { alert('Konten belum siap. Tunggu sebentar lalu coba lagi.'); return; }

    const htmlContent = el.innerHTML;
    const printWindow = window.open('', '_blank', 'width=900,height=700');
    if (!printWindow) { alert('Popup diblokir browser. Izinkan popup untuk halaman ini.'); return; }

    printWindow.document.write(`<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Sertifikat Hasil Ujian - ${detailData.student?.nama || 'Siswa'}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 10px; color: #1e293b; background: white; padding: 12px 16px; }
    @page { size: A4 portrait; margin: 8mm 10mm; }
    @media print {
      body { padding: 0; }
      button { display: none !important; }
      .no-print { display: none !important; }
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    table { width: 100%; border-collapse: collapse; font-size: 9px; }
    thead { background: #1e3a8a; color: white; }
    th { padding: 4px 5px; text-align: left; border-right: 1px solid #3b5998; }
    td { padding: 4px 5px; border-bottom: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) { background: #f8fafc; }
    div { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  </style>
</head>
<body>
${htmlContent}
<script>
  window.onload = function() {
    window.addEventListener('afterprint', function() {
      window.close();
    });
    setTimeout(function() {
      window.print();
    }, 800);
  };
</script>
</body>
</html>`);
    printWindow.document.close();
  }

  function stripHtml(str: string) {
    return String(str || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  function truncateText(text: string, max = 60) {
    const clean = stripHtml(text);
    return clean.length > max ? `${clean.slice(0, max)}...` : clean;
  }

  function normalizeText(v: unknown): string {
    return stripHtml(String(v || '')).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function normalizeBSValue(v: unknown): 'benar' | 'salah' | '' {
    const t = normalizeText(v);
    if (!t) return '';
    if (t.includes('salah')) return 'salah';
    if (t.includes('tidak') && t.includes('sesuai')) return 'salah';
    if (t.includes('benar')) return 'benar';
    if (t.includes('sesuai')) return 'benar';
    return '';
  }

  function resolveOptionToken(opts: unknown, token: string): string {
    const arr = Array.isArray(opts) ? opts as string[] : [];
    const letters = ['A', 'B', 'C', 'D', 'E'];
    const t = String(token || '').trim();
    const letterIdx = letters.indexOf(t.toUpperCase());
    if (letterIdx >= 0 && arr[letterIdx]) return normalizeText(arr[letterIdx]);
    return normalizeText(t);
  }

  function getEssayPassThreshold(point: number): number {
    if (!Number.isFinite(point) || point <= 0) return 1;
    return Math.max(1, Math.ceil(point * (2 / 3)));
  }

  type AnswerPreviewSegment = { text: string; color: string };
  type AnswerPreviewResult = {
    text: string;
    color: string;
    isCorrect: boolean;
    segments?: AnswerPreviewSegment[];
    separator?: string;
  };

  function escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderAnswerSegmentsHtml(ans: AnswerPreviewResult): string {
    if (!ans.segments || ans.segments.length === 0) {
      return escapeHtml(ans.text);
    }
    const sep = escapeHtml(ans.separator ?? ', ');
    return ans.segments
      .map(seg => `<span style="color:${seg.color};font-weight:600;">${escapeHtml(seg.text)}</span>`)
      .join(`<span style="color:#94a3b8;">${sep}</span>`);
  }

  function getAnswerPreview(
    q: DetailData['questions'][0],
    rawAns: unknown,
    allAnswers: Record<string, unknown> = {}
  ): AnswerPreviewResult {
    if (rawAns === undefined || rawAns === null || rawAns === '') {
      return { text: 'Tidak dijawab', color: '#94a3b8', isCorrect: false };
    }

    if (q.type === 'PG') {
      const answer = String(rawAns);
      const ok = isCorrectPG(q, answer);
      return {
        text: truncateText(answer, 44),
        color: ok ? '#16a34a' : '#dc2626',
        isCorrect: ok,
      };
    }

    if (q.type === 'PG_KOMPLEKS') {
      const arr = Array.isArray(rawAns) ? rawAns as string[] : [];
      if (arr.length === 0) return { text: 'Tidak dijawab', color: '#94a3b8', isCorrect: false };
      let keyTokens: string[] = [];
      try {
        const parsed = JSON.parse(String(q.correct_answer || ''));
        if (Array.isArray(parsed)) keyTokens = parsed.map(v => String(v || ''));
      } catch {
        keyTokens = String(q.correct_answer || '').split(',').map(v => v.trim()).filter(Boolean);
      }
      const ansNorm = Array.from(new Set(arr.map(v => resolveOptionToken(q.options, String(v)))));
      const keyNorm = Array.from(new Set(keyTokens.map(v => resolveOptionToken(q.options, String(v)))));
      const ok = keyNorm.length > 0 && ansNorm.length === keyNorm.length && keyNorm.every(v => ansNorm.includes(v));
      const segments: AnswerPreviewSegment[] = arr.map(v => {
        const tokenNorm = resolveOptionToken(q.options, String(v));
        const itemOk = keyNorm.includes(tokenNorm);
        return {
          text: truncateText(String(v), 22),
          color: itemOk ? '#16a34a' : '#dc2626',
        };
      });
      return {
        text: segments.map(s => s.text).join(', '),
        color: ok ? '#16a34a' : '#dc2626',
        isCorrect: ok,
        segments,
        separator: ', ',
      };
    }

    if (q.type === 'BS') {
      const ansObj = typeof rawAns === 'object' && rawAns ? rawAns as Record<string, string> : {};
      let keyObj: Record<string, string> = {};
      try {
        const parsed = JSON.parse(String(q.correct_answer || '{}'));
        if (parsed && typeof parsed === 'object') keyObj = parsed as Record<string, string>;
      } catch {
        keyObj = {};
      }
      const totalRows = Math.max(
        Array.isArray(q.options) ? (q.options as unknown[]).length : 0,
        Object.keys(keyObj).length
      );
      const ok = totalRows > 0 && Array.from({ length: totalRows }).every((_, i) => {
        const a = normalizeBSValue(ansObj[i]);
        const k = normalizeBSValue(keyObj[i]);
        return !!a && !!k && a === k;
      });
      const entries = Object.entries(ansObj);
      if (entries.length === 0) {
        return { text: 'Tidak dijawab', color: '#94a3b8', isCorrect: false };
      }
      const segments: AnswerPreviewSegment[] = entries.map(([idx, val]) => {
        const a = normalizeBSValue(val);
        const k = normalizeBSValue(keyObj[idx]);
        const itemOk = !!a && !!k && a === k;
        return {
          text: `${Number(idx) + 1}:${val}`,
          color: itemOk ? '#16a34a' : '#dc2626',
        };
      });
      return {
        text: truncateText(segments.map(s => s.text).join(' | '), 56),
        color: ok ? '#16a34a' : '#dc2626',
        isCorrect: ok,
        segments,
        separator: ' | ',
      };
    }

    if (q.type === 'JODOH') {
      const ansObj = typeof rawAns === 'object' && rawAns ? rawAns as Record<string, string> : {};
      const pairs = Array.isArray(q.options) ? q.options as Array<{ q: string; a: string }> : [];
      const pairByNormQ = new Map(pairs.map(p => [normalizeText(p.q), p]));
      const ansByNormK = new Map(Object.entries(ansObj).map(([k, v]) => [normalizeText(k), String(v ?? '')]));
      const ok = pairs.length > 0 && pairs.every(p => {
        const chosen = ansObj[p.q] !== undefined ? ansObj[p.q] : (ansByNormK.get(normalizeText(p.q)) ?? '');
        return normalizeText(chosen) !== '' && normalizeText(chosen) === normalizeText(p.a);
      });
      const entries = Object.entries(ansObj);
      if (entries.length === 0) {
        return { text: 'Tidak dijawab', color: '#94a3b8', isCorrect: false };
      }
      const segments: AnswerPreviewSegment[] = entries.map(([k, v]) => {
        const matchedPair = pairs.find(p => p.q === k) || pairByNormQ.get(normalizeText(k));
        const itemOk = Boolean(
          matchedPair &&
          normalizeText(String(v)) !== '' &&
          normalizeText(String(v)) === normalizeText(matchedPair.a)
        );
        return {
          text: `${truncateText(k, 10)}->${truncateText(String(v), 10)}`,
          color: itemOk ? '#16a34a' : '#dc2626',
        };
      });
      return {
        text: truncateText(segments.map(s => s.text).join(', '), 56),
        color: ok ? '#16a34a' : '#dc2626',
        isCorrect: ok,
        segments,
        separator: ', ',
      };
    }

    const ansText = truncateText(String(rawAns), 82);
    const scoreKey = `__essay_score__${q.question_id}`;
    const manualScoreRaw = allAnswers[scoreKey];
    const hasManualScore =
      manualScoreRaw !== undefined &&
      manualScoreRaw !== null &&
      String(manualScoreRaw).trim() !== '';
    const manualScore = hasManualScore ? Number(manualScoreRaw) : NaN;

    let ok: boolean;
    if (Number.isFinite(manualScore)) {
      ok = manualScore >= getEssayPassThreshold(getEffectiveEssayMaxPoint(q.point));
    } else if (String(q.correct_answer || '').trim()) {
      ok = normalizeText(rawAns) === normalizeText(q.correct_answer);
    } else {
      return { text: ansText, color: '#94a3b8', isCorrect: false };
    }

    return { text: ansText, color: ok ? '#16a34a' : '#dc2626', isCorrect: ok };
  }

  function hasAnswerValue(v: unknown): boolean {
    if (v === undefined || v === null) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') return Object.keys(v as Record<string, unknown>).length > 0;
    return true;
  }

  function typeLabel(type: string): string {
    return ({
      PG: 'Pilihan Ganda',
      PG_KOMPLEKS: 'PG Kompleks',
      BS: 'Benar/Salah',
      JODOH: 'Menjodohkan',
      Esai: 'Esai',
    } as Record<string, string>)[type] || type;
  }

  const interpretasiNilaiRows = [
    { range: '85 - 100', kategori: 'Sangat Baik' },
    { range: '76 - 84', kategori: 'Baik' },
    { range: '55 - 75', kategori: 'Cukup' },
    { range: '< 55', kategori: 'Kurang' },
  ];

  function buildAnswerSummary(
    questions: Array<{ question_id: string; type: string }>,
    answers: Record<string, unknown>
  ) {
    const total = questions.length;
    const answered = questions.filter(q => hasAnswerValue(answers[q.question_id])).length;
    const byType = questions.reduce((acc, q) => {
      acc[q.type] = (acc[q.type] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    return { total, answered, unanswered: Math.max(0, total - answered), byType };
  }

  function buildObjectiveTypeSummary(
    questions: DetailData['questions'],
    answers: Record<string, unknown>
  ) {
    const summaryMap = new Map<string, { type: string; correct: number; total: number }>();

    for (const q of questions) {
      if (q.type === 'Esai') continue;
      const prev = summaryMap.get(q.type) || { type: q.type, correct: 0, total: 0 };
      prev.total += 1;
      const preview = getAnswerPreview(q, answers[q.question_id], answers);
      if (preview.color === '#16a34a') prev.correct += 1;
      summaryMap.set(q.type, prev);
    }

    const ordered = Array.from(summaryMap.values()).sort((a, b) => {
      const order = ['PG', 'PG_KOMPLEKS', 'BS', 'JODOH'];
      const idxA = order.indexOf(a.type);
      const idxB = order.indexOf(b.type);
      if (idxA === -1 && idxB === -1) return a.type.localeCompare(b.type);
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });

    const total = ordered.reduce((sum, item) => sum + item.total, 0);
    const correct = ordered.reduce((sum, item) => sum + item.correct, 0);

    return { items: ordered, total, correct };
  }

  function isCorrectPG(q: DetailData['questions'][0], answer: string): boolean {
    const cleanAns = stripHtml(answer).toLowerCase();
    const cleanKey = stripHtml(q.correct_answer).toLowerCase();
    const letters = ['A', 'B', 'C', 'D', 'E'];
    const keyIdx = letters.indexOf(cleanKey.toUpperCase());
    if (keyIdx >= 0) {
      const arr = Array.isArray(q.options) ? q.options as string[] : [];
      if (arr[keyIdx]) return cleanAns === stripHtml(String(arr[keyIdx])).toLowerCase();
    }
    return cleanAns === cleanKey;
  }

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    results.forEach((r) => {
      const c = r.class?.trim();
      if (c) set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [results]);

  const anomalyCount = useMemo(
    () => results.filter((r) => r.integrity && r.integrity.riskLevel !== 'normal').length,
    [results]
  );

  const normalizedSearch = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    return results
      .filter((r) => {
        const matchSearch =
          !normalizedSearch ||
          r.name?.toLowerCase().includes(normalizedSearch) ||
          r.studentId?.toLowerCase().includes(normalizedSearch) ||
          r.class?.toLowerCase().includes(normalizedSearch);
        const matchClass = !filterClass || r.class === filterClass;
        const matchStatus =
          !filterStatus ||
          (filterStatus === '__ANOMALY__'
            ? Boolean(r.integrity && r.integrity.riskLevel !== 'normal')
            : r.status === filterStatus);
        return matchSearch && matchClass && matchStatus;
      })
      .sort((a, b) => {
        const classCmp = String(a.class || '').localeCompare(String(b.class || ''), 'id', { numeric: true, sensitivity: 'base' });
        if (classCmp !== 0) return classCmp;
        return String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
      });
  }, [results, normalizedSearch, filterClass, filterStatus]);

  async function printBatch(responseIds: string[]) {
    if (!session || responseIds.length === 0) return;
    setPrintingBatch(true);

    try {
      const allDetails = await Promise.all(
        responseIds.map(async (id) => {
          const res = await fetch(`/api/responses/detail?responseId=${id}&userID=${session.userID}&token=${session.token}`);
          return res.json();
        })
      );

      const htmlParts: string[] = [];
      for (let i = 0; i < allDetails.length; i++) {
        const data = allDetails[i];
        if (!data?.response) continue;
        const studentName = data?.student?.nama || 'Unknown';
        const studentClass = data?.student?.kelas || '-';

        const p = getPredikat(data.response.score);
        const answers = data.response.answers_json as Record<string, unknown>;
        const objectiveSummary = buildObjectiveTypeSummary(data.questions || [], answers);
        const objectiveTypeCards = objectiveSummary.items
          .map((item) => `
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:8px;text-align:center;">
              <div style="font-size:13px;font-weight:bold;color:#16a34a;">${item.correct}/${item.total}</div>
              <div style="font-size:9px;color:#64748b;">${typeLabel(item.type)} Benar</div>
            </div>
          `)
          .join('');
        const answerSummary = buildAnswerSummary(data.questions || [], answers);
        const typeSummaryRows = Object.entries(answerSummary.byType)
          .map(([t, count]) => `
            <tr>
              <td style="padding:4px 6px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:9px;color:#334155;">${typeLabel(t)}</td>
              <td style="padding:4px 6px;text-align:center;border-bottom:1px solid #e2e8f0;font-size:9px;color:#475569;font-weight:bold;">${count}</td>
            </tr>
          `)
          .join('');
        const interpretasiRows = interpretasiNilaiRows
          .map((row, idx) => `
            <tr style="background:${idx % 2 ? '#f8fafc' : 'white'};">
              <td style="padding:4px 6px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:9px;color:#334155;">${row.range}</td>
              <td style="padding:4px 6px;border-bottom:1px solid #e2e8f0;font-size:9px;color:#334155;">${row.kategori}</td>
            </tr>
          `)
          .join('');
        const detailRows = (data.questions || []).map((q: DetailData['questions'][0], idx: number) => {
          const answerCell = getAnswerPreview(q, answers[q.question_id], answers);
          const hasSegments = Boolean(answerCell.segments && answerCell.segments.length > 0);
          return `
            <tr style="background:${idx % 2 ? '#f8fafc' : 'white'};">
              <td style="padding:2px 4px;text-align:center;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:8px;color:#64748b;width:6%;">${idx + 1}</td>
              <td style="padding:2px 4px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:8px;color:#334155;width:12%;white-space:nowrap;">${typeLabel(q.type)}</td>
              <td style="padding:2px 4px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:8px;color:#334155;width:42%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(truncateText(q.content, 68))}</td>
              <td style="padding:2px 4px;border-bottom:1px solid #e2e8f0;font-size:8px;color:${answerCell.color};width:40%;${hasSegments ? 'white-space:normal;word-break:break-word;line-height:1.35;' : 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'}">${renderAnswerSegmentsHtml(answerCell)}</td>
            </tr>
          `;
        }).join('');

        htmlParts.push(`
          <div class="student-sheet" style="font-family:Arial,sans-serif;padding:14px 18px;">
            <div style="text-align:center;border-bottom:2px solid #1e3a8a;padding-bottom:8px;margin-bottom:10px;">
              <img src="/logosekolah.png" alt="Logo Sekolah" style="width:54px;height:54px;object-fit:contain;display:block;margin:0 auto 4px;" />
              <div style="font-size:14px;font-weight:bold;color:#1e3a8a;">Sertifikat Hasil Ujian</div>
              <div style="font-size:14px;font-weight:bold;color:#1e3a8a;margin-top:1px;">SMA NEGERI 1 SUMBERASIH</div>
              <div style="font-size:12px;font-weight:bold;color:#1e293b;margin-top:2px;">
                ${data.exam?.subject || ''} - Kelas ${data.exam?.kelas || ''}
              </div>
            </div>
            <div style="font-size:10px;font-weight:bold;color:#1e3a8a;margin-bottom:5px;border-bottom:1px solid #1e3a8a;padding-bottom:3px;">
              IDENTITAS PESERTA UJIAN
            </div>
            <table style="width:100%;margin-bottom:8px;font-size:10px;border-collapse:collapse;">
              <tbody>
                <tr>
                  <td style="width:22%;color:#64748b;padding-bottom:2px;">Nama Siswa</td>
                  <td style="width:2%;">:</td>
                  <td style="font-weight:bold;color:#1e293b;">${studentName}</td>
                  <td style="width:18%;color:#64748b;">Kelas</td>
                  <td style="width:2%;">:</td>
                  <td style="font-weight:bold;color:#1e293b;">${studentClass}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;">Waktu Mulai</td>
                  <td>:</td>
                  <td style="color:#1e293b;">${formatDateTimeWib(data.response.start_time)}</td>
                  <td style="color:#64748b;">Waktu Selesai</td>
                  <td>:</td>
                  <td style="color:#1e293b;">${formatDateTimeWib(data.response.submit_time)}</td>
                </tr>
              </tbody>
            </table>
            <div style="display:flex;gap:8px;margin-bottom:10px;align-items:stretch;">
              <div style="flex:1;background:${p.bg};border:2px solid ${p.border};border-radius:8px;padding:8px;text-align:center;">
                <div style="font-size:26px;font-weight:bold;color:${p.color};line-height:1;">${data.response.score}</div>
                <div style="font-size:9px;color:#64748b;margin-top:2px;">NILAI AKHIR</div>
              </div>
              <div style="flex:2.5;background:${p.bg};border:2px solid ${p.border};border-radius:8px;padding:8px 12px;">
                <div style="font-size:13px;font-weight:bold;color:${p.color};">${p.label}</div>
                <div style="font-size:10px;color:#64748b;margin-top:1px;">${p.keterangan}</div>
                <div style="margin-top:5px;background:#e2e8f0;border-radius:4px;height:5px;overflow:hidden;">
                  <div style="width:${data.response.score}%;background:${p.color};height:5px;border-radius:4px;"></div>
                </div>
              </div>
              <div style="flex:2;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;">
                ${objectiveTypeCards}
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:8px;align-items:start;">
              <div>
                <div style="font-size:10px;font-weight:bold;color:#1e3a8a;margin-bottom:5px;border-bottom:1px solid #1e3a8a;padding-bottom:3px;">
                  SEBARAN SOAL
                </div>
                <table style="width:100%;border-collapse:collapse;font-size:9px;">
                  <thead>
                    <tr style="background:#1e3a8a;color:white;">
                      <th style="padding:4px 6px;text-align:left;width:78%;border-right:1px solid #3b5998;">Tipe Soal</th>
                      <th style="padding:4px 6px;text-align:center;width:22%;">Jumlah</th>
                    </tr>
                  </thead>
                  <tbody>${typeSummaryRows}</tbody>
                </table>
              </div>
              <div>
                <div style="font-size:10px;font-weight:bold;color:#1e3a8a;margin-bottom:5px;border-bottom:1px solid #1e3a8a;padding-bottom:3px;">
                  INTERPRETASI NILAI
                </div>
                <table style="width:100%;border-collapse:collapse;font-size:9px;">
                  <thead>
                    <tr style="background:#1e3a8a;color:white;">
                      <th style="padding:4px 6px;text-align:left;width:50%;border-right:1px solid #3b5998;">Rentang Nilai</th>
                      <th style="padding:4px 6px;text-align:left;width:50%;">Kategori</th>
                    </tr>
                  </thead>
                  <tbody>${interpretasiRows}</tbody>
                </table>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:8px;">
              <div style="border:1px solid #e2e8f0;border-radius:7px;padding:6px;text-align:center;background:#f8fafc;">
                <div style="font-size:13px;font-weight:bold;color:#334155;">${answerSummary.total}</div>
                <div style="font-size:8px;color:#64748b;">Total Soal</div>
              </div>
              <div style="border:1px solid #bbf7d0;border-radius:7px;padding:6px;text-align:center;background:#f0fdf4;">
                <div style="font-size:13px;font-weight:bold;color:#16a34a;">${answerSummary.answered}</div>
                <div style="font-size:8px;color:#64748b;">Terjawab</div>
              </div>
              <div style="border:1px solid #fecaca;border-radius:7px;padding:6px;text-align:center;background:#fef2f2;">
                <div style="font-size:13px;font-weight:bold;color:#dc2626;">${answerSummary.unanswered}</div>
                <div style="font-size:8px;color:#64748b;">Belum</div>
              </div>
              <div style="border:1px solid #bfdbfe;border-radius:7px;padding:6px;text-align:center;background:#eff6ff;">
                <div style="font-size:13px;font-weight:bold;color:#297bbf;">${objectiveSummary.correct}/{objectiveSummary.total}</div>
                <div style="font-size:8px;color:#64748b;">Objektif Benar</div>
              </div>
            </div>
            <div style="font-size:10px;font-weight:bold;color:#1e3a8a;margin-top:8px;margin-bottom:5px;border-bottom:1px solid #1e3a8a;padding-bottom:3px;">
              REKAM JAWABAN SISWA
            </div>
            <table style="width:100%;border-collapse:collapse;font-size:8px;table-layout:fixed;">
              <thead>
                <tr style="background:#1e3a8a;color:white;">
                  <th style="padding:3px 4px;text-align:center;width:6%;border-right:1px solid #3b5998;">No</th>
                  <th style="padding:3px 4px;text-align:left;width:12%;border-right:1px solid #3b5998;">Tipe</th>
                  <th style="padding:3px 4px;text-align:left;width:42%;border-right:1px solid #3b5998;">Pertanyaan</th>
                  <th style="padding:3px 4px;text-align:left;width:40%;">Jawaban Siswa</th>
                </tr>
              </thead>
              <tbody>${detailRows}</tbody>
            </table>
            <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:flex-end;">
              <div style="font-size:8px;color:#94a3b8;">Dicetak: ${formatDateTimeWib(new Date())} - ${printBrandFooter}</div>
              <div style="text-align:center;">
                <div style="font-size:9px;color:#64748b;margin-bottom:28px;">Tanda Tangan Guru</div>
                <div style="border-top:1px solid #334155;width:120px;font-size:8px;color:#64748b;padding-top:2px;">(________________)</div>
              </div>
            </div>
          </div>
        `);
      }

      if (htmlParts.length === 0) {
        alert('Tidak ada data yang bisa dicetak.');
        setPrintingBatch(false);
        return;
      }

      const printWindow = window.open('', '_blank', 'width=900,height=700');
      if (!printWindow) { alert('Popup diblokir browser. Izinkan popup untuk halaman ini.'); setPrintingBatch(false); return; }

      printWindow.document.write(`<!DOCTYPE html>
<html lang="id"><head>
  <meta charset="UTF-8"/>
  <title>Sertifikat Hasil Ujian - ${allDetails.length} Siswa</title>
  <style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family:Arial,sans-serif; background:white; }
    .student-sheet { break-after: page; page-break-after: always; }
    .student-sheet:last-child { break-after: auto; page-break-after: auto; }
    @page { size:A4 portrait; margin:8mm 10mm; }
    @media print {
      -webkit-print-color-adjust:exact;
      print-color-adjust:exact;
      .student-sheet { page-break-inside: avoid; break-inside: avoid-page; }
    }
  </style>
</head><body>
${htmlParts.join('')}
<script>
  window.onload = function() {
    window.addEventListener('afterprint', function() {
      window.close();
    });
    setTimeout(function() { window.print(); }, 900);
  };
</script>
</body></html>`);
      printWindow.document.close();

    } catch (err) {
      alert('Gagal memuat data: ' + String(err));
    }
    setPrintingBatch(false);
  }

  // Cek apakah ujian punya soal esai
  const hasEssay = detailData?.questions.some(q => q.type === 'Esai') ?? false;
  const esaiQuestions = detailData?.questions.filter(q => q.type === 'Esai') ?? [];
  const allEssayScored = esaiQuestions.length > 0 &&
    esaiQuestions.every(q => essayScores[q.question_id] !== undefined);

  return (
    <>
      <div className="h-full flex flex-col min-h-0 space-y-2 fade-in">
        {/* Header + Tabs Segaris */}
        <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg sm:text-xl font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-clipboard-list text-blue-600 text-base sm:text-lg" /> Koreksi &amp; Jawaban
            </h1>
            <span className="hidden xl:inline text-xs text-slate-400">| Detail jawaban, penilaian esai &amp; analisis butir</span>
          </div>

          {selectedExam && (
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-fit flex-shrink-0 border border-slate-200/80">
              <button
                onClick={() => setMainTab('rekap')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                  mainTab === 'rekap'
                    ? 'bg-white text-blue-700 shadow-xs border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <i className="fas fa-users-rectangle text-xs" />
                <span>Rekap Siswa</span>
                <span className="px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded-full text-[10px] font-extrabold">
                  {results.length}
                </span>
              </button>

              <button
                onClick={() => setMainTab('analisis')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                  mainTab === 'analisis'
                    ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <i className="fas fa-chart-pie text-xs" />
                <span>Analisis Butir Soal</span>
              </button>
            </div>
          )}
        </div>

        {/* Selector & Filter Segaris */}
        <div className="dash-card px-3 py-2 flex-shrink-0">
          <div className="flex flex-col md:flex-row gap-1.5 items-stretch md:items-center">
            <select
              value={selectedExam}
              onChange={e => setSelectedExam(e.target.value)}
              className="h-8 text-xs font-semibold rounded-lg border border-slate-300 bg-white px-2.5 text-slate-800 focus:outline-none focus:border-indigo-500 flex-1 min-w-[200px]"
            >
              <option value="">-- Pilih Ujian --</option>
              {exams.map(e => <option key={e.exam_id} value={e.exam_id}>{e.subject} - {e.kelas}</option>)}
            </select>
            {results.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {classOptions.length > 0 && (
                  <select
                    value={filterClass}
                    onChange={e => setFilterClass(e.target.value)}
                    className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 min-w-[120px]"
                  >
                    <option value="">Semua Kelas ({classOptions.length})</option>
                    {classOptions.map(cls => (
                      <option key={cls} value={cls}>Kelas {cls}</option>
                    ))}
                  </select>
                )}
                <select
                  value={filterStatus}
                  onChange={e => setFilterStatus(e.target.value)}
                  className="h-8 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2 text-slate-700 min-w-[120px]"
                >
                  <option value="">Semua Status</option>
                  <option value="Completed">Selesai</option>
                  <option value="In Progress">Sedang Ujian</option>
                  <option value="Curang">Curang</option>
                  {anomalyCount > 0 && (
                    <option value="__ANOMALY__">Perlu Audit / Anomali ({anomalyCount})</option>
                  )}
                </select>
                {mainTab === 'rekap' && (
                  <div className="relative min-w-[160px] flex-1 sm:flex-none">
                    <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-[11px]" />
                    <input
                      type="text"
                      placeholder="Cari siswa / NIS..."
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      className="h-8 w-full sm:w-44 text-xs rounded-lg border border-slate-300 bg-white pl-7 pr-2.5 text-slate-700 focus:outline-none focus:border-indigo-500"
                      style={{ userSelect: 'text' } as React.CSSProperties}
                    />
                  </div>
                )}
                {(filterClass || filterStatus || search) && (
                  <button
                    onClick={() => { setFilterClass(''); setFilterStatus(''); setSearch(''); }}
                    className="h-8 text-xs px-2.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center gap-1"
                    title="Reset Filter"
                  >
                    <i className="fas fa-rotate-left text-[11px]" /> Reset
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {selectedExam && mainTab === 'analisis' && (
          <ItemAnalysisView
            examId={selectedExam}
            session={session!}
            availableClasses={classOptions}
          />
        )}

        {selectedExam && mainTab === 'rekap' && results.length > 0 && (
          <div className="dash-card dash-card-table flex-1 flex flex-col min-h-0">
            <div className="px-3 py-1.5 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap flex-shrink-0 bg-white/95 z-10">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-bold text-slate-700 font-heading flex items-center gap-1.5 text-xs sm:text-sm">
                  <i className="fas fa-users text-blue-500" /> Daftar Siswa
                  <span className="bg-blue-100 text-blue-700 text-[11px] font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
                </h2>
                <button
                  onClick={() => {
                    if (selectedResponses.size === filtered.length) {
                      setSelectedResponses(new Set());
                    } else {
                      setSelectedResponses(new Set(filtered.map(r => r.responseId)));
                    }
                  }}
                  className="text-[11px] font-semibold px-2.5 py-1 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 transition-all">
                  {selectedResponses.size === filtered.length && filtered.length > 0 ? 'Batal Semua' : 'Pilih Semua'}
                </button>
                {selectedResponses.size > 0 && (
                  <button
                    onClick={() => printBatch(Array.from(selectedResponses))}
                    disabled={printingBatch}
                    className="flex items-center justify-center gap-1.5 px-3 py-1 rounded-md bg-blue-500 text-white text-[11px] font-semibold hover:bg-blue-600 disabled:opacity-50 transition-all">
                    {printingBatch
                      ? <><i className="fas fa-circle-notch fa-spin" /> Memproses...</>
                      : <><i className="fas fa-print" /> Cetak {selectedResponses.size} Siswa</>
                    }
                  </button>
                )}
              </div>
            </div>
            {filtered.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">
                Tidak ada siswa yang sesuai pencarian atau filter yang dipilih.
              </div>
            ) : (
              <>
                <div className="md:hidden flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5">
                  {filtered.map(r => {
                    const p = getPredikat(r.score);
                    const selected = selectedResponses.has(r.responseId);

                    return (
                      <div key={r.responseId} className={`rounded-xl border p-2.5 space-y-2 ${selected ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'}`}>
                        <div className="flex items-start gap-2">
                          <input type="checkbox"
                            checked={selected}
                            onChange={() => {
                              setSelectedResponses(prev => {
                                const next = new Set(prev);
                                if (next.has(r.responseId)) next.delete(r.responseId);
                                else next.add(r.responseId);
                                return next;
                              });
                            }}
                            className="w-4 h-4 accent-blue-500 cursor-pointer mt-1"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-slate-800 text-sm truncate">{r.name}</p>
                            <p className="text-xs text-slate-400 truncate">{r.studentId}</p>
                          </div>
                          <span className="font-bold text-lg font-heading" style={{ color: p.color }}>
                            {r.score}<span className="text-[11px] text-slate-400 font-normal">/100</span>
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-600">Kelas <span className="font-semibold">{r.class}</span></span>
                          <span className="text-slate-400 truncate">
                            {r.integrity?.elapsedLabel && r.integrity.elapsedLabel !== '-' ? `Durasi ${r.integrity.elapsedLabel} • ` : ''}
                            {r.submitTime || '-'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`badge ${
                            r.status === 'Completed' ? 'bg-green-100 text-green-700' :
                            r.status === 'Curang' ? 'bg-red-100 text-red-700' :
                            'bg-amber-100 text-amber-700'
                          }`}>
                            {r.status}
                          </span>
                          <span className="inline-flex text-xs font-bold px-2 py-0.5 rounded-lg"
                            style={{ background: p.bg, color: p.color, border: `1px solid ${p.border}` }}>
                            {p.label}
                          </span>
                          {r.integrity?.flags?.filter((f) => f.code !== 'STATUS_CURANG').map((flag) => (
                            <span
                              key={flag.code}
                              title={flag.detail}
                              className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border ${
                                flag.severity === 'high'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              <i className="fas fa-triangle-exclamation" />
                              {flag.label}
                            </span>
                          ))}
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button onClick={() => loadDetail(r.responseId)}
                            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 text-xs font-semibold transition-all">
                            <i className="fas fa-eye" /> Detail & Nilai
                          </button>
                          <button onClick={() => setAuditStudentId(r.studentId)}
                            className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-xs font-semibold transition-all">
                            <i className="fas fa-fingerprint text-indigo-500" /> Audit Trail
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                  <table className="table-modern min-w-[760px]">
                    <thead className="sticky top-0 bg-slate-50/95 backdrop-blur z-10">
                      <tr>
                        <th className="w-10"></th>
                        <th>Nama Siswa</th>
                        <th>Kelas</th>
                        <th>Nilai</th>
                        <th>Predikat</th>
                        <th>Status</th>
                        <th>Selesai</th>
                        <th>Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map(r => {
                        const p = getPredikat(r.score);
                        return (
                          <tr key={r.responseId} className={selectedResponses.has(r.responseId) ? 'bg-blue-50/60' : ''}>
                            <td>
                              <input type="checkbox"
                                checked={selectedResponses.has(r.responseId)}
                                onChange={() => {
                                  setSelectedResponses(prev => {
                                    const next = new Set(prev);
                                    if (next.has(r.responseId)) next.delete(r.responseId);
                                    else next.add(r.responseId);
                                    return next;
                                  });
                                }}
                                className="w-4 h-4 accent-blue-500 cursor-pointer"
                              />
                            </td>
                            <td>
                              <div className="font-semibold text-slate-800 text-sm">{r.name}</div>
                              <div className="text-xs text-slate-400">{r.studentId}</div>
                            </td>
                            <td className="text-sm font-medium text-slate-600">{r.class}</td>
                            <td>
                              <span className="font-bold text-lg font-heading" style={{ color: p.color }}>
                                {r.score}<span className="text-xs text-slate-400 font-normal">/100</span>
                              </span>
                            </td>
                            <td>
                              <span className="text-xs font-bold px-2 py-1 rounded-lg"
                                style={{ background: p.bg, color: p.color, border: `1px solid ${p.border}` }}>
                                {p.label}
                              </span>
                            </td>
                            <td>
                              <div className="flex flex-col gap-1 items-start">
                                <span className={`badge ${
                                  r.status === 'Completed' ? 'bg-green-100 text-green-700' :
                                  r.status === 'Curang' ? 'bg-red-100 text-red-700' :
                                  'bg-amber-100 text-amber-700'
                                }`}>
                                  {r.status}
                                </span>
                                {r.integrity?.flags?.filter((f) => f.code !== 'STATUS_CURANG').map((flag) => (
                                  <span
                                    key={flag.code}
                                    title={flag.detail}
                                    className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md border ${
                                      flag.severity === 'high'
                                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}
                                  >
                                    <i className="fas fa-triangle-exclamation" />
                                    {flag.label}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="text-xs text-slate-500">
                              <div>{r.submitTime || '-'}</div>
                              {r.integrity?.elapsedLabel && r.integrity.elapsedLabel !== '-' && (
                                <div className="text-[11px] text-slate-400">Durasi: {r.integrity.elapsedLabel}</div>
                              )}
                            </td>
                            <td className="whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button onClick={() => loadDetail(r.responseId)}
                                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 text-xs font-semibold transition-all"
                                  title="Lihat lembar jawaban & penilaian">
                                  <i className="fas fa-eye" /> Detail
                                </button>
                                <button onClick={() => setAuditStudentId(r.studentId)}
                                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-xs font-semibold transition-all"
                                  title="Forensik Rekam Jejak Digital & Timeline Siswa">
                                  <i className="fas fa-fingerprint text-indigo-500" /> Audit
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {!loading && selectedExam && mainTab === 'rekap' && results.length === 0 && (
          <div className="dash-card p-8 text-center text-slate-400">
            <i className="fas fa-inbox text-4xl mb-2 block" />
            Belum ada peserta yang mengerjakan ujian ini.
          </div>
        )}
      </div>

      {/* Modal detail */}
      {showDetail && (
        <div className="fixed inset-0 z-[1000] flex items-start justify-center p-3 pt-4 overflow-y-auto no-print">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowDetail(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl mb-6">

            {/* Toolbar */}
            <div className="no-print flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 p-3 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl z-10">
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-file-alt text-blue-500" /> Detail Jawaban Siswa
              </h3>
              <div className="w-full sm:w-auto flex items-center justify-end gap-2">
                <button onClick={printDetail}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-xl bg-blue-500 text-white text-xs font-semibold hover:bg-blue-600 transition-all">
                  <i className="fas fa-print" /> Cetak Lembar Siswa
                </button>
                <button onClick={() => setShowDetail(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                  <i className="fas fa-times" />
                </button>
              </div>
            </div>

            {detailLoading ? (
              <div className="p-8 text-center text-slate-400">
                <i className="fas fa-circle-notch fa-spin text-2xl mb-2 block" />
                Memuat detail jawaban...
              </div>
            ) : detailData && detailData.response && Array.isArray(detailData.questions) && (() => {
              const p = getPredikat(detailData.response.score);
              const answers = detailData.response.answers_json as Record<string, unknown>;
              const objectiveSummary = buildObjectiveTypeSummary(detailData.questions, answers);
              const answerSummary = buildAnswerSummary(detailData.questions, answers);
              const typeEntries = Object.entries(answerSummary.byType);

              const correctCount = detailData.questions.filter(q => {
                const ans = getAnswerPreview(q, answers[q.question_id], answers);
                return ans.isCorrect;
              }).length;
              const wrongCount = detailData.questions.filter(q => {
                const ans = getAnswerPreview(q, answers[q.question_id], answers);
                return !ans.isCorrect && q.type !== 'Esai';
              }).length;
              const essayCount = detailData.questions.filter(q => q.type === 'Esai').length;

              const filteredQuestionsForView = detailData.questions.filter(q => {
                const ans = getAnswerPreview(q, answers[q.question_id], answers);
                if (detailFilterTab === 'wrong') return !ans.isCorrect && q.type !== 'Esai';
                if (detailFilterTab === 'correct') return ans.isCorrect;
                if (detailFilterTab === 'essay') return q.type === 'Esai';
                return true;
              });

              return (
                <div>
                  {/* Panel penilaian esai (hanya tampil jika ada soal esai) */}
                  {hasEssay && (
                    <div className="no-print m-3 bg-amber-50 border border-amber-200 rounded-2xl p-4">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="font-bold text-amber-800 flex items-center gap-2">
                          <i className="fas fa-pen-fancy text-amber-500" />
                          Penilaian Soal Esai
                          <span className="text-xs font-normal text-amber-600">
                            ({esaiQuestions.length} soal - dinilai manual)
                          </span>
                        </h4>
                        <div className="flex items-center gap-2">
                          {essaySaved && (
                            <span className="text-green-600 text-sm font-semibold flex items-center gap-1 fade-in">
                              <i className="fas fa-check-circle" /> Tersimpan!
                            </span>
                          )}
                          <button
                            onClick={saveEssayScores}
                            disabled={savingEssay || esaiQuestions.length === 0}
                            className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 disabled:opacity-50 transition-all"
                          >
                            {savingEssay
                              ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>
                              : <><i className="fas fa-save" /> Simpan Nilai Esai</>
                            }
                          </button>
                        </div>
                      </div>

                      <div className="space-y-3">
                        {esaiQuestions.map((q, idx) => {
                          const effectiveMax = getEffectiveEssayMaxPoint(q.point);
                          const jawabanSiswa = answers[q.question_id];
                          const currentScore = essayScores[q.question_id];
                          const safeCurrentScore = Number.isFinite(currentScore) ? currentScore : undefined;
                          return (
                            <div key={q.question_id} className="bg-white rounded-xl border border-amber-100 p-3">
                              <div className="flex items-start justify-between gap-3 mb-2.5">
                                <div className="flex-1">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-xs font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded">
                                      Esai #{idx + 1}
                                    </span>
                                    <span className="text-xs text-slate-400">
                                      Maks. {effectiveMax} poin{Number(q.point) <= 0 ? ' (bawaan)' : ''}
                                    </span>
                                  </div>
                                  <p className="text-[13px] text-slate-700 font-medium question-content whitespace-pre-line"
                                    dangerouslySetInnerHTML={{ __html: q.content }} />
                                </div>
                                <div className="flex-shrink-0 flex flex-col items-center gap-1">
                                  <label className="text-xs text-slate-500 font-semibold">Nilai</label>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      max={effectiveMax}
                                      value={safeCurrentScore ?? ''}
                                      onChange={e => {
                                        const val = parseFloat(e.target.value);
                                        if (!isNaN(val) && val >= 0 && val <= effectiveMax) {
                                          setEssayScores(prev => ({ ...prev, [q.question_id]: val }));
                                        } else if (e.target.value === '') {
                                          setEssayScores(prev => {
                                            const next = { ...prev };
                                            delete next[q.question_id];
                                            return next;
                                          });
                                        }
                                      }}
                                      className="w-16 text-center border-2 border-amber-200 rounded-lg p-1.5 text-sm font-bold text-amber-700 focus:border-amber-400 focus:outline-none"
                                      style={{ userSelect: 'text' } as React.CSSProperties}
                                      placeholder="0"
                                    />
                                    <span className="text-xs text-slate-400">/ {effectiveMax}</span>
                                  </div>
                                  {safeCurrentScore !== undefined && (
                                    <div className="text-xs font-bold"
                                      style={{ color: safeCurrentScore >= effectiveMax * 0.7 ? '#16a34a' : safeCurrentScore >= effectiveMax * 0.4 ? '#d97706' : '#dc2626' }}>
                                      {Math.round((safeCurrentScore / effectiveMax) * 100)}%
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                                <p className="text-xs text-slate-400 font-semibold mb-1">Jawaban siswa:</p>
                                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                                  {jawabanSiswa ? String(jawabanSiswa) : (
                                    <span className="text-slate-400 italic">Tidak dijawab</span>
                                  )}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {!allEssayScored && (
                        <p className="text-xs text-amber-600 mt-2 flex items-center gap-1">
                          <i className="fas fa-exclamation-circle" />
                          Isi semua nilai esai lalu klik Simpan untuk memperbarui nilai akhir siswa.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Filter tab interaktif di modal */}
                  <div className="no-print px-4 pt-2 flex items-center gap-2 border-b border-slate-100 overflow-x-auto">
                    <span className="text-xs font-semibold text-slate-500 mr-1">Filter Butir:</span>
                    <button
                      onClick={() => setDetailFilterTab('all')}
                      className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-all ${
                        detailFilterTab === 'all'
                          ? 'bg-blue-500 text-white shadow-sm'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      Semua ({detailData.questions.length})
                    </button>
                    <button
                      onClick={() => setDetailFilterTab('wrong')}
                      className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                        detailFilterTab === 'wrong'
                          ? 'bg-red-500 text-white shadow-sm'
                          : 'bg-red-50 text-red-600 hover:bg-red-100'
                      }`}
                    >
                      <i className="fas fa-times-circle" /> Salah ({wrongCount})
                    </button>
                    <button
                      onClick={() => setDetailFilterTab('correct')}
                      className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                        detailFilterTab === 'correct'
                          ? 'bg-green-600 text-white shadow-sm'
                          : 'bg-green-50 text-green-700 hover:bg-green-100'
                      }`}
                    >
                      <i className="fas fa-check-circle" /> Benar ({correctCount})
                    </button>
                    {essayCount > 0 && (
                      <button
                        onClick={() => setDetailFilterTab('essay')}
                        className={`text-xs px-3 py-1.5 rounded-lg font-semibold transition-all flex items-center gap-1.5 ${
                          detailFilterTab === 'essay'
                            ? 'bg-amber-500 text-white shadow-sm'
                            : 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                        }`}
                      >
                        <i className="fas fa-pen" /> Esai ({essayCount})
                      </button>
                    )}
                  </div>

                  {/* Laporan cetak */}
                  <div id="print-content" style={{ fontFamily: 'Arial, sans-serif' }}>
                    <div style={{ padding: '16px 20px' }}>
                      <div style={{ textAlign: 'center', borderBottom: '2px solid #1e3a8a', paddingBottom: '8px', marginBottom: '10px' }}>
                        <img src="/logosekolah.png" alt="Logo Sekolah" style={{ width: '54px', height: '54px', objectFit: 'contain', display: 'block', margin: '0 auto 4px' }} />
                        <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#1e3a8a' }}>Sertifikat Hasil Ujian</div>
                        <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#1e3a8a', marginTop: '1px' }}>SMA NEGERI 1 SUMBERASIH</div>
                        <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e293b', marginTop: '2px' }}>
                          {detailData.exam?.subject} - Kelas {detailData.exam?.kelas}
                        </div>
                      </div>

                      <div style={{ fontSize: '10px', fontWeight: 'bold', color: '#1e3a8a', marginBottom: '5px', borderBottom: '1px solid #1e3a8a', paddingBottom: '3px' }}>
                        IDENTITAS PESERTA UJIAN
                      </div>
                      <table style={{ width: '100%', marginBottom: '8px', fontSize: '10px', borderCollapse: 'collapse' }}>
                        <tbody>
                          <tr>
                            <td style={{ width: '22%', color: '#64748b', paddingBottom: '2px' }}>Nama Siswa</td>
                            <td style={{ width: '2%' }}>:</td>
                            <td style={{ fontWeight: 'bold', color: '#1e293b' }}>{detailData.student?.nama}</td>
                            <td style={{ width: '18%', color: '#64748b' }}>Kelas</td>
                            <td style={{ width: '2%' }}>:</td>
                            <td style={{ fontWeight: 'bold', color: '#1e293b' }}>{detailData.student?.kelas}</td>
                          </tr>
                          <tr>
                            <td style={{ color: '#64748b' }}>Waktu Mulai</td>
                            <td>:</td>
                            <td style={{ color: '#1e293b' }}>
                              {formatDateTimeWib(detailData.response.start_time)}
                            </td>
                            <td style={{ color: '#64748b' }}>Waktu Selesai</td>
                            <td>:</td>
                            <td style={{ color: '#1e293b' }}>
                              {formatDateTimeWib(detailData.response.submit_time)}
                            </td>
                          </tr>
                        </tbody>
                      </table>

                      <div style={{ display: 'flex', gap: '8px', marginBottom: '10px', alignItems: 'stretch' }}>
                        <div style={{ flex: 1, background: p.bg, border: `2px solid ${p.border}`, borderRadius: '8px', padding: '8px', textAlign: 'center' }}>
                          <div style={{ fontSize: '26px', fontWeight: 'bold', color: p.color, lineHeight: 1 }}>{detailData.response.score}</div>
                          <div style={{ fontSize: '9px', color: '#64748b', marginTop: '2px' }}>NILAI AKHIR</div>
                        </div>
                        <div style={{ flex: 2.5, background: p.bg, border: `2px solid ${p.border}`, borderRadius: '8px', padding: '8px 12px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: p.color }}>{p.label}</div>
                          <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{p.keterangan}</div>
                          <div style={{ marginTop: '5px', background: '#e2e8f0', borderRadius: '4px', height: '5px', overflow: 'hidden' }}>
                            <div style={{ width: `${detailData.response.score}%`, background: p.color, height: '5px', borderRadius: '4px' }} />
                          </div>
                        </div>
                        <div style={{ flex: 2, display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '6px' }}>
                          {objectiveSummary.items.map((item, idx) => (
                            <div key={`${item.type}-${idx}`} style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '8px', textAlign: 'center' }}>
                              <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#16a34a' }}>{item.correct}/{item.total}</div>
                              <div style={{ fontSize: '9px', color: '#64748b' }}>{typeLabel(item.type)} Benar</div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '8px', alignItems: 'start' }}>
                        <div>
                          <div style={{ fontSize: '10px', fontWeight: 'bold', color: '#1e3a8a', marginBottom: '5px', borderBottom: '1px solid #1e3a8a', paddingBottom: '3px' }}>
                            SEBARAN SOAL
                          </div>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px' }}>
                            <thead>
                              <tr style={{ background: '#1e3a8a', color: 'white' }}>
                                <th style={{ padding: '4px 6px', textAlign: 'left', width: '78%', borderRight: '1px solid #3b5998' }}>Tipe Soal</th>
                                <th style={{ padding: '4px 6px', textAlign: 'center', width: '22%' }}>Jumlah</th>
                              </tr>
                            </thead>
                            <tbody>
                              {typeEntries.map(([type, count], idx) => (
                                <tr key={`${type}-${idx}`} style={{ background: idx % 2 ? '#f8fafc' : 'white', verticalAlign: 'top' }}>
                                  <td style={{ padding: '4px 6px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', color: '#334155', fontSize: '9px' }}>
                                    {typeLabel(type)}
                                  </td>
                                  <td style={{ padding: '4px 6px', textAlign: 'center', borderBottom: '1px solid #e2e8f0', fontSize: '9px', color: '#475569', fontWeight: 'bold' }}>
                                    {count}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div>
                          <div style={{ fontSize: '10px', fontWeight: 'bold', color: '#1e3a8a', marginBottom: '5px', borderBottom: '1px solid #1e3a8a', paddingBottom: '3px' }}>
                            INTERPRETASI NILAI
                          </div>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px' }}>
                            <thead>
                              <tr style={{ background: '#1e3a8a', color: 'white' }}>
                                <th style={{ padding: '4px 6px', textAlign: 'left', width: '50%', borderRight: '1px solid #3b5998' }}>Rentang Nilai</th>
                                <th style={{ padding: '4px 6px', textAlign: 'left', width: '50%' }}>Kategori</th>
                              </tr>
                            </thead>
                            <tbody>
                              {interpretasiNilaiRows.map((row, idx) => (
                                <tr key={`${row.range}-${idx}`} style={{ background: idx % 2 ? '#f8fafc' : 'white', verticalAlign: 'top' }}>
                                  <td style={{ padding: '4px 6px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', color: '#334155', fontSize: '9px' }}>
                                    {row.range}
                                  </td>
                                  <td style={{ padding: '4px 6px', borderBottom: '1px solid #e2e8f0', color: '#334155', fontSize: '9px' }}>
                                    {row.kategori}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: '6px', marginTop: '8px' }}>
                        <div style={{ border: '1px solid #e2e8f0', borderRadius: '7px', padding: '6px', textAlign: 'center', background: '#f8fafc' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#334155' }}>{answerSummary.total}</div>
                          <div style={{ fontSize: '8px', color: '#64748b' }}>Total Soal</div>
                        </div>
                        <div style={{ border: '1px solid #bbf7d0', borderRadius: '7px', padding: '6px', textAlign: 'center', background: '#f0fdf4' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#16a34a' }}>{answerSummary.answered}</div>
                          <div style={{ fontSize: '8px', color: '#64748b' }}>Terjawab</div>
                        </div>
                        <div style={{ border: '1px solid #fecaca', borderRadius: '7px', padding: '6px', textAlign: 'center', background: '#fef2f2' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#dc2626' }}>{answerSummary.unanswered}</div>
                          <div style={{ fontSize: '8px', color: '#64748b' }}>Belum</div>
                        </div>
                        <div style={{ border: '1px solid #bfdbfe', borderRadius: '7px', padding: '6px', textAlign: 'center', background: '#eff6ff' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#297bbf' }}>{objectiveSummary.correct}/{objectiveSummary.total}</div>
                          <div style={{ fontSize: '8px', color: '#64748b' }}>Objektif Benar</div>
                        </div>
                      </div>

                      <div style={{ fontSize: '10px', fontWeight: 'bold', color: '#1e3a8a', marginTop: '8px', marginBottom: '5px', borderBottom: '1px solid #1e3a8a', paddingBottom: '3px' }}>
                        REKAM JAWABAN SISWA
                      </div>

                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '8px', tableLayout: 'fixed' }}>
                        <thead>
                          <tr style={{ background: '#1e3a8a', color: 'white' }}>
                            <th style={{ padding: '3px 4px', textAlign: 'center', width: '6%', borderRight: '1px solid #3b5998' }}>No</th>
                            <th style={{ padding: '3px 4px', textAlign: 'left', width: '12%', borderRight: '1px solid #3b5998' }}>Tipe</th>
                            <th style={{ padding: '3px 4px', textAlign: 'left', width: '42%', borderRight: '1px solid #3b5998' }}>Pertanyaan</th>
                            <th style={{ padding: '3px 4px', textAlign: 'left', width: '40%' }}>Jawaban Siswa</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredQuestionsForView.map((q, idx) => {
                            const originalIdx = detailData.questions.findIndex(x => x.question_id === q.question_id);
                            const ans = getAnswerPreview(q, answers[q.question_id], answers);
                            return (
                              <tr key={q.question_id} style={{ background: idx % 2 ? '#f8fafc' : 'white' }}>
                                <td style={{ padding: '2px 4px', textAlign: 'center', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', fontSize: '8px', color: '#64748b' }}>
                                  {originalIdx >= 0 ? originalIdx + 1 : idx + 1}
                                </td>
                                <td style={{ padding: '2px 4px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', fontSize: '8px', color: '#334155', whiteSpace: 'nowrap' }}>
                                  {typeLabel(q.type)}
                                </td>
                                <td style={{ padding: '2px 4px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', fontSize: '8px', color: '#334155', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {truncateText(q.content, 68)}
                                </td>
                                <td style={{
                                  padding: '2px 4px',
                                  borderBottom: '1px solid #e2e8f0',
                                  fontSize: '8px',
                                  color: ans.color,
                                  whiteSpace: ans.segments?.length ? 'normal' : 'nowrap',
                                  wordBreak: ans.segments?.length ? 'break-word' : undefined,
                                  lineHeight: ans.segments?.length ? 1.35 : undefined,
                                  overflow: ans.segments?.length ? undefined : 'hidden',
                                  textOverflow: ans.segments?.length ? undefined : 'ellipsis',
                                }}>
                                  {ans.segments?.length ? (
                                    ans.segments.map((seg, segIdx) => (
                                      <span key={segIdx}>
                                        {segIdx > 0 && <span style={{ color: '#94a3b8' }}>{ans.separator ?? ', '}</span>}
                                        <span style={{ color: seg.color, fontWeight: 600 }}>{seg.text}</span>
                                      </span>
                                    ))
                                  ) : (
                                    ans.text
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>

                      <div style={{ marginTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                        <div style={{ fontSize: '8px', color: '#94a3b8' }}>
                          Dicetak: {formatDateTimeWib(new Date())} - {printBrandFooter}
                        </div>
                        <div style={{ textAlign: 'center' }}>
                          <div style={{ fontSize: '9px', color: '#64748b', marginBottom: '28px' }}>Tanda Tangan Guru</div>
                          <div style={{ borderTop: '1px solid #334155', width: '120px', fontSize: '8px', color: '#64748b', paddingTop: '2px' }}>(________________)</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Modal Forensik & Rekam Jejak Digital (Audit Trail) */}
      {auditStudentId && selectedExam && session && (
        <AuditTrailModal
          examId={selectedExam}
          studentId={auditStudentId}
          session={session}
          onClose={() => setAuditStudentId(null)}
        />
      )}
    </>
  );
}
