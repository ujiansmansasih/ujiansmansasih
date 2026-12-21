'use client';

import type { DuplicateCheckMode } from '@/lib/question-duplicates';
import ModalBox from './modal-box';

export interface DuplicateQuestionItem {
  bank_id: string;
  subject: string;
  kelas: string;
  type: string;
  content: string;
  image_url: string;
  point: number;
  correct_answer: string;
  jenis_ujian?: string;
  created_at: string;
}

export interface DuplicateGroupView<T extends DuplicateQuestionItem = DuplicateQuestionItem> {
  key: string;
  subject: string;
  kelas: string;
  type: string;
  jenisUjian?: string;
  hasImage: boolean;
  items: T[];
}

interface DuplicateCheckerModalProps {
  bankTab: 'ACTIVE' | 'ARCHIVE';
  activeJenisUjian: string;
  visibleCount: number;
  deletingDuplicates: boolean;
  duplicateCheckMode: DuplicateCheckMode;
  duplicateIgnorePeriod: boolean;
  duplicateAnalysis: {
    totalGroups: number;
    totalExtraCount: number;
    groups: DuplicateGroupView[];
  };
  duplicateSelectedIds: Set<string>;
  duplicateDeleteProgress: string;
  typeColors: Record<string, string>;
  typeLabels: Record<string, string>;
  stripHtml: (html: string) => string;
  onModeChange: (mode: DuplicateCheckMode) => void;
  onIgnorePeriodChange: (ignore: boolean) => void;
  onApplyPreset: (strategy: 'keep-oldest' | 'keep-newest' | 'clear') => void;
  onToggleItem: (bankId: string) => void;
  onPreviewItem: (bankId: string) => void;
  onDeleteSelected: () => void;
  onClose: () => void;
}

