'use client';

import type { Dispatch, SetStateAction } from 'react';
import { extractJenjangKelas } from '@/lib/class-utils';
import ModalWrapper from './modal-wrapper';

interface CloneQuestionModalProps {
  questionContent: string;
  questionImageUrl?: string;
  activeExamSubject?: string;
  activeExamKelas?: string;
  listKelas: string[];
  targets: string[];
  setTargets: Dispatch<SetStateAction<string[]>>;
  cloning: boolean;
  onClose: () => void;
  onExecute: () => void;
}

export default function CloneQuestionModal({
  questionContent,
  questionImageUrl,
  activeExamSubject,
  activeExamKelas,
  listKelas,
  targets,
  setTargets,
  cloning,
  onClose,
  onExecute,
}: CloneQuestionModalProps) {
  const currentExamClasses = String(activeExamKelas || '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  const currentJenjang = extractJenjangKelas(currentExamClasses[0] || '');
  const siblingClasses = listKelas.filter((k) => {
    if (currentExamClasses.includes(k)) return false;
    if (currentJenjang) return extractJenjangKelas(k) === currentJenjang;
    return true;
  });

  return (
    <ModalWrapper onClose={onClose} maxWidth="max-w-lg">
      <div className="p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h3 className="text-base font-bold text-slate-800 font-heading flex items-center gap-2">
            <i className="fas fa-copy text-purple-600" />
            Kloning Butir Soal ke Kelas / Ujian Lain
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-lg hover:bg-slate-100 text-slate-400 flex items-center justify-center cursor-pointer"
          >
            <i className="fas fa-times text-xs" />
          </button>
        </div>

        {/* Info Soal Sumber */}
        <div className="p-3 bg-purple-50/80 border border-purple-200/80 rounded-xl space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-purple-950">{activeExamSubject}</span>
            <span className="bg-purple-200/80 text-purple-900 font-bold px-2 py-0.5 rounded-full">
              Ujian Saat Ini: Kelas {activeExamKelas}
            </span>
          </div>
          <p
            className="text-xs text-slate-700 line-clamp-3 leading-relaxed"
            dangerouslySetInnerHTML={{
              __html:
                String(questionContent || '')
                  .replace(/<[^>]*>/g, ' ')
                  .slice(0, 140) + '...',
            }}
          />
          {questionImageUrl && (
            <div className="pt-1">
              <img
                src={questionImageUrl}
                alt="Preview"
                className="max-h-24 rounded-lg border border-purple-200 object-contain bg-white"
              />
            </div>
          )}
        </div>

        {/* Pilihan Kelas Tujuan */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-700">
              Pilih Kelas Tujuan Kloning:
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setTargets(siblingClasses.length > 0 ? [...siblingClasses] : [...listKelas])
                }
                className="text-[11px] px-2 py-0.5 rounded bg-blue-50 text-blue-600 font-semibold hover:bg-blue-100"
              >
                Pilih Sejenjang
              </button>
              <button
                type="button"
                onClick={() => setTargets([])}
                className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-semibold hover:bg-slate-200"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 max-h-48 overflow-y-auto">
            {listKelas.map((k) => {
              const isCurrent = currentExamClasses.includes(k);
              const isChecked = targets.includes(k);
              return (
                <label
                  key={k}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border-2 transition-all text-xs font-semibold select-none cursor-pointer ${
                    isCurrent
                      ? 'opacity-40 border-slate-200 text-slate-400 cursor-not-allowed'
                      : isChecked
                      ? 'bg-purple-600 border-purple-600 text-white shadow-xs'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-purple-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    disabled={isCurrent}
                    className="sr-only"
                    onChange={() => {
                      if (isCurrent) return;
                      setTargets((prev) =>
                        prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]
                      );
                    }}
                  />
                  {isChecked && <i className="fas fa-check text-[10px]" />}
                  Kelas {k}
                  {isCurrent && <span className="text-[10px] font-normal">(Asal)</span>}
                </label>
              );
            })}
          </div>

          {targets.length > 0 && (
            <p className="text-[11px] text-purple-700 font-medium pt-1">
              <i className="fas fa-info-circle mr-1" />
              Soal ini akan disalin ke ujian kelas: <strong>{targets.join(', ')}</strong>. Jika di kelas tujuan sudah ada soal lama dengan teks yang sama, soal tersebut akan otomatis diperbarui.
            </p>
          )}
        </div>

        {/* Tombol Aksi */}
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onExecute}
            disabled={cloning || targets.length === 0}
            className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {cloning ? (
              <>
                <i className="fas fa-circle-notch fa-spin" />
                <span>Mengkloning...</span>
              </>
            ) : (
              <>
                <i className="fas fa-copy" />
                <span>Kloning ke {targets.length} Kelas</span>
              </>
            )}
          </button>
        </div>
      </div>
    </ModalWrapper>
  );
}
