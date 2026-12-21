'use client';

import ModalBox from './modal-box';

export type ItemAnalysisModalResult = {
  success: boolean;
  message?: string;
  exam?: { exam_id: string; subject: string; kelas: string };
  participants?: { total: number; upperGroup: number; lowerGroup: number };
  summary?: { avgPValue: number; avgDiscrimination: number };
  items?: Array<{
    no: number;
    question_id: string;
    type: string;
    point: number;
    content: string;
    answeredCount: number;
    correctCount: number;
    incorrectCount: number;
    pValue: number;
    difficultyLabel: string;
    discriminationIndex: number;
    optionStats: Array<{
      option: string;
      selectedCount: number;
      selectedPct: number;
      isCorrect: boolean;
    }>;
  }>;
};

interface ItemAnalysisModalProps {
  isAdmin: boolean;
  selectedExam: string;
  setSelectedExam: (examId: string) => void;
  exams: Array<{ exam_id: string; subject: string; kelas: string }>;
  analysisLoading: boolean;
  analysisResult: ItemAnalysisModalResult | null;
  typeLabels: Record<string, string>;
  stripHtml: (html: string) => string;
  onLoadAnalysis: () => void;
  onReloadExams: () => void;
  onClose: () => void;
}

export default function ItemAnalysisModal({
  isAdmin,
  selectedExam,
  setSelectedExam,
  exams,
  analysisLoading,
  analysisResult,
  typeLabels,
  stripHtml,
  onLoadAnalysis,
  onReloadExams,
  onClose,
}: ItemAnalysisModalProps) {
  return (
    <ModalBox onClose={onClose} maxWidth="max-w-6xl">
      <div className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2">
              <i className="fas fa-chart-line text-fuchsia-600" /> Analitik Butir
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {analysisResult?.exam
                ? `${analysisResult.exam.subject} - ${analysisResult.exam.kelas}`
                : 'Pilih ujian lalu jalankan analitik butir.'}
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 text-slate-500">
            <i className="fas fa-times" />
          </button>
        </div>

        {isAdmin && (
          <div className="rounded-xl border border-fuchsia-100 bg-fuchsia-50/50 p-3">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_auto] gap-2">
              <select
                value={selectedExam}
                onChange={(e) => setSelectedExam(e.target.value)}
                className="input-modern text-sm"
                title="Pilih ujian untuk analitik butir"
              >
                <option value="">Pilih Ujian (Analitik)</option>
                {exams.map((exam) => (
                  <option key={exam.exam_id} value={exam.exam_id}>
                    {exam.subject} - {exam.kelas}
                  </option>
                ))}
              </select>
              <button
                onClick={onLoadAnalysis}
                disabled={!selectedExam || analysisLoading}
                className="px-4 py-2 rounded-xl border border-fuchsia-200 text-fuchsia-700 bg-white hover:bg-fuchsia-50 text-sm font-semibold disabled:opacity-50"
              >
                {analysisLoading ? (
                  <>
                    <i className="fas fa-circle-notch fa-spin mr-1" /> Memuat...
                  </>
                ) : (
                  <>
                    <i className="fas fa-chart-line mr-1" /> Tampilkan Analisis
                  </>
                )}
              </button>
              <button
                onClick={onReloadExams}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 bg-white hover:bg-slate-50 text-sm font-semibold"
              >
                <i className="fas fa-rotate-right mr-1" /> Muat Ulang Ujian
              </button>
            </div>
            {exams.length === 0 && (
              <p className="mt-2 text-xs text-amber-700">
                Belum ada daftar ujian untuk dianalisis.
              </p>
            )}
          </div>
        )}

        {analysisLoading ? (
          <div className="py-10 text-center text-slate-400">
            <i className="fas fa-circle-notch fa-spin text-3xl mb-2 block" />
            Memuat analitik butir...
          </div>
        ) : !analysisResult?.success ? (
          <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm">
            {analysisResult?.message || 'Analitik belum tersedia.'}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-xs text-slate-500">Peserta</p>
                <p className="font-bold text-slate-700">{analysisResult.participants?.total || 0}</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-xs text-slate-500">Kelompok Atas</p>
                <p className="font-bold text-slate-700">{analysisResult.participants?.upperGroup || 0}</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-xs text-slate-500">Rata-rata p-value</p>
                <p className="font-bold text-slate-700">{analysisResult.summary?.avgPValue ?? 0}</p>
              </div>
              <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                <p className="text-xs text-slate-500">Rata-rata D</p>
                <p className="font-bold text-slate-700">{analysisResult.summary?.avgDiscrimination ?? 0}</p>
              </div>
            </div>

            <div className="max-h-[65vh] overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-slate-50 z-10">
                  <tr className="text-left text-slate-600">
                    <th className="px-3 py-2">No</th>
                    <th className="px-3 py-2">Tipe</th>
                    <th className="px-3 py-2">Diisi</th>
                    <th className="px-3 py-2">Benar</th>
                    <th className="px-3 py-2">p-value</th>
                    <th className="px-3 py-2">Kategori</th>
                    <th className="px-3 py-2">D</th>
                    <th className="px-3 py-2">Distraktor</th>
                    <th className="px-3 py-2">Cuplikan</th>
                  </tr>
                </thead>
                <tbody>
                  {(analysisResult.items || []).map((item) => (
                    <tr key={item.question_id} className="border-t border-slate-100 text-slate-700 align-top">
                      <td className="px-3 py-2">{item.no}</td>
                      <td className="px-3 py-2">{typeLabels[item.type] || item.type}</td>
                      <td className="px-3 py-2">{item.answeredCount}</td>
                      <td className="px-3 py-2">{item.correctCount}</td>
                      <td className="px-3 py-2">{item.pValue}</td>
                      <td className="px-3 py-2 capitalize">{item.difficultyLabel}</td>
                      <td className="px-3 py-2">{item.discriminationIndex}</td>
                      <td className="px-3 py-2">
                        {item.optionStats && item.optionStats.length > 0 ? (
                          <div className="space-y-0.5">
                            {item.optionStats.map((opt, idx) => (
                              <div
                                key={`${item.question_id}-${idx}`}
                                className={`text-[11px] ${
                                  opt.isCorrect ? 'text-green-700 font-semibold' : 'text-slate-600'
                                }`}
                              >
                                {stripHtml(opt.option).slice(0, 24)}
                                {stripHtml(opt.option).length > 24 ? '...' : ''}: {opt.selectedCount} (
                                {opt.selectedPct}%)
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {stripHtml(item.content).slice(0, 90)}
                        {stripHtml(item.content).length > 90 ? '...' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </ModalBox>
  );
}
