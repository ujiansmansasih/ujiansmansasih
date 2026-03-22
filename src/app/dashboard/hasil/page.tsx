'use client';
import { useEffect, useState } from 'react';
import { SessionUser, Exam } from '@/types';
import { getPredikat } from '@/lib/scoring';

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
    question_id: string; type: string; content: string;
    options: unknown; correct_answer: string; point: number;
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
  const [detailData, setDetailData] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showDetail, setShowDetail] = useState(false);

  // ── State penilaian esai ──
  const [essayScores, setEssayScores] = useState<Record<string, number>>({});
  const [savingEssay, setSavingEssay] = useState(false);
  const [essaySaved, setEssaySaved] = useState(false);
  const [activeResponseId, setActiveResponseId] = useState<string>('');
  const [selectedResponses, setSelectedResponses] = useState<Set<string>>(new Set());
  const [printingBatch, setPrintingBatch] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);

    async function loadExams() {
      try {
        const res = await fetch(`/api/exams?userID=${s.userID}&token=${s.token}`);
        const data = await res.json();
        setExams(Array.isArray(data) ? data : []);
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
        @page { size: A4 portrait; margin: 10mm 12mm; }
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
    if (!selectedExam) return;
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
        setResults(Array.isArray(data) ? data : []);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }

    void loadSelectedResults();
  }, [selectedExam]);

  async function loadResults() {
    const s = (() => {
      try {
        const raw = sessionStorage.getItem('ujianSession');
        return raw ? JSON.parse(raw) : null;
      } catch { return null; }
    })();
    if (!s || !selectedExam) return;
    setLoading(true);
    const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${s.userID}&token=${s.token}`);
    const data = await res.json();
    setResults(Array.isArray(data) ? data : []);
    setLoading(false);
  }

  async function loadDetail(responseId: string) {
    if (!session) return;
    setDetailLoading(true);
    setShowDetail(true);
    setActiveResponseId(responseId);
    setEssaySaved(false);

    const res = await fetch(`/api/responses/detail?responseId=${responseId}&userID=${session.userID}&token=${session.token}`);
    const data = await res.json();
    setDetailData(data);

    // Load nilai esai yang sudah tersimpan
    if (data?.response?.answers_json) {
      const saved: Record<string, number> = {};
      const aj = data.response.answers_json as Record<string, unknown>;
      for (const [k, v] of Object.entries(aj)) {
        if (k.startsWith('__essay_score__')) {
          const qid = k.replace('__essay_score__', '');
          saved[qid] = parseFloat(String(v));
        }
      }
      setEssayScores(saved);
    } else {
      setEssayScores({});
    }

    setDetailLoading(false);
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
      // Update score di daftar siswa
      setResults(prev => prev.map(r =>
        r.responseId === activeResponseId ? { ...r, score: data.newScore } : r
      ));
      // Update detailData score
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
  <title>Laporan Hasil Ujian</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 10px; color: #1e293b; background: white; padding: 12px 16px; }
    @page { size: A4 portrait; margin: 10mm 12mm; }
    @media print {
      body { padding: 0; }
      button { display: none !important; }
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
    setTimeout(function() {
      window.print();
      setTimeout(function() { window.close(); }, 1000);
    }, 500);
  };
</script>
</body>
</html>`);
    printWindow.document.close();
  }

  function stripHtml(str: string) {
    return String(str || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  }

  function getOptionLetter(opts: unknown, answer: string): string {
    const arr = Array.isArray(opts) ? opts as string[] : [];
    const letters = ['A', 'B', 'C', 'D', 'E'];
    const idx = arr.findIndex(o => stripHtml(String(o)).toLowerCase() === stripHtml(answer).toLowerCase());
    return idx >= 0 ? letters[idx] : '';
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

  const filtered = results.filter(r =>
    r.name?.toLowerCase().includes(search.toLowerCase()) ||
    r.studentId?.toLowerCase().includes(search.toLowerCase())
  );

  async function printBatch(responseIds: string[]) {
    if (!session || responseIds.length === 0) return;
    setPrintingBatch(true);

    try {
      // Fetch semua detail siswa yang dipilih
      const allDetails = await Promise.all(
        responseIds.map(async (id) => {
          const res = await fetch(`/api/responses/detail?responseId=${id}&userID=${session.userID}&token=${session.token}`);
          return res.json();
        })
      );

      // Render HTML setiap siswa menggunakan hidden div
      const container = document.createElement('div');
      container.style.display = 'none';
      document.body.appendChild(container);

      // Render setiap siswa ke dalam container tersembunyi
      const htmlParts: string[] = [];
      for (let i = 0; i < allDetails.length; i++) {
        const data = allDetails[i];
        if (!data?.response || !data?.student) continue;

        const p = getPredikat(data.response.score);
        const answers = data.response.answers_json as Record<string, unknown>;
        const pgBenar = (data.questions || []).filter((q: { question_id: string; type: string; options: unknown; correct_answer: string }) => {
          const a = answers[q.question_id];
          if (!a || q.type !== 'PG') return false;
          const cleanAns = stripHtml(String(a)).toLowerCase();
          const cleanKey = stripHtml(q.correct_answer).toLowerCase();
          const letters = ['A', 'B', 'C', 'D', 'E'];
          const keyIdx = letters.indexOf(cleanKey.toUpperCase());
          if (keyIdx >= 0) {
            const arr = Array.isArray(q.options) ? q.options as string[] : [];
            return arr[keyIdx] ? cleanAns === stripHtml(String(arr[keyIdx])).toLowerCase() : false;
          }
          return cleanAns === cleanKey;
        }).length;
        const pgTotal = (data.questions || []).filter((q: { type: string }) => q.type === 'PG').length;

        const isLast = i === allDetails.length - 1;
        htmlParts.push(`
          <div style="font-family:Arial,sans-serif;page-break-after:${isLast ? 'auto' : 'always'};padding:16px 20px;">
            <div style="text-align:center;border-bottom:2px solid #1e3a8a;padding-bottom:8px;margin-bottom:10px;">
              <div style="font-size:14px;font-weight:bold;color:#1e3a8a;">LAPORAN HASIL UJIAN</div>
              <div style="font-size:12px;font-weight:bold;color:#1e293b;margin-top:2px;">
                ${data.exam?.subject || ''} – Kelas ${data.exam?.kelas || ''}
              </div>
            </div>
            <table style="width:100%;margin-bottom:8px;font-size:10px;border-collapse:collapse;">
              <tbody>
                <tr>
                  <td style="width:22%;color:#64748b;padding-bottom:2px;">Nama Siswa</td>
                  <td style="width:2%;">:</td>
                  <td style="font-weight:bold;color:#1e293b;">${data.student?.nama || ''}</td>
                  <td style="width:18%;color:#64748b;">Kelas</td>
                  <td style="width:2%;">:</td>
                  <td style="font-weight:bold;color:#1e293b;">${data.student?.kelas || ''}</td>
                </tr>
                <tr>
                  <td style="color:#64748b;">Waktu Selesai</td>
                  <td>:</td>
                  <td style="color:#1e293b;">${data.response.submit_time ? new Date(data.response.submit_time).toLocaleString('id-ID') : '-'}</td>
                  <td style="color:#64748b;">Status</td>
                  <td>:</td>
                  <td style="font-weight:bold;color:${p.color};">${data.response.status}</td>
                </tr>
              </tbody>
            </table>
            <div style="display:flex;gap:8px;margin-bottom:10px;">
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
              <div style="flex:1;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:8px;text-align:center;">
                <div style="font-size:13px;font-weight:bold;color:#16a34a;">${pgBenar}/${pgTotal}</div>
                <div style="font-size:9px;color:#64748b;">PG BENAR</div>
              </div>
              <div style="flex:1;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px;text-align:center;">
                <div style="font-size:13px;font-weight:bold;color:#475569;">${(data.questions || []).length}</div>
                <div style="font-size:9px;color:#64748b;">TOTAL SOAL</div>
              </div>
            </div>
            <div style="font-size:10px;font-weight:bold;color:#1e3a8a;margin-bottom:5px;border-bottom:1px solid #1e3a8a;padding-bottom:3px;">
              DETAIL JAWABAN PER SOAL
            </div>
            <table style="width:100%;border-collapse:collapse;font-size:9px;">
              <thead>
                <tr style="background:#1e3a8a;color:white;">
                  <th style="padding:4px 5px;text-align:center;width:4%;border-right:1px solid #3b5998;">No</th>
                  <th style="padding:4px 5px;text-align:left;width:9%;border-right:1px solid #3b5998;">Tipe</th>
                  <th style="padding:4px 5px;text-align:left;width:30%;border-right:1px solid #3b5998;">Pertanyaan</th>
                  <th style="padding:4px 5px;text-align:left;width:28%;border-right:1px solid #3b5998;">Jawaban Siswa</th>
                  <th style="padding:4px 5px;text-align:left;width:23%;border-right:1px solid #3b5998;">Kunci / Ket.</th>
                  <th style="padding:4px 5px;text-align:center;width:6%;">Poin</th>
                </tr>
              </thead>
              <tbody>
                ${(data.questions || []).map((q: { question_id: string; type: string; content: string; options: unknown; correct_answer: string; point: number }, idx: number) => {
          const rawAns = answers[q.question_id];
          const isEven = idx % 2 === 1;
          const bg = isEven ? '#f8fafc' : 'white';
          const typeBg: Record<string, string> = { PG: '#dbeafe', PG_KOMPLEKS: '#f3e8ff', BS: '#dcfce7', JODOH: '#ede9fe', Esai: '#fef9c3' };
          const typeColor: Record<string, string> = { PG: '#1d4ed8', PG_KOMPLEKS: '#7c3aed', BS: '#15803d', JODOH: '#6d28d9', Esai: '#92400e' };
          let ansText = '—', keyText = '—', ansColor = '#94a3b8';

          if (q.type === 'PG') {
            const opts = Array.isArray(q.options) ? q.options as string[] : [];
            const letters = ['A', 'B', 'C', 'D', 'E'];
            if (rawAns) {
              const cleanAns = stripHtml(String(rawAns)).toLowerCase();
              const cleanKey = stripHtml(q.correct_answer).toLowerCase();
              const keyIdx = letters.indexOf(cleanKey.toUpperCase());
              const correct = keyIdx >= 0 && opts[keyIdx]
                ? cleanAns === stripHtml(String(opts[keyIdx])).toLowerCase()
                : cleanAns === cleanKey;
              const letter = opts.findIndex(o => stripHtml(String(o)).toLowerCase() === cleanAns);
              ansText = `${letter >= 0 ? letters[letter] + '.' : ''} ${stripHtml(String(rawAns)).slice(0, 35)} ${correct ? '✓' : '✗'}`;
              ansColor = correct ? '#16a34a' : '#dc2626';
            } else { ansText = 'Tidak dijawab'; }
            const ki = letters.indexOf(q.correct_answer.trim().toUpperCase());
            keyText = ki >= 0 && opts[ki] ? `${q.correct_answer}. ${stripHtml(String(opts[ki])).slice(0, 30)}` : q.correct_answer;
          } else if (q.type === 'Esai') {
            ansText = rawAns ? String(rawAns).slice(0, 90) + (String(rawAns).length > 90 ? '...' : '') : 'Tidak dijawab';
            keyText = 'Dinilai manual';
          } else {
            ansText = rawAns ? String(rawAns).slice(0, 60) : 'Tidak dijawab';
            keyText = '(Lihat detail)';
          }

          return `<tr style="background:${bg};vertical-align:top;">
                    <td style="padding:4px 5px;text-align:center;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#64748b;font-size:9px;">${idx + 1}</td>
                    <td style="padding:4px 5px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">
                      <span style="background:${typeBg[q.type] || '#f1f5f9'};color:${typeColor[q.type] || '#475569'};padding:1px 4px;border-radius:3px;font-size:8px;font-weight:bold;">${q.type}</span>
                    </td>
                    <td style="padding:4px 5px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;color:#334155;font-size:9px;">${stripHtml(q.content).slice(0, 70)}${stripHtml(q.content).length > 70 ? '...' : ''}</td>
                    <td style="padding:4px 5px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:9px;color:${ansColor};">${ansText}</td>
                    <td style="padding:4px 5px;border-right:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;font-size:9px;color:#16a34a;">${keyText}</td>
                    <td style="padding:4px 5px;text-align:center;border-bottom:1px solid #e2e8f0;font-size:9px;color:#64748b;">${q.point}</td>
                  </tr>`;
        }).join('')}
              </tbody>
            </table>
            <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:flex-end;">
              <div style="font-size:8px;color:#94a3b8;">Dicetak: ${new Date().toLocaleString('id-ID')} · PSAJ SMANSASIH</div>
              <div style="text-align:center;">
                <div style="font-size:9px;color:#64748b;margin-bottom:28px;">Tanda Tangan Guru</div>
                <div style="border-top:1px solid #334155;width:120px;font-size:8px;color:#64748b;padding-top:2px;">(________________)</div>
              </div>
            </div>
          </div>
        `);
      }

      document.body.removeChild(container);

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
  <title>Laporan Hasil Ujian - ${allDetails.length} Siswa</title>
  <style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family:Arial,sans-serif; background:white; }
    @page { size:A4 portrait; margin:10mm 12mm; }
    @media print { -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  </style>
</head><body>
${htmlParts.join('')}
<script>
  window.onload = function() {
    setTimeout(function() { window.print(); setTimeout(function() { window.close(); }, 1000); }, 600);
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

  function renderRow(q: DetailData['questions'][0], idx: number, answers: Record<string, unknown>) {
    const rawAns = answers[q.question_id];
    const opts = Array.isArray(q.options) ? q.options as string[] : [];
    const letters = ['A', 'B', 'C', 'D', 'E'];
    const isEven = idx % 2 === 1;
    let answerText = '—';
    let keyText = '—';
    let isCorrect: boolean | null = null;
    let ansColor = '#94a3b8';
    let bgColor = isEven ? '#f8fafc' : 'white';

    if (q.type === 'PG') {
      if (rawAns) {
        const letter = getOptionLetter(q.options, String(rawAns));
        const correct = isCorrectPG(q, String(rawAns));
        isCorrect = correct;
        answerText = `${letter}. ${stripHtml(String(rawAns)).slice(0, 35)}`;
        ansColor = correct ? '#16a34a' : '#dc2626';
        bgColor = correct ? '#f0fdf4' : '#fef2f2';
      } else { answerText = 'Tidak dijawab'; }
      const keyIdx = letters.indexOf(q.correct_answer.trim().toUpperCase());
      const keyOpt = keyIdx >= 0 && opts[keyIdx]
        ? `${q.correct_answer}. ${stripHtml(String(opts[keyIdx])).slice(0, 30)}`
        : q.correct_answer;
      keyText = keyOpt;
    }
    else if (q.type === 'PG_KOMPLEKS') {
      const arr = Array.isArray(rawAns) ? rawAns as string[] : [];
      answerText = arr.length > 0
        ? arr.map(a => { const l = getOptionLetter(q.options, String(a)); return l ? l : stripHtml(String(a)).slice(0, 10); }).join(', ')
        : 'Tidak dijawab';
      keyText = '(Parsial)';
      ansColor = '#7c3aed';
    }
    else if (q.type === 'BS') {
      const ansObj = typeof rawAns === 'object' && rawAns ? rawAns as Record<string, string> : {};
      let keyObj: Record<string, string> = {};
      try { keyObj = JSON.parse(q.correct_answer); } catch { /* empty */ }
      const total = opts.length;
      const benar = opts.filter((_, i) => {
        const uv = (ansObj[i] || '').toLowerCase();
        const kv = (keyObj[i] || '').toLowerCase();
        return uv && (uv === kv || (kv === 'benar' && uv === 'sesuai') || (kv === 'salah' && uv === 'tidak sesuai'));
      }).length;
      answerText = opts.map((_, i) => ansObj[i] || '—').join(' | ');
      keyText = `${benar}/${total} benar`;
      isCorrect = benar === total;
      ansColor = benar === total ? '#16a34a' : benar > 0 ? '#d97706' : '#dc2626';
    }
    else if (q.type === 'JODOH') {
      const ansObj = typeof rawAns === 'object' && rawAns ? rawAns as Record<string, string> : {};
      const pairs = opts as unknown as Array<{ q: string; a: string }>;
      const benar = pairs.filter(p => ansObj[p.q] === p.a).length;
      answerText = Object.entries(ansObj).map(([k, v]) => `${k.slice(0, 8)}→${v}`).join(', ') || 'Tidak dijawab';
      keyText = `${benar}/${pairs.length} pasang`;
      isCorrect = benar === pairs.length;
      ansColor = benar === pairs.length ? '#16a34a' : '#d97706';
    }
    else if (q.type === 'Esai') {
      answerText = rawAns ? `${String(rawAns).slice(0, 90)}${String(rawAns).length > 90 ? '...' : ''}` : 'Tidak dijawab';
      const savedScore = essayScores[q.question_id];
      keyText = savedScore !== undefined ? `Nilai: ${savedScore}/${q.point}` : 'Belum dinilai';
      ansColor = savedScore !== undefined ? '#2563eb' : '#94a3b8';
    }

    const typeBg: Record<string, string> = { PG: '#dbeafe', PG_KOMPLEKS: '#f3e8ff', BS: '#dcfce7', JODOH: '#ede9fe', Esai: '#fef9c3' };
    const typeColor: Record<string, string> = { PG: '#1d4ed8', PG_KOMPLEKS: '#7c3aed', BS: '#15803d', JODOH: '#6d28d9', Esai: '#92400e' };

    return (
      <tr key={q.question_id} style={{ background: bgColor, verticalAlign: 'top' }}>
        <td style={{ padding: '4px 5px', textAlign: 'center', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', fontWeight: 'bold', color: '#64748b', fontSize: '9px' }}>{idx + 1}</td>
        <td style={{ padding: '4px 5px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0' }}>
          <span style={{ background: typeBg[q.type] || '#f1f5f9', color: typeColor[q.type] || '#475569', padding: '1px 4px', borderRadius: '3px', fontSize: '8px', fontWeight: 'bold' }}>{q.type}</span>
        </td>
        <td style={{ padding: '4px 5px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', color: '#334155', fontSize: '9px', lineHeight: '1.4' }}>
          {stripHtml(q.content).slice(0, 70)}{stripHtml(q.content).length > 70 ? '...' : ''}
        </td>
        <td style={{ padding: '4px 5px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', fontSize: '9px', color: ansColor, fontWeight: isCorrect !== null ? 'bold' : 'normal' }}>
          {answerText} {isCorrect === true ? '✓' : isCorrect === false ? '✗' : ''}
        </td>
        <td style={{ padding: '4px 5px', borderRight: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0', fontSize: '9px', color: '#16a34a' }}>{keyText}</td>
        <td style={{ padding: '4px 5px', textAlign: 'center', borderBottom: '1px solid #e2e8f0', fontSize: '9px', color: '#64748b' }}>{q.point}</td>
      </tr>
    );
  }

  return (
    <>
        <div className="space-y-4 sm:space-y-5 fade-in">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 font-heading">Hasil Ujian</h1>
          <p className="text-slate-500 text-sm">Lihat detail jawaban siswa, nilai esai, dan unduh laporan</p>
        </div>

        <div className="dash-card p-3 sm:p-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)} className="input-modern flex-1">
              <option value="">-- Pilih Ujian --</option>
              {exams.map(e => <option key={e.exam_id} value={e.exam_id}>{e.subject} – {e.kelas}</option>)}
            </select>
            </div>
        </div>

        {results.length > 0 && (
          <div className="dash-card">
            <div className="p-3 sm:p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
                  <i className="fas fa-users text-blue-500" /> Daftar Siswa
                  <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
                </h2>
                {/* Tombol pilih semua */}
                <button
                  onClick={() => {
                    if (selectedResponses.size === filtered.length) {
                      setSelectedResponses(new Set());
                    } else {
                      setSelectedResponses(new Set(filtered.map(r => r.responseId)));
                    }
                  }}
                  className="w-full sm:w-auto text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition-all">
                  {selectedResponses.size === filtered.length && filtered.length > 0 ? 'Batal Semua' : 'Pilih Semua'}
                </button>
                {/* Tombol cetak yang dipilih */}
                {selectedResponses.size > 0 && (
                  <button
                    onClick={() => printBatch(Array.from(selectedResponses))}
                    disabled={printingBatch}
                    className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-1.5 rounded-lg bg-blue-500 text-white text-xs font-semibold hover:bg-blue-600 disabled:opacity-50 transition-all">
                    {printingBatch
                      ? <><i className="fas fa-circle-notch fa-spin" /> Memproses...</>
                      : <><i className="fas fa-print" /> Cetak {selectedResponses.size} Siswa</>
                    }
                  </button>
                )}
              </div>
              <input type="text" placeholder="Cari siswa..." value={search}
                onChange={e => setSearch(e.target.value)}
                className="input-modern w-full lg:w-56 text-sm"
                style={{ userSelect: 'text' } as React.CSSProperties} />
            </div>
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-sm">
                Tidak ada siswa yang sesuai pencarian.
              </div>
            ) : (
              <>
                <div className="md:hidden p-3 space-y-3">
                  {filtered.map(r => {
                    const p = getPredikat(r.score);
                    const selected = selectedResponses.has(r.responseId);

                    return (
                      <div key={r.responseId} className={`rounded-xl border p-3 space-y-2.5 ${selected ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-white'}`}>
                        <div className="flex items-start gap-3">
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
                          <span className="font-bold text-xl font-heading" style={{ color: p.color }}>
                            {r.score}<span className="text-[11px] text-slate-400 font-normal">/100</span>
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-600">Kelas <span className="font-semibold">{r.class}</span></span>
                          <span className="text-slate-400 truncate">{r.submitTime}</span>
                        </div>

                        <span className="inline-flex text-xs font-bold px-2 py-1 rounded-lg"
                          style={{ background: p.bg, color: p.color, border: `1px solid ${p.border}` }}>
                          {p.label}
                        </span>

                        <button onClick={() => loadDetail(r.responseId)}
                          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 text-xs font-semibold transition-all">
                          <i className="fas fa-eye" /> Detail & Nilai
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="table-modern min-w-[840px]">
                    <thead>
                      <tr><th></th><th>Nama Siswa</th><th>Kelas</th><th>Nilai</th><th>Predikat</th><th>Selesai</th><th>Aksi</th></tr>
                    </thead>
                    <tbody>
                      {filtered.map(r => {
                        const p = getPredikat(r.score);
                        return (
                          <tr key={r.responseId} className={selectedResponses.has(r.responseId) ? 'bg-blue-50' : ''}>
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
                            <td className="text-sm">{r.class}</td>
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
                            <td className="text-xs text-slate-500">{r.submitTime}</td>
                            <td>
                              <button onClick={() => loadDetail(r.responseId)}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 text-xs font-semibold transition-all">
                                <i className="fas fa-eye" /> Detail & Nilai
                              </button>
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

        {!loading && selectedExam && results.length === 0 && (
          <div className="dash-card p-12 text-center text-slate-400">
            <i className="fas fa-inbox text-5xl mb-3 block" />
            Belum ada peserta yang mengerjakan ujian ini.
          </div>
        )}
      </div>

      {/* ── Modal Detail ── */}
      {showDetail && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-6 overflow-y-auto">
          <div className="absolute inset-0 bg-black/50 no-print" onClick={() => setShowDetail(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl mb-6">

            {/* Toolbar */}
            <div className="no-print flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl z-10">
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-file-alt text-blue-500" /> Detail Jawaban Siswa
              </h3>
              <div className="w-full sm:w-auto flex items-center justify-end gap-2">
                <button onClick={printDetail}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-blue-500 text-white text-sm font-semibold hover:bg-blue-600 transition-all">
                  <i className="fas fa-print" /> Cetak / PDF
                </button>
                <button onClick={() => setShowDetail(false)}
                  className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
                  <i className="fas fa-times" />
                </button>
              </div>
            </div>

            {detailLoading ? (
              <div className="p-12 text-center text-slate-400">
                <i className="fas fa-circle-notch fa-spin text-3xl mb-3 block" />
                Memuat detail jawaban...
              </div>
            ) : detailData && (() => {
              const p = getPredikat(detailData.response.score);
              const answers = detailData.response.answers_json as Record<string, unknown>;
              const pgBenar = detailData.questions.filter(q => {
                const a = answers[q.question_id];
                return a && q.type === 'PG' && isCorrectPG(q, String(a));
              }).length;
              const pgTotal = detailData.questions.filter(q => q.type === 'PG').length;

              return (
                <div>
                  {/* ── Panel Penilaian Esai (hanya tampil jika ada soal esai) ── */}
                  {hasEssay && (
                    <div className="no-print m-4 bg-amber-50 border border-amber-200 rounded-2xl p-5">
                      <div className="flex items-center justify-between mb-4">
                        <h4 className="font-bold text-amber-800 flex items-center gap-2">
                          <i className="fas fa-pen-fancy text-amber-500" />
                          Penilaian Soal Esai
                          <span className="text-xs font-normal text-amber-600">
                            ({esaiQuestions.length} soal — dinilai manual)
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
                            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 disabled:opacity-50 transition-all"
                          >
                            {savingEssay
                              ? <><i className="fas fa-circle-notch fa-spin" /> Menyimpan...</>
                              : <><i className="fas fa-save" /> Simpan Nilai Esai</>
                            }
                          </button>
                        </div>
                      </div>

                      <div className="space-y-4">
                        {esaiQuestions.map((q, idx) => {
                          const jawabanSiswa = answers[q.question_id];
                          const currentScore = essayScores[q.question_id];
                          return (
                            <div key={q.question_id} className="bg-white rounded-xl border border-amber-100 p-4">
                              <div className="flex items-start justify-between gap-4 mb-3">
                                <div className="flex-1">
                                  <div className="flex items-center gap-2 mb-1">
                                    <span className="text-xs font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded">
                                      Esai #{idx + 1}
                                    </span>
                                    <span className="text-xs text-slate-400">Maks. {q.point} poin</span>
                                  </div>
                                  <p className="text-sm text-slate-700 font-medium"
                                    dangerouslySetInnerHTML={{ __html: q.content }} />
                                </div>
                                {/* Input nilai */}
                                <div className="flex-shrink-0 flex flex-col items-center gap-1">
                                  <label className="text-xs text-slate-500 font-semibold">Nilai</label>
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      max={q.point}
                                      value={currentScore ?? ''}
                                      onChange={e => {
                                        const val = parseFloat(e.target.value);
                                        if (!isNaN(val) && val >= 0 && val <= q.point) {
                                          setEssayScores(prev => ({ ...prev, [q.question_id]: val }));
                                        } else if (e.target.value === '') {
                                          setEssayScores(prev => {
                                            const next = { ...prev };
                                            delete next[q.question_id];
                                            return next;
                                          });
                                        }
                                      }}
                                      className="w-16 text-center border-2 border-amber-200 rounded-lg p-2 text-sm font-bold text-amber-700 focus:border-amber-400 focus:outline-none"
                                      style={{ userSelect: 'text' } as React.CSSProperties}
                                      placeholder="0"
                                    />
                                    <span className="text-xs text-slate-400">/ {q.point}</span>
                                  </div>
                                  {currentScore !== undefined && (
                                    <div className="text-xs font-bold"
                                      style={{ color: currentScore >= q.point * 0.7 ? '#16a34a' : currentScore >= q.point * 0.4 ? '#d97706' : '#dc2626' }}>
                                      {Math.round((currentScore / q.point) * 100)}%
                                    </div>
                                  )}
                                </div>
                              </div>
                              {/* Jawaban siswa */}
                              <div className="bg-slate-50 rounded-lg p-3 border border-slate-100">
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
                        <p className="text-xs text-amber-600 mt-3 flex items-center gap-1">
                          <i className="fas fa-exclamation-circle" />
                          Isi semua nilai esai lalu klik Simpan untuk memperbarui nilai akhir siswa.
                        </p>
                      )}
                    </div>
                  )}

                  {/* ── Laporan cetak ── */}
                  <div id="print-content" style={{ fontFamily: 'Arial, sans-serif' }}>
                    <div style={{ padding: '16px 20px' }}>
                      <div style={{ textAlign: 'center', borderBottom: '2px solid #1e3a8a', paddingBottom: '8px', marginBottom: '10px' }}>
                        <div style={{ fontSize: '14px', fontWeight: 'bold', color: '#1e3a8a' }}>LAPORAN HASIL UJIAN</div>
                        <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#1e293b', marginTop: '2px' }}>
                          {detailData.exam?.subject} – Kelas {detailData.exam?.kelas}
                        </div>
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
                            <td style={{ color: '#64748b' }}>Waktu Selesai</td>
                            <td>:</td>
                            <td style={{ color: '#1e293b' }}>
                              {detailData.response.submit_time ? new Date(detailData.response.submit_time).toLocaleString('id-ID') : '-'}
                            </td>
                            <td style={{ color: '#64748b' }}>Status</td>
                            <td>:</td>
                            <td style={{ fontWeight: 'bold', color: p.color }}>{detailData.response.status}</td>
                          </tr>
                        </tbody>
                      </table>

                      <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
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
                        <div style={{ flex: 1, background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '8px', textAlign: 'center' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#16a34a' }}>{pgBenar}/{pgTotal}</div>
                          <div style={{ fontSize: '9px', color: '#64748b' }}>PG BENAR</div>
                        </div>
                        <div style={{ flex: 1, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px', textAlign: 'center' }}>
                          <div style={{ fontSize: '13px', fontWeight: 'bold', color: '#475569' }}>{detailData.questions.length}</div>
                          <div style={{ fontSize: '9px', color: '#64748b' }}>TOTAL SOAL</div>
                        </div>
                      </div>

                      <div style={{ fontSize: '10px', fontWeight: 'bold', color: '#1e3a8a', marginBottom: '5px', borderBottom: '1px solid #1e3a8a', paddingBottom: '3px' }}>
                        DETAIL JAWABAN PER SOAL
                      </div>

                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px' }}>
                        <thead>
                          <tr style={{ background: '#1e3a8a', color: 'white' }}>
                            <th style={{ padding: '4px 5px', textAlign: 'center', width: '4%', borderRight: '1px solid #3b5998' }}>No</th>
                            <th style={{ padding: '4px 5px', textAlign: 'left', width: '9%', borderRight: '1px solid #3b5998' }}>Tipe</th>
                            <th style={{ padding: '4px 5px', textAlign: 'left', width: '30%', borderRight: '1px solid #3b5998' }}>Pertanyaan</th>
                            <th style={{ padding: '4px 5px', textAlign: 'left', width: '28%', borderRight: '1px solid #3b5998' }}>Jawaban Siswa</th>
                            <th style={{ padding: '4px 5px', textAlign: 'left', width: '23%', borderRight: '1px solid #3b5998' }}>Kunci / Ket.</th>
                            <th style={{ padding: '4px 5px', textAlign: 'center', width: '6%' }}>Poin</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detailData.questions.map((q, idx) => renderRow(q, idx, answers))}
                        </tbody>
                      </table>

                      <div style={{ marginTop: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                        <div style={{ fontSize: '8px', color: '#94a3b8' }}>
                          Dicetak: {new Date().toLocaleString('id-ID')} · PSAJ SMANSASIH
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
    </>
  );
}
