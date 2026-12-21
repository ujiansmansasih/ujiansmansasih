'use client';

export interface AuditDistributionModalItem {
  user_id: string;
  nama: string;
  kelas: string;
  status: 'In Progress' | 'Completed' | 'Curang' | 'Belum Mulai';
  start_time: string;
  has_audit: boolean;
  snapshot_time: string;
  random_mode: 'full' | 'off' | 'unknown';
  question_seed: number | null;
  total_questions: number;
  question_order: string[];
  option_order_count: number;
  option_order_by_question: Record<string, number[]>;
}

interface StatusBadgeMeta {
  color: string;
  icon: string;
  label: string;
}

interface AuditDistributionModalProps {
  subject: string;
  kelas: string;
  loadingAudit: boolean;
  auditError: string;
  auditSearch: string;
  setAuditSearch: (val: string) => void;
  auditSummary: { total_students: number; with_audit: number; without_audit: number } | null;
  filteredAuditItems: AuditDistributionModalItem[];
  expandedAuditUser: string | null;
  setExpandedAuditUser: (userId: string | null) => void;
  statusConfig: Record<string, StatusBadgeMeta>;
  onRefresh: () => void;
  onClose: () => void;
}

export default function AuditDistributionModal({
  subject,
  kelas,
  loadingAudit,
  auditError,
  auditSearch,
  setAuditSearch,
  auditSummary,
  filteredAuditItems,
  expandedAuditUser,
  setExpandedAuditUser,
  statusConfig,
  onRefresh,
  onClose,
}: AuditDistributionModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-black/50 backdrop-blur-sm">
      <div className="w-full max-w-5xl max-h-[94vh] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-800 flex items-center gap-2">
              <i className="fas fa-random text-indigo-500" />
              Audit Distribusi Soal
            </h3>
            <p className="text-xs text-slate-500 truncate">
              {subject} - Kelas {kelas}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onRefresh}
              disabled={loadingAudit}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-all disabled:opacity-60"
            >
              <i className={`fas fa-sync ${loadingAudit ? 'fa-spin' : ''} mr-1`} />
              Refresh
            </button>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 transition-all"
            >
              <i className="fas fa-times" />
            </button>
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <input
            type="text"
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            placeholder="Cari nama / user ID / kelas..."
            className="input-modern text-sm w-full sm:flex-1"
          />
          {auditSummary && (
            <div className="flex items-center gap-2 text-[11px] sm:text-xs text-slate-500">
              <span className="px-2 py-1 rounded-lg bg-slate-100 font-semibold">
                Total: {auditSummary.total_students}
              </span>
              <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-semibold">
                Ada Audit: {auditSummary.with_audit}
              </span>
              <span className="px-2 py-1 rounded-lg bg-amber-50 text-amber-700 font-semibold">
                Belum: {auditSummary.without_audit}
              </span>
            </div>
          )}
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto max-h-[72vh]">
          {loadingAudit ? (
            <div className="p-8 text-center text-slate-400">
              <i className="fas fa-circle-notch fa-spin text-2xl" />
            </div>
          ) : auditError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm p-4">
              {auditError}
            </div>
          ) : filteredAuditItems.length === 0 ? (
            <div className="text-center text-slate-400 text-sm p-8">
              Tidak ada data audit distribusi untuk filter saat ini.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAuditItems.map((item) => {
                const cfg = statusConfig[item.status] || statusConfig['Belum Mulai'];
                const isOpen = expandedAuditUser === item.user_id;
                const optionOrderText = Object.entries(item.option_order_by_question)
                  .sort((a, b) => a[0].localeCompare(b[0], 'id', { sensitivity: 'base' }))
                  .map(([qid, order]) => `${qid}: [${order.join(',')}]`)
                  .join('\n');

                return (
                  <div key={item.user_id} className="rounded-xl border border-slate-200 bg-white">
                    <div className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm text-slate-800 truncate">{item.nama}</p>
                        <p className="text-xs text-slate-400 font-mono truncate">
                          {item.user_id} - {item.kelas}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`px-2 py-1 rounded-full border font-semibold ${cfg.color}`}>
                          <i className={`fas ${cfg.icon} mr-1`} />
                          {cfg.label}
                        </span>
                        {item.has_audit ? (
                          <span className="px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                            Snapshot tersedia
                          </span>
                        ) : (
                          <span className="px-2 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                            Belum ada snapshot
                          </span>
                        )}
                        {item.has_audit && (
                          <button
                            onClick={() => setExpandedAuditUser(isOpen ? null : item.user_id)}
                            className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200 font-semibold transition-all"
                          >
                            <i className={`fas ${isOpen ? 'fa-chevron-up' : 'fa-chevron-down'} mr-1`} />
                            Detail
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="px-3 sm:px-4 pb-3 sm:pb-4 text-xs text-slate-500 grid grid-cols-1 md:grid-cols-4 gap-2">
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-slate-400">Snapshot</p>
                        <p className="font-semibold text-slate-700 mt-0.5">
                          {item.snapshot_time
                            ? new Date(item.snapshot_time).toLocaleString('id-ID')
                            : '-'}
                        </p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-slate-400">Mode Acak</p>
                        <p className="font-semibold text-slate-700 mt-0.5">{item.random_mode}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-slate-400">Jumlah Soal</p>
                        <p className="font-semibold text-slate-700 mt-0.5">{item.total_questions || 0}</p>
                      </div>
                      <div className="rounded-lg bg-slate-50 p-2.5">
                        <p className="text-slate-400">Opsi Diacak</p>
                        <p className="font-semibold text-slate-700 mt-0.5">{item.option_order_count} soal</p>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="border-t border-slate-100 p-3 sm:p-4 space-y-2.5">
                        <div>
                          <p className="text-xs font-semibold text-slate-600 mb-1">Urutan Soal (question_id)</p>
                          <pre className="text-[11px] sm:text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 whitespace-pre-wrap break-all">
                            {item.question_order.length > 0 ? item.question_order.join(' | ') : '-'}
                          </pre>
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-slate-600 mb-1">
                            Urutan Opsi per Soal (index asli)
                          </p>
                          <pre className="text-[11px] sm:text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 whitespace-pre-wrap break-all">
                            {optionOrderText || '-'}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
