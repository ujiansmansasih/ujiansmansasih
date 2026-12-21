'use client';

import type { Dispatch, SetStateAction } from 'react';
import ModalWrapper from './modal-wrapper';

interface BankQuestionOption {
  id?: string | number;
  bank_id?: string;
  kelas: string;
  type: string;
  content: string;
  point?: number;
}

interface SiblingExamItem {
  exam_id: string;
  kelas: string;
}

interface ImportBankModalProps {
  activeSubject: string;
  loadingBank: boolean;
  bankQuestions: BankQuestionOption[];
  filteredBankQuestions: BankQuestionOption[];
  selectedBankIds: string[];
  setSelectedBankIds: Dispatch<SetStateAction<string[]>>;
  bankClassFilter: string;
  setBankClassFilter: (val: string) => void;
  availableBankClasses: Array<{ kelas: string; count: number }>;
  bankTypeFilter: string;
  setBankTypeFilter: (val: string) => void;
  siblingExams: SiblingExamItem[];
  importTargetExamIds: string[];
  setImportTargetExamIds: Dispatch<SetStateAction<string[]>>;
  importMode: 'replace' | 'append';
  setImportMode: (mode: 'replace' | 'append') => void;
  importingBank: boolean;
  toggleSelectAllBank: () => void;
  toggleSelectBankId: (id: string) => void;
  onExecute: () => void;
  onClose: () => void;
}

