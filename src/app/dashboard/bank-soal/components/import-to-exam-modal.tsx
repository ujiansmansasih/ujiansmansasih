'use client';

import ModalBox from './modal-box';

interface ExamOption {
  exam_id: string;
  subject: string;
  kelas: string;
}

interface SelectedQuestionPreview {
  bank_id: string;
  type: string;
  content: string;
}

interface ImportToExamModalProps {
  selectedIds: Set<string>;
  selectedExam: string;
  setSelectedExam: (examId: string) => void;
  exams: ExamOption[];
  questions: SelectedQuestionPreview[];
  typeColors: Record<string, string>;
  stripHtml: (html: string) => string;
  importing: boolean;
  onReloadExams: () => void;
  onClose: () => void;
  onImport: () => void;
}

export default function ImportToExamModal({
  selectedIds,
  selectedExam,
  setSelectedExam,
  exams,
  questions,
  typeColors,
  stripHtml,
  importing,
  onReloadExams,
  onClose,
  onImport,
}: ImportToExamModalProps) {
  return (
    <ModalBox onClose={onClose} maxWidth="max-w-md">
      <div className="p-6">
        <h3 className="text-lg font-bold text-slate-800 font-heading mb-2 flex items-center gap-2">
          <i className="fas fa-file-import text-green-500" /> Import Soal ke Ujian
        </h3>
        <p className="text-slate-500 text-sm mb-4">
          <strong>{selectedIds.size} soal</strong> dipilih. Pilih ujian tujuan:
        </p>
        <div className="space-y-3">
          <div>
            <label className="block text-sm font-semibold text-slate-600 mb-1">Pilih Ujian</label>
            <select
              value={selectedExam}
              onChange={(e) => setSelectedExam(e.target.value)}
              className="input-modern"
            >
              <option value="">-- Pilih Ujian --</option>
              {exams.map((e) => (
                <option key={e.exam_id} value={e.exam_id}>
                  {e.subject} - {e.kelas}
                </option>
              ))}
            </select>
            {exams.length === 0 && (
              <div className="mt-2 flex items-center justify-between">
                <p className="text-xs text-amber-600">
                  <i className="fas fa-exclamation-triangle mr-1" />
                  Belum ada ujian.
                </p>
                <button
                  onClick={onReloadExams}
                  className="text-xs px-2 py-1 bg-blue-50 text-blue-600 rounded-lg font-semibold"
                >
                  <i className="fas fa-sync mr-1" />
                  Muat Ulang
                </button>
              </div>
            )}
          </div>
          <div className="bg-slate-50 rounded-xl p-3 max-h-36 overflow-y-auto">
            <p className="text-xs font-semibold text-slate-500 mb-2">Soal dipilih:</p>
            {Array.from(selectedIds).map((id) => {
              const q = questions.find((item) => item.bank_id === id);
              if (!q) return null;
              return (
                <div
                  key={id}
                  className="text-xs text-slate-600 py-1 border-b border-slate-100 last:border-0 flex items-center gap-2"
                >
                  <span className={`badge ${typeColors[q.type]}`}>{q.type}</span>
                  {stripHtml(q.content).slice(0, 50)}...
                </div>
              );
            })}
          </div>
        </div>
        <div className="flex gap-3 mt-5">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            onClick={onImport}
            disabled={!selectedExam || importing}
            className="flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {importing ? (
              <>
                <i className="fas fa-circle-notch fa-spin" /> Mengimport...
              </>
            ) : (
              <>
                <i className="fas fa-check" /> Import
              </>
            )}
          </button>
        </div>
      </div>
    </ModalBox>
  );
}
