'use client';
import { useEffect, useState, useRef } from 'react';
import { SessionUser, Exam } from '@/types';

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
  response: { answers_json: Record<string, unknown>; score: number; start_time: string; submit_time: string; status: string };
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
  const printRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const raw = sessionStorage.getItem('ujianSession');
    if (!raw) return;
    const s = JSON.parse(raw) as SessionUser;
    setSession(s);
    fetch(`/api/exams?userID=${s.userID}&token=${s.token}`).then(r => r.json()).then(setExams);
  }, []);

  async function loadResults() {
    if (!session || !selectedExam) return;
    setLoading(true);
    const res = await fetch(`/api/responses/results?examID=${selectedExam}&userID=${session.userID}&token=${session.token}`);
    const data = await res.json();
    setResults(Array.isArray(data) ? data : []);
    setLoading(false);
  }

  async function loadDetail(responseId: string) {
    if (!session) return;
    setDetailLoading(true);
    setShowDetail(true);
    const res = await fetch(`/api/responses/detail?responseId=${responseId}&userID=${session.userID}&token=${session.token}`);
    const data = await res.json();
    setDetailData(data);
    setDetailLoading(false);
  }

  function printDetail() {
    window.print();
  }

  function stripHtml(str: string) {
    return String(str || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function renderAnswer(q: DetailData['questions'][0], answers: Record<string, unknown>) {
    const ans = answers[q.question_id];
    if (ans === undefined || ans === null || ans === '') return <span className="text-slate-400 italic">Tidak dijawab</span>;

    if (q.type === 'PG') {
      const opts = Array.isArray(q.options) ? q.options as string[] : [];
      const letters = ['A','B','C','D','E'];
      const idx = opts.findIndex(o => stripHtml(String(o)) === stripHtml(String(ans)));
      const letter = idx >= 0 ? letters[idx] : '?';
      const isCorrect = stripHtml(String(ans)).toLowerCase() === stripHtml(String(q.correct_answer)).toLowerCase();
      return (
        <span className={`font-bold ${isCorrect ? 'text-green-600' : 'text-red-500'}`}>
          {letter}. {stripHtml(String(ans))} {isCorrect ? '✓' : '✗'}
        </span>
      );
    }

    if (q.type === 'PG_KOMPLEKS') {
      const userArr = Array.isArray(ans) ? ans as string[] : [];
      return (
        <div className="flex flex-wrap gap-1">
          {userArr.map((a, i) => (
            <span key={i} className="bg-purple-100 text-purple-700 text-xs px-2 py-0.5 rounded font-semibold">
              {stripHtml(String(a))}
            </span>
          ))}
        </div>
      );
    }

    if (q.type === 'BS') {
      const ansObj = typeof ans === 'object' ? ans as Record<string, string> : {};
      const opts = Array.isArray(q.options) ? q.options as string[] : [];
      return (
        <div className="space-y-1">
          {opts.map((stmt, i) => {
            const userVal = ansObj[i] || 'Tidak dijawab';
            let keyObj: Record<string, string> = {};
            try { keyObj = JSON.parse(q.correct_answer); } catch { /* empty */ }
            const correctVal = keyObj[i] || '';
            const isCorrect = userVal.toLowerCase() === correctVal.toLowerCase();
            return (
              <div key={i} className="text-xs flex gap-2">
                <span className="text-slate-500 truncate max-w-xs">{stripHtml(String(stmt)).slice(0,50)}...</span>
                <span className={`font-bold flex-shrink-0 ${isCorrect ? 'text-green-600' : 'text-red-500'}`}>
                  → {userVal} {isCorrect ? '✓' : `✗ (${correctVal})`}
                </span>
              </div>
            );
          })}
        </div>
      );
    }

    if (q.type === 'JODOH') {
      const ansObj = typeof ans === 'object' ? ans as Record<string, string> : {};
      return (
        <div className="space-y-1">
          {Object.entries(ansObj).map(([k, v], i) => (
            <div key={i} className="text-xs flex gap-2">
              <span className="text-blue-700 font-medium">{k}</span>
              <span className="text-slate-400">→</span>
              <span className="font-semibold text-slate-700">{v}</span>
            </div>
          ))}
        </div>
      );
    }

    if (q.type === 'Esai') {
      return <p className="text-slate-700 text-sm italic bg-slate-50 p-2 rounded">{String(ans)}</p>;
    }

    return <span>{String(ans)}</span>;
  }

  const filtered = results.filter(r =>
    r.name?.toLowerCase().includes(search.toLowerCase()) ||
    r.studentId?.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6 fade-in">
      <div>
        <h1 className="text-2xl font-bold text-slate-800 font-heading">Hasil Ujian</h1>
        <p className="text-slate-500 text-sm">Lihat detail jawaban siswa dan unduh laporan</p>
      </div>

      <div className="dash-card p-5">
        <div className="flex flex-col sm:flex-row gap-3">
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)} className="input-modern flex-1">
            <option value="">-- Pilih Ujian --</option>
            {exams.map(e => <option key={e.exam_id} value={e.exam_id}>{e.subject} — {e.kelas}</option>)}
          </select>
          <button onClick={loadResults} disabled={!selectedExam || loading}
            className="btn-primary px-6 flex items-center gap-2 disabled:opacity-50">
            <i className={`fas ${loading ? 'fa-circle-notch fa-spin' : 'fa-search'}`} /> Tampilkan
          </button>
        </div>
      </div>

      {results.length > 0 && (
        <div className="dash-card">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="font-bold text-slate-700 font-heading flex items-center gap-2">
              <i className="fas fa-users text-blue-500" /> Daftar Siswa
              <span className="bg-blue-100 text-blue-700 text-xs font-bold px-2 py-0.5 rounded-full">{filtered.length}</span>
            </h2>
            <input type="text" placeholder="Cari siswa..." value={search}
              onChange={e => setSearch(e.target.value)}
              className="input-modern w-48 text-sm"
              style={{ userSelect: 'text' } as React.CSSProperties} />
          </div>
          <div className="overflow-x-auto">
            <table className="table-modern">
              <thead>
                <tr><th>Nama</th><th>Kelas</th><th>Nilai</th><th>Status</th><th>Aksi</th></tr>
              </thead>
              <tbody>
                {filtered.map(r => (
                  <tr key={r.responseId}>
                    <td>
                      <div className="font-semibold text-slate-800 text-sm">{r.name}</div>
                      <div className="text-xs text-slate-400">{r.studentId}</div>
                    </td>
                    <td className="text-sm">{r.class}</td>
                    <td>
                      <span className={`font-bold text-lg ${r.score >= 80 ? 'text-green-600' : r.score >= 60 ? 'text-blue-600' : 'text-red-500'}`}>
                        {r.score}<span className="text-xs text-slate-400 font-normal">/100</span>
                      </span>
                    </td>
                    <td>
                      <span className={`badge ${r.status === 'Completed' ? 'bg-green-100 text-green-700' : r.status === 'Curang' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                        {r.status}
                      </span>
                    </td>
                    <td>
                      <button onClick={() => loadDetail(r.responseId)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 text-xs font-semibold transition-all">
                        <i className="fas fa-eye" /> Lihat Jawaban
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Detail Jawaban */}
      {showDetail && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-8 overflow-y-auto">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowDetail(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-3xl">
            {/* Header modal */}
            <div className="flex items-center justify-between p-5 border-b border-slate-100">
              <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
                <i className="fas fa-file-alt text-blue-500" /> Detail Jawaban Siswa
              </h3>
              <div className="flex items-center gap-2">
                <button onClick={printDetail}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-500 text-white text-sm font-semibold hover:bg-blue-600 transition-all">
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
            ) : detailData && (
              <div ref={printRef} className="p-6 space-y-6" id="print-area">
                {/* Header sertifikat */}
                <div className="text-center border-b-2 border-slate-200 pb-5">
                  <h2 className="text-xl font-bold text-slate-800 font-heading">{detailData.exam?.subject}</h2>
                  <p className="text-slate-500 text-sm mt-1">Kelas {detailData.exam?.kelas}</p>
                  <div className="mt-3 inline-flex items-center gap-6 bg-slate-50 rounded-xl px-6 py-3">
                    <div className="text-center">
                      <div className="font-bold text-2xl text-blue-600 font-heading">{detailData.response.score}</div>
                      <div className="text-xs text-slate-500">Nilai</div>
                    </div>
                    <div className="w-px h-8 bg-slate-200" />
                    <div className="text-center">
                      <div className="font-bold text-slate-700">{detailData.student?.nama}</div>
                      <div className="text-xs text-slate-500">Kelas {detailData.student?.kelas}</div>
                    </div>
                    <div className="w-px h-8 bg-slate-200" />
                    <div className="text-center">
                      <div className={`font-bold ${detailData.response.score >= 60 ? 'text-green-600' : 'text-red-500'}`}>
                        {detailData.response.score >= 60 ? 'LULUS' : 'TIDAK LULUS'}
                      </div>
                      <div className="text-xs text-slate-500">Status</div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-400 mt-2">
                    Selesai: {detailData.response.submit_time ? new Date(detailData.response.submit_time).toLocaleString('id-ID') : '-'}
                  </div>
                </div>

                {/* Detail per soal */}
                <div>
                  <h4 className="font-bold text-slate-700 mb-4 flex items-center gap-2">
                    <i className="fas fa-list-ol text-purple-500" /> Detail Jawaban Per Soal
                  </h4>
                  <div className="space-y-4">
                    {detailData.questions.map((q, idx) => {
                      const answers = detailData.response.answers_json as Record<string, unknown>;
                      const hasAnswer = answers[q.question_id] !== undefined && answers[q.question_id] !== '';
                      return (
                        <div key={q.question_id} className="border border-slate-200 rounded-xl overflow-hidden">
                          <div className="bg-slate-50 px-4 py-2 flex items-center gap-3 border-b border-slate-100">
                            <span className="bg-blue-500 text-white text-xs font-bold px-2 py-0.5 rounded-full">
                              {String(idx+1).padStart(2,'0')}
                            </span>
                            <span className="text-xs font-bold px-2 py-0.5 bg-white rounded border border-slate-200 text-slate-600 uppercase">
                              {q.type}
                            </span>
                            <span className="text-xs text-amber-600 font-semibold ml-auto">{q.point} poin</span>
                            {!hasAnswer && <span className="text-xs text-red-500 font-semibold">Tidak dijawab</span>}
                          </div>
                          <div className="p-4 space-y-3">
                            <div className="text-sm text-slate-700" dangerouslySetInnerHTML={{ __html: q.content }} />
                            <div className="bg-blue-50 rounded-lg p-3">
                              <div className="text-xs font-semibold text-blue-600 mb-1">Jawaban Siswa:</div>
                              {renderAnswer(q, answers)}
                            </div>
                            {q.type !== 'Esai' && q.correct_answer && (
                              <div className="bg-green-50 rounded-lg p-3">
                                <div className="text-xs font-semibold text-green-600 mb-1">Kunci Jawaban:</div>
                                <span className="text-sm text-green-700 font-medium">
                                  {q.type === 'PG' || q.type === 'PG_KOMPLEKS'
                                    ? stripHtml(q.correct_answer)
                                    : q.type === 'JODOH' ? 'Lihat soal'
                                    : stripHtml(q.correct_answer)}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && selectedExam && results.length === 0 && (
        <div className="dash-card p-12 text-center text-slate-400">
          <i className="fas fa-inbox text-5xl mb-3 block" />
          Belum ada peserta yang mengerjakan ujian ini.
        </div>
      )}
    </div>
  );
}