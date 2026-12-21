'use client';

import type { Dispatch, SetStateAction } from 'react';
import type { ShuffleConfig } from '@/types';
import ModalWrapper from './modal-wrapper';

export interface ExamFormState {
  subject: string;
  kelasList: string[];
  date: string;
  endDate: string;
  duration: number;
  shuffleConfig: ShuffleConfig;
}

interface ExamFormModalProps {
  isEditing: boolean;
  saving: boolean;
  examModalError: string | null;
  examForm: ExamFormState;
  setExamForm: Dispatch<SetStateAction<ExamFormState>>;
  listMapel: string[];
  listKelas: string[];
  safeDuration: number;
  toggleKelasExam: (k: string) => void;
  onSave: () => void;
  onClose: () => void;
}

export default function ExamFormModal({
  isEditing,
  saving,
  examModalError,
  examForm,
  setExamForm,
  listMapel,
  listKelas,
  safeDuration,
  toggleKelasExam,
  onSave,
  onClose,
}: ExamFormModalProps) {
  return (
    <ModalWrapper onClose={() => !saving && onClose()} maxWidth="860px">
      <div className="flex flex-col max-h-[calc(100vh-48px)]">
        {/* Header Modal dengan Tombol Kembali */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-white flex-shrink-0">
          <div>
            <h3 className="text-lg sm:text-xl font-bold text-slate-800 font-heading">
              {isEditing ? 'Edit Jadwal Ujian' : 'Buat Jadwal Ujian Baru'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Atur mata pelajaran, alokasi kelas peserta, rentang jadwal, durasi, dan pengacakan soal.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold transition-colors flex-shrink-0 disabled:opacity-50"
          >
            <i className="fas fa-arrow-left" />
            <span>Kembali</span>
          </button>
        </div>

        {/* Body Form (Scrollable) */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {examModalError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 flex items-start gap-2.5">
              <i className="fas fa-exclamation-circle mt-0.5 flex-shrink-0" />
              <span className="whitespace-pre-line">{examModalError}</span>
            </div>
          )}

          <div className="bg-slate-50/50 rounded-2xl p-5 sm:p-6 border border-slate-200 space-y-5">
            {/* Mata Pelajaran */}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                Mata Pelajaran <span className="text-red-500">*</span>
              </label>
              <select
                value={examForm.subject}
                onChange={(e) => setExamForm((f) => ({ ...f, subject: e.target.value }))}
                className="input-modern bg-white text-sm"
              >
                <option value="">-- Pilih Mata Pelajaran --</option>
                {isEditing && examForm.subject && !listMapel.includes(examForm.subject) && (
                  <option value={examForm.subject}>{examForm.subject} (Mapel Lama)</option>
                )}
                {listMapel.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {/* Pilih Kelas multi-checkbox */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-sm font-semibold text-slate-700">
                  Kelas Peserta <span className="text-red-500">*</span>{' '}
                  <span className="text-blue-500 font-normal text-xs">(bisa pilih lebih dari satu)</span>
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setExamForm((f) => ({ ...f, kelasList: [...listKelas] }))}
                    className="text-xs px-2.5 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 font-semibold transition-colors"
                  >
                    Pilih Semua
                  </button>
                  <button
                    type="button"
                    onClick={() => setExamForm((f) => ({ ...f, kelasList: [] }))}
                    className="text-xs px-2.5 py-1 rounded-lg bg-slate-200/70 text-slate-600 hover:bg-slate-300 font-semibold transition-colors"
                  >
                    Reset
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 p-3.5 bg-white rounded-xl border border-slate-200">
                {listKelas.map((k) => {
                  const checked = examForm.kelasList.includes(k);
                  return (
                    <label
                      key={k}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer border-2 transition-all text-xs font-semibold select-none ${
                        checked
                          ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-blue-300 hover:bg-blue-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        className="sr-only"
                        onChange={() => toggleKelasExam(k)}
                      />
                      {checked && <i className="fas fa-check text-[10px]" />}
                      <span>{k}</span>
                    </label>
                  );
                })}
              </div>
              {examForm.kelasList.length > 0 && (
                <p className="text-xs text-blue-600 mt-2 font-medium flex items-center gap-1">
                  <i className="fas fa-users" />
                  <span>
                    Peserta Ujian: <strong>{examForm.kelasList.join(', ')}</strong> (
                    {examForm.kelasList.length} Kelas)
                  </span>
                </p>
              )}
            </div>

            {/* Waktu Mulai & Selesai */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Waktu Mulai <span className="text-red-500">*</span>
                </label>
                <input
                  type="datetime-local"
                  value={examForm.date}
                  onChange={(e) => setExamForm((f) => ({ ...f, date: e.target.value }))}
                  className="input-modern bg-white text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Waktu Selesai <span className="text-red-500">*</span>
                </label>
                <input
                  type="datetime-local"
                  value={examForm.endDate}
                  onChange={(e) => setExamForm((f) => ({ ...f, endDate: e.target.value }))}
                  className="input-modern bg-white text-sm"
                />
              </div>
            </div>

            {/* Durasi */}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                Durasi Pengerjaan (Menit) <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                value={safeDuration}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10);
                  setExamForm((f) => ({
                    ...f,
                    duration: Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
                  }));
                }}
                className="input-modern bg-white text-sm"
                min={1}
              />
              <p className="text-xs text-slate-500 mt-1">
                PIN ujian dinamis akan otomatis di-generate dan diamankan oleh sistem.
              </p>
            </div>

            {/* Acak Soal */}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                Pengacakan Butir Soal (Shuffle Config)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {(['PG', 'PG_KOMPLEKS', 'BS', 'JODOH', 'Esai'] as const).map((t) => (
                  <label
                    key={t}
                    className="flex items-center gap-2 cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50/50 transition-all"
                  >
                    <input
                      type="checkbox"
                      checked={examForm.shuffleConfig?.[t] || false}
                      onChange={(e) =>
                        setExamForm((f) => ({
                          ...f,
                          shuffleConfig: {
                            ...f.shuffleConfig,
                            [t]: e.target.checked,
                          },
                        }))
                      }
                      className="rounded text-blue-600 focus:ring-blue-500"
                    />
                    <span>{t}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Sticky: Batal & Simpan */}
        <div className="flex flex-col-reverse sm:flex-row gap-3 px-5 py-4 border-t border-slate-200 bg-white flex-shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="w-full sm:flex-1 py-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 transition-colors text-sm disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="w-full sm:flex-1 btn-primary py-2.5 rounded-xl disabled:opacity-50 flex items-center justify-center gap-2 text-sm font-bold shadow-md shadow-blue-600/30"
          >
            {saving ? (
              <>
                <i className="fas fa-circle-notch fa-spin" />
                <span>Menyimpan...</span>
              </>
            ) : (
              <>
                <i className="fas fa-save" />
                <span>Simpan Jadwal Ujian</span>
              </>
            )}
          </button>
        </div>
      </div>
    </ModalWrapper>
  );
}
