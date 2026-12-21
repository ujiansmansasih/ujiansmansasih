'use client';

import { formatClassTokenDisplay } from '@/lib/class-utils';
import {
  clampScore,
  formatScore,
  KKM_THRESHOLD,
  type SubjectScoreStat,
} from '../dashboard-utils';

interface SubjectInsightModalProps {
  selectedMapelGraph: SubjectScoreStat;
  selectedMapelIndex: number;
  totalStatsCount: number;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

export default function SubjectInsightModal({
  selectedMapelGraph,
  selectedMapelIndex,
  totalStatsCount,
  onPrev,
  onNext,
  onClose,
}: SubjectInsightModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-score-title"
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-brand text-white flex items-center justify-center shadow-sm flex-shrink-0">
              <i className="fas fa-chart-column text-sm" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  id="modal-score-title"
                  className="text-sm sm:text-base font-bold text-slate-900 font-heading truncate"
                >
                  {selectedMapelGraph.rawSubject || selectedMapelGraph.subject}
                </h3>
                {selectedMapelGraph.kelas && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-brand border border-blue-200">
                    Kelas {formatClassTokenDisplay(selectedMapelGraph.kelas)}
                  </span>
                )}
                {Boolean(selectedMapelGraph.count) && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums">
                    {selectedMapelGraph.count} Peserta Selesai
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Rincian capaian statistik nilai peserta didik (Skala 0–100)
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup rincian statistik"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer flex-shrink-0"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 space-y-4 overflow-y-auto max-h-[78vh]">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-rose-200/80 bg-rose-50/60 p-3 text-center">
              <div className="text-[11px] font-semibold text-rose-700">Nilai Terendah</div>
              <div className="text-2xl font-bold text-rose-800 font-heading mt-1 tabular-nums">
                {formatScore(selectedMapelGraph.lowest)}
              </div>
            </div>
            <div className="rounded-xl border border-blue-200/80 bg-blue-50/60 p-3 text-center">
              <div className="text-[11px] font-semibold text-brand">Nilai Rata-rata</div>
              <div className="text-2xl font-bold text-brand-dark font-heading mt-1 tabular-nums">
                {formatScore(selectedMapelGraph.average)}
              </div>
            </div>
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 text-center">
              <div className="text-[11px] font-semibold text-emerald-700">Nilai Tertinggi</div>
              <div className="text-2xl font-bold text-emerald-800 font-heading mt-1 tabular-nums">
                {formatScore(selectedMapelGraph.highest)}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-3">
              <span>Perbandingan Distribusi Nilai</span>
              <span className="text-slate-500 font-normal tabular-nums">
                Rentang:{' '}
                <strong className="text-slate-800">
                  {Math.max(0, selectedMapelGraph.highest - selectedMapelGraph.lowest).toFixed(1)} poin
                </strong>
              </span>
            </div>
            <div className="space-y-3">
              {[
                {
                  label: 'Nilai Terendah',
                  value: selectedMapelGraph.lowest,
                  dotClass: 'bg-rose-500',
                  barClass: 'bg-rose-500',
                  textClass: 'text-rose-700',
                },
                {
                  label: 'Nilai Rata-rata',
                  value: selectedMapelGraph.average,
                  dotClass: 'bg-brand',
                  barClass: 'bg-brand',
                  textClass: 'text-brand-dark',
                },
                {
                  label: 'Nilai Tertinggi',
                  value: selectedMapelGraph.highest,
                  dotClass: 'bg-emerald-600',
                  barClass: 'bg-emerald-600',
                  textClass: 'text-emerald-800',
                },
              ].map((metric) => {
                const clamped = clampScore(metric.value);
                const widthPct = clamped === 0 ? 0 : Math.max(2, clamped);
                return (
                  <div key={metric.label} className="space-y-1">
                    <div className="flex justify-between text-xs font-semibold">
                      <span className={`${metric.textClass} flex items-center gap-1.5`}>
                        <span className={`w-2.5 h-2.5 rounded-sm ${metric.dotClass} inline-block`} />
                        {metric.label}
                      </span>
                      <span className={`${metric.textClass} font-bold tabular-nums`}>
                        {formatScore(metric.value)} / 100
                      </span>
                    </div>
                    <div className="relative h-3.5 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${metric.barClass} transition-all duration-300`}
                        style={{ width: `${widthPct}%` }}
                      />
                      <div
                        className="absolute top-0 bottom-0 w-px bg-amber-600/70"
                        style={{ left: `${KKM_THRESHOLD}%` }}
                        title={`Acuan KKM ${KKM_THRESHOLD}`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2.5 text-[11px] text-slate-400">
              Garis vertikal kuning menunjukkan acuan nilai {KKM_THRESHOLD}.
            </p>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 text-xs flex-shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onPrev}
              disabled={selectedMapelIndex <= 0}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <i className="fas fa-chevron-left mr-1" /> Sebelumnya
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={selectedMapelIndex < 0 || selectedMapelIndex >= totalStatsCount - 1}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              Berikutnya <i className="fas fa-chevron-right ml-1" />
            </button>
            {selectedMapelIndex >= 0 && (
              <span className="hidden sm:inline text-[11px] text-slate-500 ml-1 tabular-nums">
                {selectedMapelIndex + 1} / {totalStatsCount}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-900 transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
