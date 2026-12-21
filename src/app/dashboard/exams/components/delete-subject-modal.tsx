'use client';

import ModalWrapper from './modal-wrapper';

export interface SubjectDeleteSummary {
  subject: string;
  count: number;
  classes: Set<string>;
}

interface DeleteSubjectModalProps {
  uniqueExamSubjects: SubjectDeleteSummary[];
  selectedSubjectToDelete: string;
  setSelectedSubjectToDelete: (subject: string) => void;
  deletingExamsBulk: boolean;
  onClose: () => void;
  onDelete: () => void;
}

export default function DeleteSubjectModal({
  uniqueExamSubjects,
  selectedSubjectToDelete,
  setSelectedSubjectToDelete,
  deletingExamsBulk,
  onClose,
  onDelete,
}: DeleteSubjectModalProps) {
  const subInfo = uniqueExamSubjects.find((s) => s.subject === selectedSubjectToDelete);
  const classesArr = subInfo ? Array.from(subInfo.classes) : [];

  return (
    <ModalWrapper onClose={() => !deletingExamsBulk && onClose()}>
      <div className="p-5 sm:p-6 space-y-4 max-w-lg w-full">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-red-100 text-red-600 flex items-center justify-center text-sm font-bold flex-shrink-0">
              <i className="fas fa-trash-alt" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 font-heading text-base">
                Hapus Seluruh Jadwal Mapel
              </h3>
              <p className="text-xs text-slate-500">
                Hapus seluruh jadwal kelas, butir soal, dan respons untuk mapel terpilih
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={deletingExamsBulk}
            className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition-all cursor-pointer"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Pilih Mata Pelajaran:
            </label>
            <select
              value={selectedSubjectToDelete}
              onChange={(e) => setSelectedSubjectToDelete(e.target.value)}
              disabled={deletingExamsBulk}
              className="w-full text-sm py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none focus:border-red-500 focus:bg-white text-slate-800 transition-all"
            >
              <option value="">-- Pilih Mata Pelajaran --</option>
              {uniqueExamSubjects.map((sub) => (
                <option key={sub.subject} value={sub.subject}>
                  {sub.subject} ({sub.count} jadwal kelas)
                </option>
              ))}
            </select>
          </div>

          {subInfo && (
            <div className="bg-red-50/70 border border-red-200 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="font-bold text-red-800 flex items-center gap-1.5">
                <i className="fas fa-info-circle text-red-600" />
                Ringkasan Data yang Akan Dihapus:
              </div>
              <ul className="list-disc list-inside space-y-1 text-slate-700 pl-1">
                <li>
                  <strong>Mata Pelajaran:</strong> {subInfo.subject}
                </li>
                <li>
                  <strong>Total Jadwal:</strong> {subInfo.count} jadwal ujian
                </li>
                <li>
                  <strong>Kelas Terkait:</strong>{' '}
                  <span className="font-semibold text-slate-800">
                    {classesArr.length > 0 ? classesArr.join(', ') : '-'}
                  </span>
                </li>
                <li>
                  <strong>Butir Soal & Jawaban:</strong> Semua butir soal, pilihan jawaban, log, dan lembar jawaban siswa pada mapel ini akan ikut terhapus permanen.
                </li>
              </ul>
            </div>
          )}

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-800 flex items-start gap-2">
            <i className="fas fa-exclamation-triangle text-amber-600 flex-shrink-0 mt-0.5" />
            <span>
              Perhatian: Tindakan ini <strong>tidak dapat dibatalkan</strong>. Sistem akan meminta konfirmasi pengetikan nama mapel untuk mencegah ketidaksengajaan.
            </span>
          </div>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={deletingExamsBulk}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-all cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onDelete}
            disabled={deletingExamsBulk || !selectedSubjectToDelete}
            className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-md shadow-red-600/30 transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {deletingExamsBulk ? (
              <>
                <i className="fas fa-circle-notch fa-spin" />
                <span>Menghapus...</span>
              </>
            ) : (
              <>
                <i className="fas fa-trash-alt" />
                <span>Hapus Semua Jadwal Mapel</span>
              </>
            )}
          </button>
        </div>
      </div>
    </ModalWrapper>
  );
}
