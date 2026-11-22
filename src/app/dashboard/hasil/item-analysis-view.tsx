'use client';
// src/app/dashboard/hasil/item-analysis-view.tsx
import { useState, useEffect } from 'react';
import { SessionUser } from '@/types';
import { ExamPsychometricsSummary, ItemAnalysisResult } from '@/lib/item-analysis';

interface ItemAnalysisViewProps {
  examId: string;
  session: SessionUser;
  availableClasses: string[];
}

export default function ItemAnalysisView({ examId, session, availableClasses }: ItemAnalysisViewProps) {
  const [classFilter, setClassFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{
    exam: { id: string; subject: string; kelas: string; duration: number };
    analysis: ExamPsychometricsSummary;
  } | null>(null);
  const [error, setError] = useState('');
  const [selectedItemForDistractor, setSelectedItemForDistractor] = useState<ItemAnalysisResult | null>(null);
  const [filterDifficulty, setFilterDifficulty] = useState<'all' | 'mudah' | 'sedang' | 'sukar'>('all');
  const [filterDiscrimination, setFilterDiscrimination] = useState<'all' | 'sangat_baik' | 'baik' | 'cukup' | 'jelek'>('all');

  async function loadAnalysis() {
    if (!examId || !session) return;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        examID: examId,
        userID: session.userID,
        token: session.token,
      });
      if (classFilter) params.set('classFilter', classFilter);

      const res = await fetch(`/api/responses/item-analysis?${params.toString()}`);
      const json = await res.json();
      if (json.error) {
        setError(json.error);
        setData(null);
      } else {
        setData(json);
      }
    } catch {
      setError('Gagal memuat data analisis butir soal.');
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAnalysis();
  }, [examId, classFilter]);

  function printAnalysisReport() {
    if (!data) return;
    const printElement = document.getElementById('item-analysis-print-content');
    if (!printElement) {
      alert('Konten laporan belum siap.');
      return;
    }

    const htmlContent = printElement.innerHTML;
    const printWindow = window.open('', '_blank', 'width=1024,height=800');
    if (!printWindow) {
      alert('Popup diblokir oleh browser. Izinkan popup untuk mencetak.');
      return;
    }

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Laporan Analisis Butir Soal - ${data.exam.subject}</title>
          <style>
            @page { size: A4 portrait; margin: 10mm 12mm; }
            body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #1e293b; line-height: 1.4; margin: 0; padding: 15px; }
            .header-kop { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
            .header-kop h1 { font-size: 16px; margin: 0; font-weight: 800; text-transform: uppercase; }
            .header-kop h2 { font-size: 13px; margin: 2px 0; font-weight: 600; }
            .header-kop p { font-size: 10px; margin: 0; color: #64748b; }
            .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px; }
            .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 14px; }
            .kpi-box { border: 1px solid #cbd5e1; padding: 6px; text-align: center; border-radius: 4px; background: #fff; }
            .kpi-box strong { display: block; font-size: 14px; margin-top: 2px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 15px; font-size: 10.5px; }
            th, td { border: 1px solid #94a3b8; padding: 5px 6px; text-align: left; }
            th { background-color: #f1f5f9; font-weight: 700; text-align: center; }
            .text-center { text-align: center; }
            .text-right { text-align: right; }
            .badge { padding: 1px 4px; border-radius: 3px; font-weight: 600; font-size: 9px; display: inline-block; }
            .sig-table { width: 100%; margin-top: 25px; border: none; }
            .sig-table td { border: none; padding: 0; text-align: center; }
          </style>
        </head>
        <body>
          ${htmlContent}
          <script>
            window.onload = function() { window.print(); window.close(); }
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  }

  if (loading && !data) {
    return (
      <div className="dash-card p-12 text-center">
        <i className="fas fa-circle-notch fa-spin text-3xl text-indigo-500 mb-3" />
        <p className="text-sm font-semibold text-slate-600">Menghitung analisis butir soal & psikometri...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="dash-card p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center mx-auto mb-3 text-xl">
          <i className="fas fa-chart-pie" />
        </div>
        <p className="text-sm font-bold text-slate-700">{error || 'Data analisis tidak tersedia.'}</p>
        <p className="text-xs text-slate-500 mt-1">Pastikan sudah ada siswa yang mengumpulkan jawaban pada ujian ini.</p>
        <button
          onClick={loadAnalysis}
          className="mt-4 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-600/20"
        >
          <i className="fas fa-rotate-right mr-1.5" />
          Coba Lagi
        </button>
      </div>
    );
  }

  const { analysis } = data;
  const filteredItems = (analysis.items || []).filter(item => {
    if (filterDifficulty === 'mudah' && item.difficultyLabel !== 'Mudah') return false;
    if (filterDifficulty === 'sedang' && item.difficultyLabel !== 'Sedang') return false;
    if (filterDifficulty === 'sukar' && item.difficultyLabel !== 'Sukar') return false;

    if (filterDiscrimination === 'sangat_baik' && item.discriminationLabel !== 'Sangat Baik') return false;
    if (filterDiscrimination === 'baik' && item.discriminationLabel !== 'Baik') return false;
    if (filterDiscrimination === 'cukup' && item.discriminationLabel !== 'Cukup') return false;
    if (filterDiscrimination === 'jelek' && item.discriminationLabel !== 'Jelek / Ditolak') return false;

    return true;
  });

  return (
    <div className="space-y-2.5 fade-in flex-1 min-h-0 overflow-y-auto pr-0.5">
      {/* TOOLBAR FILTER & CETAK */}
      <div className="dash-card px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-bold text-slate-500">Kelas:</label>
          <select
            value={classFilter}
            onChange={e => setClassFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white text-xs px-2.5 min-w-[150px] text-slate-700"
          >
            <option value="">Semua Kelas Peserta</option>
            {availableClasses.map(cls => (
              <option key={cls} value={cls}>Kelas {cls}</option>
            ))}
          </select>

          <button
            onClick={loadAnalysis}
            disabled={loading}
            className="h-8 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs flex items-center gap-1.5 transition-all"
          >
            <i className={`fas fa-rotate-right ${loading ? 'fa-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <button
          onClick={printAnalysisReport}
          className="h-8 px-3 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white rounded-lg text-xs font-bold shadow-sm flex items-center gap-1.5 transition-all"
        >
          <i className="fas fa-print" />
          <span>Cetak Laporan</span>
        </button>
      </div>

      {/* KPI PSIKOMETRI & RINGKASAN */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="dash-card p-2.5 sm:p-3 border-l-4 border-indigo-500">
          <p className="text-[11px] text-slate-500 font-semibold">Reliabilitas Tes (Alpha)</p>
          <div className="flex items-baseline gap-2 mt-0.5">
            <span className="text-xl font-black text-slate-800 font-heading">{analysis.cronbachAlpha}</span>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              analysis.cronbachAlpha >= 0.70 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
            }`}>
              {analysis.reliabilityLabel}
            </span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5">KR-20 / Cronbach&apos;s Alpha</p>
        </div>

        <div className="dash-card p-2.5 sm:p-3 border-l-4 border-blue-500">
          <p className="text-[11px] text-slate-500 font-semibold">Rata-rata Skor</p>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-xl font-black text-slate-800 font-heading">{analysis.meanScore}</span>
            <span className="text-xs text-slate-500">/ 100</span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5">SD: {analysis.stdDev} • Median: {analysis.medianScore}</p>
        </div>

        <div className="dash-card p-2.5 sm:p-3 border-l-4 border-emerald-500">
          <p className="text-[11px] text-slate-500 font-semibold">Skor Tertinggi / Terendah</p>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-xl font-black text-emerald-600 font-heading">{analysis.maxScore}</span>
            <span className="text-slate-400 text-xs">/</span>
            <span className="text-xl font-black text-rose-600 font-heading">{analysis.minScore}</span>
          </div>
          <p className="text-[10px] text-slate-400 mt-0.5">Total {analysis.totalParticipants} Siswa Diuji</p>
        </div>

        <div className="dash-card p-2.5 sm:p-3 border-l-4 border-purple-500">
          <p className="text-[11px] text-slate-500 font-semibold">Kualitas Butir Soal</p>
          <div className="flex items-baseline gap-1.5 mt-0.5">
            <span className="text-xl font-black text-purple-600 font-heading">
              {analysis.discriminationSummary.sangatBaik + analysis.discriminationSummary.baik}
            </span>
            <span className="text-xs text-slate-500">dari {analysis.totalQuestions} Baik</span>
          </div>
          <p className="text-[10px] text-rose-500 mt-0.5">{analysis.discriminationSummary.jelek} butir perlu diganti</p>
        </div>
      </div>

      {/* PROPORSI KESUKARAN & DAYA BEDA */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <div className="dash-card p-3 space-y-2">
          <h3 className="font-bold text-xs sm:text-sm text-slate-700 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <i className="fas fa-gauge-high text-blue-500" />
              <span>Distribusi Tingkat Kesukaran (P)</span>
            </span>
            <span className="text-[11px] text-slate-400">{analysis.totalQuestions} Butir</span>
          </h3>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="p-2 bg-sky-50 border border-sky-100 rounded-xl">
              <p className="text-[11px] font-bold text-sky-800">Mudah (&gt;0.70)</p>
              <p className="text-lg font-black text-sky-600 leading-tight mt-0.5">{analysis.difficultySummary.mudah}</p>
              <p className="text-[10px] text-sky-600/80">
                {Math.round((analysis.difficultySummary.mudah / Math.max(1, analysis.totalQuestions)) * 100)}%
              </p>
            </div>
            <div className="p-2 bg-emerald-50 border border-emerald-100 rounded-xl">
              <p className="text-[11px] font-bold text-emerald-800">Sedang (0.3-0.7)</p>
              <p className="text-lg font-black text-emerald-600 leading-tight mt-0.5">{analysis.difficultySummary.sedang}</p>
              <p className="text-[10px] text-emerald-600/80">
                {Math.round((analysis.difficultySummary.sedang / Math.max(1, analysis.totalQuestions)) * 100)}%
              </p>
            </div>
            <div className="p-2 bg-rose-50 border border-rose-100 rounded-xl">
              <p className="text-[11px] font-bold text-rose-800">Sukar (&lt;0.30)</p>
              <p className="text-lg font-black text-rose-600 leading-tight mt-0.5">{analysis.difficultySummary.sukar}</p>
              <p className="text-[10px] text-rose-600/80">
                {Math.round((analysis.difficultySummary.sukar / Math.max(1, analysis.totalQuestions)) * 100)}%
              </p>
            </div>
          </div>
        </div>

        <div className="dash-card p-3 space-y-2">
          <h3 className="font-bold text-xs sm:text-sm text-slate-700 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <i className="fas fa-arrows-split-up-and-left text-indigo-500" />
              <span>Distribusi Daya Pembeda (D)</span>
            </span>
            <span className="text-[11px] text-slate-400">Kelompok 27% Atas &amp; Bawah</span>
          </h3>
          <div className="grid grid-cols-4 gap-1.5 text-center">
            <div className="p-2 bg-emerald-50 border border-emerald-100 rounded-xl">
              <p className="text-[11px] font-bold text-emerald-800">Sangat Baik</p>
              <p className="text-lg font-black text-emerald-600 mt-0.5">{analysis.discriminationSummary.sangatBaik}</p>
            </div>
            <div className="p-2 bg-blue-50 border border-blue-100 rounded-xl">
              <p className="text-[11px] font-bold text-blue-800">Baik</p>
              <p className="text-lg font-black text-blue-600 mt-0.5">{analysis.discriminationSummary.baik}</p>
            </div>
            <div className="p-2 bg-amber-50 border border-amber-100 rounded-xl">
              <p className="text-[11px] font-bold text-amber-800">Cukup</p>
              <p className="text-lg font-black text-amber-600 mt-0.5">{analysis.discriminationSummary.cukup}</p>
            </div>
            <div className="p-2 bg-rose-50 border border-rose-100 rounded-xl">
              <p className="text-[11px] font-bold text-rose-800">Jelek</p>
              <p className="text-lg font-black text-rose-600 mt-0.5">{analysis.discriminationSummary.jelek}</p>
            </div>
          </div>
        </div>
      </div>

      {/* TABEL ANALISIS BUTIR SOAL */}
      <div className="dash-card p-3 space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <h3 className="font-bold text-xs sm:text-sm text-slate-800 flex items-center gap-2 font-heading">
            <i className="fas fa-list-check text-indigo-500" />
            <span>Tabel Analisis Butir Soal &amp; Daya Beda</span>
          </h3>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={filterDifficulty}
              onChange={e => setFilterDifficulty(e.target.value as any)}
              className="h-7 rounded-lg border border-slate-300 bg-white text-xs px-2 text-slate-700"
            >
              <option value="all">Semua Kesukaran</option>
              <option value="mudah">Hanya Mudah</option>
              <option value="sedang">Hanya Sedang</option>
              <option value="sukar">Hanya Sukar</option>
            </select>

            <select
              value={filterDiscrimination}
              onChange={e => setFilterDiscrimination(e.target.value as any)}
              className="h-7 rounded-lg border border-slate-300 bg-white text-xs px-2 text-slate-700"
            >
              <option value="all">Semua Daya Beda</option>
              <option value="sangat_baik">Sangat Baik (D &ge; 0.40)</option>
              <option value="baik">Baik (0.30 - 0.39)</option>
              <option value="cukup">Cukup (0.20 - 0.29)</option>
              <option value="jelek">Jelek / Ditolak (D &lt; 0.20)</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-600 border-b border-slate-200">
                <th className="py-2 px-2.5 font-bold text-center w-10">No</th>
                <th className="py-2 px-2.5 font-bold w-20">Tipe</th>
                <th className="py-2 px-2.5 font-bold">Cuplikan Soal</th>
                <th className="py-2 px-2.5 font-bold text-center">Benar / Peserta</th>
                <th className="py-2 px-2.5 font-bold text-center">Kesukaran (P)</th>
                <th className="py-2 px-2.5 font-bold text-center">Daya Beda (D)</th>
                <th className="py-2 px-2.5 font-bold text-center">Rekomendasi</th>
                <th className="py-2 px-2.5 font-bold text-center w-24">Pengecoh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredItems.map(item => (
                <tr key={item.questionId} className="hover:bg-slate-50/80 transition-colors">
                  <td className="py-2 px-2.5 text-center font-bold text-slate-800">
                    {item.questionNumber}
                  </td>
                  <td className="py-2 px-2.5">
                    <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                      {item.type}
                    </span>
                  </td>
                  <td className="py-2 px-2.5 max-w-xs sm:max-w-md">
                    <p className="text-slate-800 font-medium truncate">{item.contentSnippet}</p>
                  </td>
                  <td className="py-2 px-2.5 text-center">
                    <span className="font-bold text-slate-700">{item.correctCount}</span>
                    <span className="text-slate-400">/{item.totalParticipants}</span>
                  </td>
                  <td className="py-2 px-2.5 text-center">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold text-[11px] border ${item.difficultyColor}`}>
                      <span>{item.difficultyIndex}</span>
                      <span>({item.difficultyLabel})</span>
                    </span>
                  </td>
                  <td className="py-2 px-2.5 text-center">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold text-[11px] border ${item.discriminationBadgeBg}`}>
                      <span>{item.discriminationIndex}</span>
                      <span>({item.discriminationLabel})</span>
                    </span>
                  </td>
                  <td className="py-2 px-2.5 text-center">
                    <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${item.recommendationColor}`}>
                      {item.recommendation}
                    </span>
                  </td>
                  <td className="py-2 px-2.5 text-center">
                    {item.distractors.length > 0 ? (
                      <button
                        onClick={() => setSelectedItemForDistractor(item)}
                        className="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md border border-indigo-200 transition-all flex items-center justify-center gap-1 mx-auto"
                      >
                        <i className="fas fa-chart-simple text-[10px]" />
                        <span>Opsi ({item.distractors.length})</span>
                      </button>
                    ) : (
                      <span className="text-slate-400 text-[11px]">-</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL DETAIL PENGECOH / DISTRACTOR ANALYSIS */}
      {selectedItemForDistractor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm fade-in">
          <div className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl max-w-2xl w-full p-5 sm:p-6 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <div>
                <h3 className="font-bold text-slate-800 text-base font-heading flex items-center gap-2">
                  <i className="fas fa-chart-pie text-indigo-500" />
                  <span>Analisis Pengecoh Soal #{selectedItemForDistractor.questionNumber}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tingkat Kesukaran: <strong className="text-slate-700">{selectedItemForDistractor.difficultyIndex} ({selectedItemForDistractor.difficultyLabel})</strong> • Daya Pembeda: <strong className="text-slate-700">{selectedItemForDistractor.discriminationIndex} ({selectedItemForDistractor.discriminationLabel})</strong>
                </p>
              </div>
              <button
                onClick={() => setSelectedItemForDistractor(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-all"
              >
                <i className="fas fa-times" />
              </button>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl mb-4 text-xs text-slate-700 leading-relaxed max-h-24 overflow-y-auto">
              {selectedItemForDistractor.contentSnippet}
            </div>

            <div className="overflow-x-auto flex-1">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-600 border-b border-slate-200">
                    <th className="py-2.5 px-3 font-bold text-center w-12">Opsi</th>
                    <th className="py-2.5 px-3 font-bold">Pilihan Jawaban</th>
                    <th className="py-2.5 px-3 font-bold text-center">Pemilih Total</th>
                    <th className="py-2.5 px-3 font-bold text-center">Atas (27%)</th>
                    <th className="py-2.5 px-3 font-bold text-center">Bawah (27%)</th>
                    <th className="py-2.5 px-3 font-bold">Status Efektivitas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedItemForDistractor.distractors.map(d => (
                    <tr
                      key={d.optionKey}
                      className={d.isCorrect ? 'bg-emerald-50/60 font-semibold text-emerald-950' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 px-3 text-center">
                        <span className={`w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold ${
                          d.isCorrect ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                        }`}>
                          {d.optionKey}
                        </span>
                      </td>
                      <td className="py-3 px-3">{d.optionText}</td>
                      <td className="py-3 px-3 text-center">
                        <span>{d.totalSelected}</span>
                        <span className="text-slate-400 text-[10px] ml-1">({d.pctTotal}%)</span>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span>{d.upperSelected}</span>
                        <span className="text-slate-400 text-[10px] ml-1">({d.pctUpper}%)</span>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span>{d.lowerSelected}</span>
                        <span className="text-slate-400 text-[10px] ml-1">({d.pctLower}%)</span>
                      </td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          d.isCorrect
                            ? 'bg-emerald-100 text-emerald-800'
                            : d.isEffective
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-rose-100 text-rose-800'
                        }`}>
                          <i className={`fas ${d.isEffective ? 'fa-check-circle' : 'fa-triangle-exclamation'} text-[9px]`} />
                          <span>{d.statusMessage}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setSelectedItemForDistractor(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-xl transition-all"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TEMPLATE PRINT REPORT (HIDDEN IN SCREEN) */}
      <div id="item-analysis-print-content" style={{ display: 'none' }}>
        <div className="header-kop">
          <h1>LAPORAN ANALISIS BUTIR SOAL & PSIKOMETRI</h1>
          <h2>MATA PELAJARAN: {data.exam.subject}</h2>
          <p>Kelas: {data.exam.kelas} • Durasi: {data.exam.duration} Menit • Dicetak: {new Date().toLocaleDateString('id-ID', { dateStyle: 'full' })}</p>
        </div>

        <div className="info-grid">
          <div>
            <p><strong>Total Peserta Ujian:</strong> {analysis.totalParticipants} Siswa</p>
            <p><strong>Jumlah Butir Soal:</strong> {analysis.totalQuestions} Soal</p>
            <p><strong>Reliabilitas Tes (KR-20 / Alpha):</strong> {analysis.cronbachAlpha} ({analysis.reliabilityLabel})</p>
          </div>
          <div>
            <p><strong>Nilai Rata-rata (Mean):</strong> {analysis.meanScore}</p>
            <p><strong>Standar Deviasi:</strong> {analysis.stdDev}</p>
            <p><strong>Nilai Tertinggi / Terendah:</strong> {analysis.maxScore} / {analysis.minScore}</p>
          </div>
        </div>

        <div className="kpi-row">
          <div className="kpi-box">
            <span>Soal Mudah (P &gt; 0.70)</span>
            <strong>{analysis.difficultySummary.mudah} Soal</strong>
          </div>
          <div className="kpi-box">
            <span>Soal Sedang (0.30 - 0.70)</span>
            <strong>{analysis.difficultySummary.sedang} Soal</strong>
          </div>
          <div className="kpi-box">
            <span>Soal Sukar (P &lt; 0.30)</span>
            <strong>{analysis.difficultySummary.sukar} Soal</strong>
          </div>
          <div className="kpi-box">
            <span>Daya Beda Baik</span>
            <strong>{analysis.discriminationSummary.sangatBaik + analysis.discriminationSummary.baik} Soal</strong>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th style={{ width: '30px' }}>No</th>
              <th style={{ width: '60px' }}>Tipe</th>
              <th>Cuplikan Teks Soal</th>
              <th style={{ width: '50px' }}>Benar</th>
              <th style={{ width: '70px' }}>Kesukaran (P)</th>
              <th style={{ width: '70px' }}>Daya Beda (D)</th>
              <th style={{ width: '110px' }}>Rekomendasi</th>
            </tr>
          </thead>
          <tbody>
            {analysis.items.map(item => (
              <tr key={item.questionId}>
                <td className="text-center"><strong>{item.questionNumber}</strong></td>
                <td className="text-center">{item.type}</td>
                <td>{item.contentSnippet}</td>
                <td className="text-center">{item.correctCount}/{item.totalParticipants}</td>
                <td className="text-center">{item.difficultyIndex} ({item.difficultyLabel})</td>
                <td className="text-center">{item.discriminationIndex} ({item.discriminationLabel})</td>
                <td className="text-center"><strong>{item.recommendation}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>

        <table className="sig-table">
          <tbody>
            <tr>
              <td style={{ width: '50%' }}>
                <p>Mengetahui,<br />Kepala Sekolah</p>
                <div style={{ height: '50px' }} />
                <p><strong>_________________________</strong><br />NIP. .........................................</p>
              </td>
              <td style={{ width: '50%' }}>
                <p>Guru Mata Pelajaran,<br />Pengampu Ujian</p>
                <div style={{ height: '50px' }} />
                <p><strong>_________________________</strong><br />NIP. .........................................</p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
