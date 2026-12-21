'use client';

import type { Dispatch, SetStateAction } from 'react';
import ModalWrapper from './modal-wrapper';

interface CloneFormState {
  subject: string;
  kelasList: string[];
  date: string;
  endDate: string;
}

interface CloneExamModalProps {
  subjectName: string;
  cloneForm: CloneFormState;
  setCloneForm: Dispatch<SetStateAction<CloneFormState>>;
  listKelas: string[];
  toggleKelasClone: (kelas: string) => void;
  cloning: boolean;
  onClose: () => void;
  onExecute: () => void;
}

export default function CloneExamModal({
  subjectName,
  cloneForm,
  setCloneForm,
  listKelas,
  toggleKelasClone,
  cloning,
  onClose,
  onExecute,
}: CloneExamModalProps) {
  return (
    <ModalWrapper onClose={onClose} maxWidth="640px">
      <div className="p-6 space-y-5">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
          <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-600 flex items-center justify-center text-lg">
            <i className="fas fa-copy" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-800 font-heading">
              Duplikasi / Kloning Ujian
            </h3>
            <p className="text-xs text-slate-500">
              Salin ujian <b>&quot;{subjectName}&quot;</b> beserta seluruh butir soalnya
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Mata Pelajaran</label>
            <input
              type="text"
              value={cloneForm.subject}
              onChange={(e) => setCloneForm((f) => ({ ...f, subject: e.target.value }))}
              className="input-modern text-xs"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                Target Kelas Baru <span className="text-red-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => setCloneForm((f) => ({ ...f, kelasList: [...listKelas] }))}
                className="text-[11px] text-blue-600 hover:underline font-semibold"
              >
                Pilih Semua Kelas
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 p-3 bg-slate-50 rounded-xl border border-slate-200 max-h-36 overflow-y-auto">
              {listKelas.map((k) => {
                const checked = cloneForm.kelasList.includes(k);
                return (
                  <label
                    key={k}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer border text-xs font-semibold transition-all select-none ${
                      checked
                        ? 'bg-purple-600 border-purple-600 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-purple-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      className="sr-only"
                      onChange={() => toggleKelasClone(k)}
                    />
                    {checked && <i className="fas fa-check text-[9px]" />}
                    <span>{k}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Waktu Mulai Baru</label>
              <input
                type="datetime-local"
                value={cloneForm.date}
                onChange={(e) => setCloneForm((f) => ({ ...f, date: e.target.value }))}
                className="input-modern text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Waktu Selesai Baru</label>
              <input
                type="datetime-local"
                value={cloneForm.endDate}
                onChange={(e) => setCloneForm((f) => ({ ...f, endDate: e.target.value }))}
                className="input-modern text-xs"
              />
            </div>
          </div>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onExecute}
            disabled={cloning}
            className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-md shadow-purple-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            {cloning ? (
              <>
                <i className="fas fa-circle-notch fa-spin" />
                <span>Menduplikasi...</span>
              </>
            ) : (
              <>
                <i className="fas fa-copy" />
                <span>Duplikasi Sekarang</span>
              </>
            )}
          </button>
        </div>
      </div>
    </ModalWrapper>
  );
}
