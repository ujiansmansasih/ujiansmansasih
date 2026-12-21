'use client';

import ModalBox from './modal-box';

export interface PreviewableBankQuestion {
  type: string;
  subject: string;
  kelas: string;
  point: number;
  content: string;
  image_url: string;
  options: unknown;
  correct_answer: string;
}

interface PreviewQuestionModalProps {
  question: PreviewableBankQuestion;
  typeColors: Record<string, string>;
  typeLabels: Record<string, string>;
  stripHtml: (html: string) => string;
  stripOptionPrefixForDisplay: (optionHtml: string) => string;
  isOptionCorrectKey: (optionHtml: string, idx: number, correctAnswer: string, type: string) => boolean;
  onEdit: () => void;
  onClose: () => void;
}

export default function PreviewQuestionModal({
  question,
  typeColors,
  typeLabels,
  stripHtml,
  stripOptionPrefixForDisplay,
  isOptionCorrectKey,
  onEdit,
  onClose,
}: PreviewQuestionModalProps) {
  return (
    <ModalBox onClose={onClose} maxWidth="max-w-xl">
      {/* Header */}
      <div className="flex-shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-white">
        <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base">
          <i className="fas fa-eye text-blue-500" /> Preview Soal
        </h3>
        <button
          onClick={onClose}
          className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-all cursor-pointer"
          title="Tutup (Esc)"
        >
          <i className="fas fa-times text-base" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4 bg-white">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`badge ${typeColors[question.type]}`}>{typeLabels[question.type]}</span>
          <span className="text-xs text-slate-500 font-medium bg-slate-100 px-2 py-0.5 rounded">
            {question.subject} • Kelas {question.kelas}
          </span>
          {question.type === 'Esai' ? (
            <span className="text-xs text-slate-500 font-semibold bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
              Manual (Koreksi Guru)
            </span>
          ) : (
            <span className="text-xs text-amber-600 font-semibold bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded">
              {question.point} poin
            </span>
          )}
        </div>
        <div
          className="text-sm text-slate-700 leading-relaxed p-4 bg-slate-50 rounded-xl question-content whitespace-pre-line"
          dangerouslySetInnerHTML={{ __html: question.content }}
        />
        {question.image_url && (
          <div className="w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
            <img
              src={question.image_url}
              alt="Gambar soal"
              className="w-full h-auto object-contain max-h-64"
              loading="lazy"
            />
          </div>
        )}
        {Array.isArray(question.options) && (question.options as unknown[]).length > 0 && (
          <div className="space-y-2">
            {question.type === 'JODOH' ? (
              (question.options as Array<{ q: string; a: string }>).map((pair, i) => (
                <div key={i} className="flex items-center gap-3 text-sm">
                  <span className="flex-1 bg-blue-50 p-2 rounded-lg text-blue-800">{pair.q}</span>
                  <i className="fas fa-arrow-right text-slate-400" />
                  <span className="flex-1 bg-green-50 p-2 rounded-lg text-green-800">{pair.a}</span>
                </div>
              ))
            ) : question.type === 'BS' ? (
              (() => {
                let keyObj: Record<string, string> = {};
                try {
                  keyObj = JSON.parse(question.correct_answer);
                } catch {
                  /* empty */
                }
                return (question.options as string[]).map((stmt, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200 text-sm"
                  >
                    <span className="flex-1 text-slate-700">{stripHtml(String(stmt))}</span>
                    <span
                      className={`ml-3 font-bold ${
                        keyObj[i] === 'Benar' ? 'text-green-600' : 'text-red-500'
                      }`}
                    >
                      {keyObj[i] || '-'}
                    </span>
                  </div>
                ));
              })()
            ) : (
              (question.options as string[]).map((opt, i) => {
                const optionHtml = String(opt || '');
                const optionHtmlDisplay = stripOptionPrefixForDisplay(optionHtml);
                const isKey = isOptionCorrectKey(optionHtml, i, question.correct_answer, question.type);
                const letter = String.fromCharCode(65 + i);
                return (
                  <div
                    key={i}
                    className={`flex items-center gap-3 p-3 rounded-xl border-2 text-sm ${
                      isKey ? 'border-green-400 bg-green-50 font-medium' : 'border-slate-200'
                    }`}
                  >
                    <span
                      className={`w-6 h-6 ${
                        question.type === 'PG_KOMPLEKS' ? 'rounded-md' : 'rounded-full'
                      } flex items-center justify-center text-xs font-bold flex-shrink-0 ${
                        isKey ? 'bg-green-600 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {letter}
                    </span>
                    <span className="flex-1" dangerouslySetInnerHTML={{ __html: optionHtmlDisplay }} />
                    {isKey && <i className="fas fa-check-circle text-green-500 ml-auto flex-shrink-0" />}
                  </div>
                );
              })
            )}
          </div>
        )}
        {question.type === 'Esai' && (
          <div className="p-3 bg-amber-50 rounded-xl text-sm text-amber-700 italic">
            Soal esai - dinilai manual oleh guru
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex-shrink-0 px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
        <button
          onClick={() => {
            onClose();
            onEdit();
          }}
          className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
        >
          <i className="fas fa-edit" /> Edit Butir Soal
        </button>
        <button
          onClick={onClose}
          className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold transition-all cursor-pointer"
        >
          Tutup
        </button>
      </div>
    </ModalBox>
  );
}