export default function ImportBankModal({
  activeSubject,
  loadingBank,
  bankQuestions,
  filteredBankQuestions,
  selectedBankIds,
  setSelectedBankIds,
  bankClassFilter,
  setBankClassFilter,
  availableBankClasses,
  bankTypeFilter,
  setBankTypeFilter,
  siblingExams,
  importTargetExamIds,
  setImportTargetExamIds,
  importMode,
  setImportMode,
  importingBank,
  toggleSelectAllBank,
  toggleSelectBankId,
  onExecute,
  onClose,
}: ImportBankModalProps) {
  return (
    <ModalWrapper onClose={onClose} maxWidth="780px">
      <div className="p-5 sm:p-6 space-y-4 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 flex-shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center text-lg">
              <i className="fas fa-file-import" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800 font-heading">
                Tarik Soal dari Bank Soal
              </h3>
              <p className="text-xs text-slate-500">
                Mata Pelajaran: <b className="text-slate-700">{activeSubject}</b>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 w-8 h-8 rounded-lg flex items-center justify-center"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        {/* Filter Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-50 p-2.5 rounded-xl border border-slate-200 flex-shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleSelectAllBank}
              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors shadow-2xs cursor-pointer"
            >
              {selectedBankIds.length >= filteredBankQuestions.length && filteredBankQuestions.length > 0
                ? 'Batal Pilih Semua'
                : `Pilih Semua (${filteredBankQuestions.length})`}
            </button>
            <span className="text-xs text-slate-500 font-medium">
              Terpilih: <b className="text-purple-700">{selectedBankIds.length}</b> dari{' '}
              {filteredBankQuestions.length} butir
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-semibold">
              <span>Sumber:</span>
              <select
                value={bankClassFilter}
                onChange={(e) => {
                  const newClass = e.target.value;
                  setBankClassFilter(newClass);
                  const matched =
                    newClass === 'ALL'
                      ? bankQuestions
                      : bankQuestions.filter((q) => q.kelas === newClass);
                  setSelectedBankIds(matched.map((q) => String(q.bank_id || q.id)));
                }}
                className="text-xs py-1 px-2 bg-white border border-slate-200 rounded-lg outline-none font-bold text-blue-700 cursor-pointer shadow-2xs"
              >
                <option value="ALL">Semua Kelas ({bankQuestions.length} soal)</option>
                {availableBankClasses.map((c) => (
                  <option key={c.kelas} value={c.kelas}>
                    Kelas {c.kelas} ({c.count} butir)
                  </option>
                ))}
              </select>
            </div>

            <select
              value={bankTypeFilter}
              onChange={(e) => setBankTypeFilter(e.target.value)}
              className="text-xs py-1 px-2.5 bg-white border border-slate-200 rounded-lg outline-none font-medium text-slate-700 cursor-pointer shadow-2xs"
            >
              <option value="ALL">Semua Tipe</option>
              <option value="PG">Pilihan Ganda</option>
              <option value="PG_KOMPLEKS">PG Kompleks</option>
              <option value="BS">Benar/Salah</option>
              <option value="JODOH">Menjodohkan</option>
              <option value="Esai">Esai</option>
            </select>
          </div>
        </div>

        {/* Daftar Soal */}
        <div className="flex-1 overflow-y-auto min-h-[200px] max-h-[320px] border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
          {loadingBank ? (
            <div className="p-10 text-center text-slate-400 space-y-2">
              <i className="fas fa-circle-notch fa-spin text-2xl text-purple-600" />
              <p className="text-xs">Memuat data bank soal...</p>
            </div>
          ) : filteredBankQuestions.length === 0 ? (
            <div className="p-10 text-center text-slate-400 space-y-2">
              <i className="fas fa-folder-open text-3xl text-slate-300 block mb-1" />
              <p className="text-xs font-semibold text-slate-600">
                Tidak ada butir soal di Bank Soal untuk mapel &quot;{activeSubject}&quot;
                {bankClassFilter !== 'ALL' && ` pada Kelas ${bankClassFilter}`}
              </p>
              <p className="text-[11px] text-slate-400">
                Silakan ubah filter Sumber Kelas di atas atau input soal di menu Bank Soal.
              </p>
            </div>
          ) : (
            filteredBankQuestions.map((bq, idx) => {
              const itemKey = String(bq.bank_id || bq.id);
              const isChecked = selectedBankIds.includes(itemKey);
              return (
                <label
                  key={itemKey}
                  className={`p-3 flex items-start gap-3 cursor-pointer transition-colors ${
                    isChecked ? 'bg-purple-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleSelectBankId(itemKey)}
                    className="mt-0.5 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-bold text-slate-400 font-mono">#{idx + 1}</span>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200">
                        {bq.type}
                      </span>
                      {bq.kelas && (
                        <span className="text-[10px] font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded">
                          Kelas {bq.kelas}
                        </span>
                      )}
                      {bq.type === 'Esai' ? (
                        <span className="text-[11px] text-slate-400 font-semibold bg-slate-100 px-1.5 py-0.5 rounded">
                          Manual
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-600 font-semibold">
                          {bq.point || 1} Poin
                        </span>
                      )}
                    </div>
                    <p
                      className="text-xs text-slate-700 line-clamp-2 leading-relaxed"
                      dangerouslySetInnerHTML={{
                        __html:
                          String(bq.content || '')
                            .replace(/<[^>]*>/g, ' ')
                            .slice(0, 120) + '...',
                      }}
                    />
                  </div>
                </label>
              );
            })
          )}
        </div>

        {/* Distribusi Sekaligus ke Ujian Kelas Lain */}
        {siblingExams.length > 0 && (
          <div className="bg-gradient-to-r from-purple-50 to-indigo-50 border border-purple-200/80 rounded-xl p-3 space-y-2 flex-shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                <i className="fas fa-layer-group text-purple-600" />
                Terapkan paket soal ini ke jadwal ujian kelas lain ({activeSubject}):
              </span>
              <button
                type="button"
                onClick={() => {
                  if (importTargetExamIds.length === siblingExams.length) {
                    setImportTargetExamIds([]);
                  } else {
                    setImportTargetExamIds(siblingExams.map((e) => e.exam_id));
                  }
                }}
                className="text-[11px] font-bold text-purple-700 hover:text-purple-900 bg-white px-2.5 py-0.5 rounded-lg border border-purple-200 shadow-2xs cursor-pointer self-start sm:self-auto transition-colors"
              >
                {importTargetExamIds.length === siblingExams.length
                  ? 'Batalkan Pilihan'
                  : `Pilih Semua (${siblingExams.length} Kelas Lain)`}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-0.5">
              {siblingExams.map((se) => {
                const isChecked = importTargetExamIds.includes(se.exam_id);
                return (
                  <label
                    key={se.exam_id}
                    className={`flex items-center gap-2 p-1.5 rounded-lg border text-xs cursor-pointer transition-all ${
                      isChecked
                        ? 'bg-purple-600 text-white border-purple-600 font-bold shadow-2xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-purple-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {
                        setImportTargetExamIds((prev) =>
                          prev.includes(se.exam_id)
                            ? prev.filter((id) => id !== se.exam_id)
                            : [...prev, se.exam_id]
                        );
                      }}
                      className="sr-only"
                    />
                    <i className={`fas ${isChecked ? 'fa-check-square' : 'fa-square'} text-xs`} />
                    <span className="truncate">Kelas {se.kelas}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Mode Import & Tombol Eksekusi */}
        <div className="border-t border-slate-100 pt-3 space-y-3 flex-shrink-0">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Metode Penambahan:</span>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-1.5 cursor-pointer text-emerald-700 font-semibold">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'replace'}
                  onChange={() => setImportMode('replace')}
                  className="text-emerald-600"
                />
                <span>Ganti Semua (Timpa Bersih - Direkomendasikan)</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-slate-600">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'append'}
                  onChange={() => setImportMode('append')}
                  className="text-purple-600"
                />
                <span>Tambahkan ke Soal yang Ada</span>
              </label>
            </div>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={onExecute}
              disabled={importingBank || selectedBankIds.length === 0}
              className="flex-2 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {importingBank ? (
                <>
                  <i className="fas fa-circle-notch fa-spin" />
                  <span>Mengimpor Soal ke Ujian...</span>
                </>
              ) : (
                <>
                  <i className="fas fa-file-import" />
                  <span>
                    Impor {selectedBankIds.length} Soal
                    {importTargetExamIds.length > 0
                      ? ` ke ${1 + importTargetExamIds.length} Jadwal Ujian Sekaligus`
                      : ' ke Ujian Ini'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </ModalWrapper>
  );
}
