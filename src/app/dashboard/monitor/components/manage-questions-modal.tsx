'use client';

import type { Question } from '@/types';

interface ManageQuestionsModalProps {
  subject: string;
  kelas: string;
  examQuestions: Question[];
  filteredExamQuestions: Question[];
  loadingQuestions: boolean;
  questionSearch: string;
  setQuestionSearch: (val: string) => void;
  questionTypeFilter: string;
  setQuestionTypeFilter: (val: string) => void;
  selectedQuestionIds: Set<string>;
  isAllQuestionsSelected: boolean;
  deletingBulk: boolean;
  deletingQuestionId: string | null;
  onRefresh: () => void;
  onClose: () => void;
  onToggleSelectAll: () => void;
  onToggleSelectSingle: (questionId: string) => void;
  onDeleteSelected: () => void;
  onDeleteAll: () => void;
  onDeleteSingle: (q: Question, index: number) => void;
  onPreviewImage: (url: string) => void;
}

export default function ManageQuestionsModal({
  subject,
  kelas,
  examQuestions,
  filteredExamQuestions,
  loadingQuestions,
  questionSearch,
  setQuestionSearch,
  questionTypeFilter,
  setQuestionTypeFilter,
  selectedQuestionIds,
  isAllQuestionsSelected,
  deletingBulk,
  deletingQuestionId,
  onRefresh,
  onClose,
  onToggleSelectAll,
  onToggleSelectSingle,
  onDeleteSelected,
  onDeleteAll,
  onDeleteSingle,
  onPreviewImage,
}: ManageQuestionsModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-5xl my-auto max-h-[92vh] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col">
        {/* Header Modal */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50/80">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-slate-800 flex items-center gap-2 font-heading">
              <i className="fas fa-trash-alt text-rose-600" />
              Kelola & Hapus Soal Ujian
            </h3>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              <span className="font-semibold text-slate-700">{subject}</span> • Kelas {kelas} • Total:{' '}
              <span className="font-bold text-indigo-600">{examQuestions.length} Soal</span>
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={onRefresh}
              disabled={loadingQuestions}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 text-slate-700 bg-white hover:bg-slate-100 transition-all disabled:opacity-60 shadow-2xs"
            >
              <i className={`fas fa-sync ${loadingQuestions ? 'fa-spin' : ''} mr-1`} />
              Refresh
            </button>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-all flex items-center justify-center"
            >
              <i className="fas fa-times" />
            </button>
          </div>
        </div>

        {/* Warning Alert Banner */}
        <div className="px-4 sm:px-6 py-2.5 bg-amber-50/90 border-b border-amber-200/70 text-amber-900 text-xs flex items-center gap-2.5">
          <i className="fas fa-exclamation-triangle text-amber-600 text-sm flex-shrink-0" />
          <span>
            <strong>Akses Khusus Superadmin / Admin Ujian:</strong> Menghapus butir soal saat ujian sedang aktif akan menghapus soal tersebut dari daftar pengerjaan siswa. Lakukan dengan hati-hati.
          </span>
        </div>

        {/* Filter & Toolbar Modal */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-100 bg-white flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-1 items-center gap-2 flex-wrap">
            <div className="relative flex-1 min-w-[200px]">
              <input
                type="text"
                value={questionSearch}
                onChange={(e) => setQuestionSearch(e.target.value)}
                placeholder="Cari isi pertanyaan / ID soal..."
                className="h-8.5 w-full text-xs font-medium rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all shadow-2xs"
              />
              <i className="fas fa-search absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
            </div>

            <select
              value={questionTypeFilter}
              onChange={(e) => setQuestionTypeFilter(e.target.value)}
              className="h-8.5 text-xs font-medium rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all shadow-2xs cursor-pointer min-w-[140px]"
            >
              <option value="">Semua Tipe ({examQuestions.length})</option>
              <option value="PG">Pilihan Ganda (PG)</option>
              <option value="PG_KOMPLEKS">PG Kompleks</option>
              <option value="BS">Benar / Salah (BS)</option>
              <option value="JODOH">Menjodohkan</option>
              <option value="Esai">Esai</option>
            </select>
          </div>

          <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
            {filteredExamQuestions.length > 0 && (
              <button
                onClick={onToggleSelectAll}
                className="h-8.5 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs"
              >
                <i className={`far ${isAllQuestionsSelected ? 'fa-check-square text-rose-600' : 'fa-square'}`} />
                <span>{isAllQuestionsSelected ? 'Batal Pilih' : 'Pilih Semua'}</span>
              </button>
            )}

            {selectedQuestionIds.size > 0 && (
              <button
                onClick={onDeleteSelected}
                disabled={deletingBulk}
                className="h-8.5 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
              >
                <i className={`fas ${deletingBulk ? 'fa-circle-notch fa-spin' : 'fa-trash-alt'}`} />
                <span>Hapus Terpilih ({selectedQuestionIds.size})</span>
              </button>
            )}

            {examQuestions.length > 0 && (
              <button
                onClick={onDeleteAll}
                disabled={deletingBulk}
                className="h-8.5 px-3 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs disabled:opacity-50"
                title="Hapus seluruh soal dari ujian ini sekaligus"
              >
                <i className="fas fa-dumpster-fire text-rose-600" />
                <span>Hapus Semua Soal</span>
              </button>
            )}
          </div>
        </div>

        {/* Body List Soal */}
        <div className="p-4 sm:p-6 overflow-y-auto max-h-[64vh] space-y-3.5 bg-slate-50/50">
          {loadingQuestions ? (
            <div className="p-12 text-center text-slate-400">
              <i className="fas fa-circle-notch fa-spin text-3xl text-rose-500 mb-2" />
              <p className="text-xs font-semibold text-slate-500">Memuat daftar butir soal...</p>
            </div>
          ) : filteredExamQuestions.length === 0 ? (
            <div className="p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">
              <i className="fas fa-folder-open text-4xl text-slate-300 mb-2 block" />
              <p className="text-sm font-semibold text-slate-600">
                {examQuestions.length === 0
                  ? 'Belum ada soal pada ujian ini.'
                  : 'Tidak ada soal yang cocok dengan filter / pencarian.'}
              </p>
            </div>
          ) : (
            filteredExamQuestions.map((q, idx) => {
              const isSelected = selectedQuestionIds.has(q.question_id);
              const isDeleting = deletingQuestionId === q.question_id;

              const typeBadgeColor =
                {
                  PG: 'bg-blue-50 text-blue-700 border-blue-200',
                  PG_KOMPLEKS: 'bg-indigo-50 text-indigo-700 border-indigo-200',
                  BS: 'bg-amber-50 text-amber-700 border-amber-200',
                  JODOH: 'bg-purple-50 text-purple-700 border-purple-200',
                  Esai: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                }[q.type] || 'bg-slate-50 text-slate-700 border-slate-200';

              const typeLabel =
                {
                  PG: 'Pilihan Ganda',
                  PG_KOMPLEKS: 'PG Kompleks',
                  BS: 'Benar / Salah',
                  JODOH: 'Menjodohkan',
                  Esai: 'Esai',
                }[q.type] || q.type;

              let parsedOptions: unknown[] = [];
              if (Array.isArray(q.options)) {
                parsedOptions = q.options;
              } else if (typeof q.options === 'string') {
                try {
                  parsedOptions = JSON.parse(q.options);
                } catch {
                  parsedOptions = [];
                }
              }

              return (
                <div
                  key={q.question_id}
                  className={`rounded-xl border transition-all bg-white p-4 space-y-3 ${
                    isSelected
                      ? 'border-rose-300 ring-2 ring-rose-200 bg-rose-50/20'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelectSingle(q.question_id)}
                        className="w-4 h-4 text-rose-600 rounded border-slate-300 focus:ring-rose-500 cursor-pointer"
                      />
                      <span className="font-extrabold text-sm text-slate-800 font-heading">
                        Soal #{idx + 1}
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${typeBadgeColor}`}>
                        {typeLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-semibold">
                        Poin: {q.point || 0}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 hidden sm:inline">
                        {q.question_id}
                      </span>
                    </div>

                    <button
                      onClick={() => onDeleteSingle(q, idx)}
                      disabled={isDeleting || deletingBulk}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 hover:border-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <i className="fas fa-circle-notch fa-spin text-rose-600" />
                      ) : (
                        <i className="fas fa-trash-alt text-rose-600" />
                      )}
                      <span>Hapus Soal</span>
                    </button>
                  </div>

                  <div className="text-xs sm:text-sm text-slate-800 leading-relaxed max-h-40 overflow-y-auto bg-slate-50/70 p-3 rounded-lg border border-slate-100">
                    <div
                      className="prose prose-sm max-w-none break-words"
                      dangerouslySetInnerHTML={{
                        __html: q.content || '<p class="text-slate-400 italic">Tidak ada teks pertanyaan.</p>',
                      }}
                    />
                    {q.image_url && (
                      <div className="mt-2.5">
                        <img
                          src={q.image_url}
                          alt="Gambar Soal"
                          onClick={() => onPreviewImage(q.image_url || '')}
                          className="max-h-32 object-contain rounded-md border border-slate-200 bg-white cursor-pointer hover:opacity-90 transition-opacity"
                          title="Klik untuk memperbesar gambar"
                        />
                      </div>
                    )}
                  </div>

                  {parsedOptions.length > 0 && (
                    <div className="text-xs text-slate-600 bg-white p-2.5 rounded-lg border border-slate-100 space-y-1">
                      <p className="font-semibold text-[11px] text-slate-400 uppercase tracking-wider">
                        Pilihan Jawaban ({parsedOptions.length} opsi):
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto">
                        {parsedOptions.map((opt, optIdx) => {
                          const letter = String.fromCharCode(65 + optIdx);
                          const optText =
                            typeof opt === 'object' && opt !== null ? JSON.stringify(opt) : String(opt);
                          return (
                            <div key={optIdx} className="flex items-start gap-1.5 truncate text-[11px]">
                              <span className="font-bold text-slate-500">{letter}.</span>
                              <span className="truncate text-slate-700">{optText}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Modal */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3 text-xs text-slate-500">
          <span>
            Menampilkan <strong>{filteredExamQuestions.length}</strong> dari{' '}
            <strong>{examQuestions.length}</strong> butir soal.
          </span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold transition-all"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
