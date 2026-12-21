'use client';

import { memo } from 'react';
import { optimizeEmbeddedHtmlImages } from '@/lib/html-image-optimizer';

export interface ExamQuestionItem {
  question_id: string;
  type: string;
  content: string;
  image_url?: string;
  options: unknown;
  is_required: boolean;
  point: number;
}

export type ExamAnswers = Record<string, unknown>;

const OPTION_PREFIX_PATTERNS: RegExp[] = [
  // Contoh: "A. ...", "A)...", "(A) ..."
  /^(\s*)(?:\([A-Za-z]\)|[A-Za-z][\.\):])(?:\s|&nbsp;|\u00A0)*/i,
  // Contoh: "<p>A. ...</p>", "<strong>A.</strong> ..."
  /^(\s*(?:<[^>]+>\s*)+)(?:\([A-Za-z]\)|[A-Za-z][\.\):])(?:\s|&nbsp;|\u00A0)*/i,
];

function stripOptionPrefixForDisplay(optionHtml: string): string {
  let cleaned = optionHtml;

  for (const pattern of OPTION_PREFIX_PATTERNS) {
    const next = cleaned.replace(pattern, '$1');
    if (next !== cleaned) {
      cleaned = next;
      break;
    }
  }

  // Bersihkan tag kosong sisa wrapper label, misal <strong></strong>
  cleaned = cleaned.replace(/<(strong|b|span|font)[^>]*>\s*<\/\1>/gi, '');
  return cleaned;
}