export default function DuplicateCheckerModal({
  bankTab,
  activeJenisUjian,
  visibleCount,
  deletingDuplicates,
  duplicateCheckMode,
  duplicateIgnorePeriod,
  duplicateAnalysis,
  duplicateSelectedIds,
  duplicateDeleteProgress,
  typeColors,
  typeLabels,
  stripHtml,
  onModeChange,
  onIgnorePeriodChange,
  onApplyPreset,
  onToggleItem,
  onPreviewItem,
  onDeleteSelected,
  onClose,
}: DuplicateCheckerModalProps) {
  return (
    <ModalBox
      onClose={() => {
        if (!deletingDuplicates) onClose();
      }}
      maxWidth="max-w-5xl"
    >
      {/* Header */}
      <div className="flex-shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
        <div>
          <h3 className="font-bold text-slate-800 font-heading flex items-center gap-2 text-base">
            <i className="fas fa-clone text-rose-500" />
            <span>Cek Soal Ganda</span>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
              {bankTab === 'ARCHIVE'
                ? 'Mode Arsip'
                : activeJenisUjian
                ? `Aktif (${activeJenisUjian})`
                : 'Mode Aktif'}
            </span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Deteksi soal ganda pada {visibleCount} soal yang tampil saat ini. Centang soal yang ingin dihapus, sisakan yang ingin dipertahankan.
          </p>
        </div>
        <button
          onClick={() => {
            if (!deletingDuplicates) onClose();
          }}
          disabled={deletingDuplicates}
          className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center transition-all cursor-pointer disabled:opacity-50"
          title="Tutup (Esc)"
        >
          <i className="fas fa-times text-base" />
        </button>
      </div>

      {/* Controls & Summary Bar */}
      <div className="flex-shrink-0 px-5 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => onModeChange('exact')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                  duplicateCheckMode === 'exact'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Isi soal, gambar, tipe, dan opsi jawaban harus sama persis"
              >
                Sama Persis
              </button>
              <button
                type="button"
                onClick={() => onModeChange('content')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all cursor-pointer ${
                  duplicateCheckMode === 'content'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Isi soal, gambar, dan tipe sama (abaikan perbedaan opsi/kunci)"
              >
                Isi & Gambar Sama
              </button>
            </div>

            {bankTab === 'ARCHIVE' && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={duplicateIgnorePeriod}
                  onChange={(e) => onIgnorePeriodChange(e.target.checked)}
                  className="rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                />
                <span>Cek Lintas Periode Arsip</span>
              </label>
            )}
          </div>

          {duplicateAnalysis.totalGroups > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onApplyPreset('keep-oldest')}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all cursor-pointer"
                title="Centang semua duplikat kecuali soal yang pertama kali dibuat"
              >
                Sisakan Terlama
              </button>
              <button
                type="button"
                onClick={() => onApplyPreset('keep-newest')}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all cursor-pointer"
                title="Centang semua duplikat kecuali soal yang paling baru dibuat"
              >
                Sisakan Terbaru
              </button>
              <button
                type="button"
                onClick={() => onApplyPreset('clear')}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-xs font-medium transition-all cursor-pointer"
              >
                Batal Pilih
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
            <i className="fas fa-layer-group text-indigo-500" />
            <strong>{duplicateAnalysis.totalGroups}</strong> grup soal ganda
          </span>
          <span className="text-slate-300">•</span>
          <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
            <i className="fas fa-copy text-amber-500" />
            <strong>{duplicateAnalysis.totalExtraCount}</strong> salinan berlebih
          </span>
          <span className="text-slate-300">•</span>
          <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
            <i className="fas fa-trash-alt text-rose-500" />
            <strong>{duplicateSelectedIds.size}</strong> dipilih untuk dihapus
          </span>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 bg-white">
        {duplicateAnalysis.totalGroups === 0 ? (
          <div className="py-12 text-center space-y-2">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto text-xl">
              <i className="fas fa-check-circle" />
            </div>
            <h4 className="font-bold text-slate-800 text-sm">Tidak Ada Soal Ganda Ditemukan</h4>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Semua butir soal pada tampilan {bankTab === 'ARCHIVE' ? 'Arsip' : 'Aktif'} saat ini sudah unik berdasarkan kriteria{' '}
              <strong>{duplicateCheckMode === 'exact' ? 'Sama Persis' : 'Isi & Gambar Sama'}</strong>.
            </p>
          </div>
        ) : (
          duplicateAnalysis.groups.map((group, groupIdx) => (
            <div key={group.key} className="rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-bold text-slate-700">#{groupIdx + 1}</span>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-700 font-semibold">
                    {group.subject || '-'}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700 font-semibold">
                    Kelas {group.kelas || '-'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md font-semibold ${
                      typeColors[group.type] || 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {typeLabels[group.type] || group.type}
                  </span>
                  {group.jenisUjian && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 font-semibold">
                      {group.jenisUjian}
                    </span>
                  )}
                  {group.hasImage && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-700 font-medium">
                      <i className="fas fa-image mr-1" />
                      Bergambar
                    </span>
                  )}
                </div>
                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[11px] font-bold">
                  {group.items.length} soal sama
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {group.items.map((item, itemIdx) => {
                  const isChecked = duplicateSelectedIds.has(item.bank_id);
                  const createdText = item.created_at
                    ? new Date(item.created_at).toLocaleString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '-';
                  const cleanPreview = stripHtml(String(item.content || '')).trim();
                  return (
                    <div
                      key={item.bank_id}
                      onClick={() => onToggleItem(item.bank_id)}
                      className={`p-3 flex items-start gap-3 transition-colors cursor-pointer ${
                        isChecked ? 'bg-rose-50/70 hover:bg-rose-50' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => onToggleItem(item.bank_id)}
                        onClick={(e) => e.stopPropagation()}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                        aria-label={`Pilih soal ${item.bank_id} untuk dihapus`}
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {isChecked ? (
                            <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                              Akan Dihapus
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold">
                              Dipertahankan
                            </span>
                          )}
                          {itemIdx === 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                              Terlama
                            </span>
                          )}
                          {itemIdx === group.items.length - 1 && group.items.length > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                              Terbaru
                            </span>
                          )}
                          <span className="font-mono text-slate-500">{item.bank_id}</span>
                          <span className="text-slate-300">•</span>
                          <span className="text-slate-500">
                            <i className="far fa-clock mr-1" />
                            {createdText}
                          </span>
                          {item.jenis_ujian && bankTab === 'ARCHIVE' && duplicateIgnorePeriod && (
                            <>
                              <span className="text-slate-300">•</span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                                {item.jenis_ujian}
                              </span>
                            </>
                          )}
                          <span className="text-slate-300">•</span>
                          <span className="text-slate-600 font-medium">{item.point ?? 0} poin</span>
                          {item.correct_answer && (
                            <>
                              <span className="text-slate-300">•</span>
                              <span className="text-slate-600">
                                Kunci: <strong>{String(item.correct_answer).slice(0, 30)}</strong>
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-slate-700 line-clamp-2 break-words">
                          {cleanPreview || (item.image_url ? '[Soal berbasis gambar]' : '[Soal tanpa teks]')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPreviewItem(item.bank_id);
                        }}
                        className="flex-shrink-0 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        title="Lihat detail soal"
                      >
                        <i className="fas fa-eye text-[10px]" />
                        <span className="hidden sm:inline">Preview</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer */}
      <div className="flex-shrink-0 px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-500">
          {duplicateDeleteProgress ||
            'Pastikan minimal 1 soal per grup tetap tidak dicentang jika masih ingin menyimpannya.'}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={deletingDuplicates}
            className="px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={onDeleteSelected}
            disabled={duplicateSelectedIds.size === 0 || deletingDuplicates}
            className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs"
          >
            <i className={`fas ${deletingDuplicates ? 'fa-spinner fa-spin' : 'fa-trash-alt'}`} />
            <span>
              {deletingDuplicates
                ? duplicateDeleteProgress || 'Menghapus...'
                : `Hapus ${duplicateSelectedIds.size} Soal Terpilih`}
            </span>
          </button>
        </div>
      </div>
    </ModalBox>
  );
}