export const QuestionInput = memo(function QuestionInput({
  q,
  answers,
  setAnswer,
  fontSizeClass = 'text-sm sm:text-base',
}: {
  q: ExamQuestionItem;
  answers: ExamAnswers;
  setAnswer: (id: string, v: unknown) => void;
  fontSizeClass?: string;
}) {
  const opts = Array.isArray(q.options) ? (q.options as unknown[]) : [];

  if (q.type === 'PG') {
    return (
      <div className="space-y-3">
        {opts.map((opt, i) => {
          const text = String(opt);
          const displayText = optimizeEmbeddedHtmlImages(stripOptionPrefixForDisplay(text));
          const isChecked = answers[q.question_id] === text;
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input
                type="radio"
                name={q.question_id}
                value={text}
                checked={isChecked}
                onChange={() => setAnswer(q.question_id, text)}
                className="sr-only"
              />
              <div className="custom-radio">
                <div className="custom-radio-dot" />
              </div>
              <span
                className={`question-content ${fontSizeClass}`}
                dangerouslySetInnerHTML={{ __html: displayText }}
              />
            </label>
          );
        })}
      </div>
    );
  }

  if (q.type === 'PG_KOMPLEKS') {
    const selected: string[] = Array.isArray(answers[q.question_id])
      ? (answers[q.question_id] as string[])
      : [];
    const kurang = selected.length < 2;
    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs text-slate-500 italic">*Pilih minimal 2 jawaban yang benar</p>
          {kurang && selected.length > 0 && (
            <span className="text-xs font-semibold text-amber-600 flex items-center gap-1">
              <i className="fas fa-exclamation-circle" /> Belum memenuhi minimal 2 jawaban
            </span>
          )}
          {!kurang && (
            <span className="text-xs font-semibold text-green-600 flex items-center gap-1">
              <i className="fas fa-check-circle" /> {selected.length} dipilih
            </span>
          )}
        </div>
        {opts.map((opt, i) => {
          const text = String(opt);
          const displayText = optimizeEmbeddedHtmlImages(stripOptionPrefixForDisplay(text));
          const isChecked = selected.includes(text);
          return (
            <label key={i} className={`option-label ${isChecked ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={isChecked}
                className="sr-only"
                onChange={() => {
                  if (isChecked) {
                    const next = selected.filter((x) => x !== text);
                    setAnswer(q.question_id, next);
                  } else {
                    const next = [...selected, text];
                    setAnswer(q.question_id, next);
                  }
                }}
              />
              <div className="custom-radio rounded-md">
                <div className="custom-radio-dot rounded-sm" />
              </div>
              <span
                className={`question-content ${fontSizeClass}`}
                dangerouslySetInnerHTML={{ __html: displayText }}
              />
            </label>
          );
        })}
        {kurang && selected.length > 0 && (
          <div className="mt-2 p-2.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center gap-2 text-xs text-amber-700">
            <i className="fas fa-info-circle flex-shrink-0" />
            Soal ini membutuhkan minimal 2 jawaban. Periksa kembali apakah ada jawaban lain yang benar.
          </div>
        )}
        {selected.length === 0 && (
          <div className="mt-2 p-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-2 text-xs text-blue-700">
            <i className="fas fa-info-circle flex-shrink-0" />
            Pilih minimal 2 jawaban yang benar untuk soal ini.
          </div>
        )}
      </div>
    );
  }

  if (q.type === 'BS') {
    const bsAnswers = (answers[q.question_id] as Record<string, string>) || {};
    return (
      <div className="space-y-3">
        {opts.map((stmt, i) => {
          const stmtText = optimizeEmbeddedHtmlImages(stripOptionPrefixForDisplay(String(stmt)));
          return (
            <div
              key={i}
              className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-slate-50 rounded-xl border border-slate-200"
            >
              <div
                className={`flex-1 question-content ${fontSizeClass}`}
                dangerouslySetInnerHTML={{ __html: stmtText }}
              />
              <div className="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto sm:flex-shrink-0">
                {['Benar', 'Salah'].map((val) => (
                  <button
                    key={val}
                    onClick={() => setAnswer(q.question_id, { ...bsAnswers, [i]: val })}
                    className={`px-3 sm:px-4 py-2 rounded-lg text-sm font-semibold border-2 transition-all w-full sm:w-auto ${
                      bsAnswers[i] === val
                        ? val === 'Benar'
                          ? 'bg-green-500 border-green-500 text-white'
                          : 'bg-red-500 border-red-500 text-white'
                        : 'border-slate-200 text-slate-600 hover:border-blue-300'
                    }`}
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  if (q.type === 'JODOH') {
    const pairs = opts as Array<{ q: string; a: string }>;
    const jodohAns = (answers[q.question_id] as Record<string, string>) || {};
    const allAnswers = [...new Set(pairs.map((p) => p.a))].sort();

    return (
      <div className="space-y-3">
        <p className="text-xs text-slate-500 italic mb-1">
          *Pasangkan setiap item dengan jawaban yang tepat - setiap jawaban hanya bisa dipilih sekali
        </p>
        {pairs.map((pair, i) => {
          const currentVal = jodohAns[pair.q] || '';
          const usedByOthers = Object.entries(jodohAns)
            .filter(([key, val]) => key !== pair.q && val)
            .map(([, val]) => val);

          return (
            <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
              <div
                className={`w-full sm:flex-1 p-3 bg-blue-50 rounded-xl border border-blue-100 font-medium text-blue-800 ${fontSizeClass}`}
              >
                {pair.q}
              </div>
              <i className="fas fa-arrow-right text-slate-400 hidden sm:block flex-shrink-0" />
              <select
                value={currentVal}
                onChange={(e) => setAnswer(q.question_id, { ...jodohAns, [pair.q]: e.target.value })}
                className={`w-full sm:flex-1 input-modern ${fontSizeClass} ${
                  currentVal ? 'border-green-300 bg-green-50' : ''
                }`}
              >
                <option value="">-- Pilih jawaban --</option>
                {allAnswers.map((a) => (
                  <option
                    key={a}
                    value={a}
                    disabled={usedByOthers.includes(a)}
                    style={{ color: usedByOthers.includes(a) ? '#94a3b8' : undefined }}
                  >
                    {usedByOthers.includes(a) ? `✓ ${a} (sudah dipilih)` : a}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        <div className="flex items-center justify-between mt-1 text-xs text-slate-400">
          <span>
            {Object.values(jodohAns).filter(Boolean).length} / {pairs.length} pasangan dijodohkan
          </span>
          {Object.values(jodohAns).filter(Boolean).length === pairs.length && (
            <span className="text-green-600 font-semibold flex items-center gap-1">
              <i className="fas fa-check-circle" /> Semua terjodohkan
            </span>
          )}
        </div>
      </div>
    );
  }

  if (q.type === 'Esai') {
    return (
      <textarea
        value={String(answers[q.question_id] || '')}
        onChange={(e) => setAnswer(q.question_id, e.target.value)}
        rows={6}
        placeholder="Tuliskan jawaban Anda di sini..."
        className={`w-full p-3 sm:p-4 border-2 border-slate-200 rounded-xl resize-y focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 transition-all ${fontSizeClass}`}
        style={{ userSelect: 'text' }}
      />
    );
  }

  return null;
});
