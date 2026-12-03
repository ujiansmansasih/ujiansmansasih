'use client';
// src/app/dashboard/hasil/audit-trail-modal.tsx
import { useState, useEffect } from 'react';
import { SessionUser } from '@/types';
import type { ExamIntegritySummary } from '@/lib/exam-security';

interface AuditEventItem {
  id: string;
  timestamp: string;
  formattedTime: string;
  eventType: string;
  title: string;
  description: string;
  badgeColor: string;
  badgeBg: string;
  icon: string;
  meta?: Record<string, unknown>;
}

interface AuditTrailModalProps {
  examId: string;
  studentId: string;
  session: SessionUser;
  onClose: () => void;
}

export default function AuditTrailModal({ examId, studentId, session, onClose }: AuditTrailModalProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{
    student: { user_id: string; nama: string; kelas: string };
    exam: { exam_id: string; subject: string; kelas: string; duration: number };
    response: { score: number; status: string; startTime: string; submitTime: string; answeredCount: number } | null;
    integrity?: ExamIntegritySummary | null;
    events: AuditEventItem[];
  } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadAuditTrail() {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(
          `/api/responses/audit-trail?examID=${encodeURIComponent(examId)}&studentID=${encodeURIComponent(studentId)}&userID=${encodeURIComponent(session.userID)}&token=${encodeURIComponent(session.token)}`
        );
        const json = await res.json();
        if (json.error) {
          setError(json.error);
        } else {
          setData(json);
        }
      } catch {
        setError('Gagal memuat linimasa audit.');
      } finally {
        setLoading(false);
      }
    }

    void loadAuditTrail();
  }, [examId, studentId, session]);

  function printAuditTrail() {
    if (!data) return;
    const printEl = document.getElementById('audit-trail-print-content');
    if (!printEl) {
      alert('Konten laporan belum siap.');
      return;
    }

    const printWindow = window.open('', '_blank', 'width=900,height=750');
    if (!printWindow) {
      alert('Popup diblokir browser. Izinkan popup untuk mencetak.');
      return;
    }

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Audit Trail Digital Forensik - ${data.student.nama}</title>
          <style>
            @page { size: A4 portrait; margin: 12mm 15mm; }
            body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11px; color: #1e293b; line-height: 1.5; margin: 0; padding: 15px; }
            .header-kop { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px; }
            .header-kop h1 { font-size: 16px; margin: 0; font-weight: 800; text-transform: uppercase; }
            .header-kop p { font-size: 10px; margin: 2px 0 0; color: #64748b; }
            .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px; border-radius: 6px; }
            .timeline-box { margin-top: 15px; }
            .event-row { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 12px; border-left: 2px solid #cbd5e1; padding-left: 12px; position: relative; }
            .event-row::before { content: ''; position: absolute; left: -5px; top: 3px; width: 8px; height: 8px; border-radius: 50%; background: #297bbf; }
            .event-time { font-weight: bold; color: #475569; font-size: 10px; min-width: 130px; }
            .event-desc { flex: 1; }
            .event-desc strong { display: block; font-size: 11px; margin-bottom: 2px; }
            .sig-table { width: 100%; margin-top: 30px; border: none; }
            .sig-table td { border: none; padding: 0; text-align: center; }
          </style>
        </head>
        <body>
          ${printEl.innerHTML}
          <script>
            window.onload = function() { window.print(); window.close(); }
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  }

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm fade-in">
      <div className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl max-w-2xl w-full p-5 sm:p-6 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header Modal */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4 flex-shrink-0">
          <div className="min-w-0">
            <h3 className="font-bold text-slate-800 text-base font-heading flex items-center gap-2">
              <span className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center text-sm">
                <i className="fas fa-fingerprint" />
              </span>
              <span>Blackbox Audit Trail (Log Forensik Digital)</span>
            </h3>
            {data && (
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                Siswa: <strong className="text-slate-700">{data.student.nama}</strong> ({data.student.user_id}) • Kelas: <strong className="text-slate-700">{data.student.kelas}</strong>
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-all flex-shrink-0"
          >
            <i className="fas fa-times" />
          </button>
        </div>

        {/* Content */}
        {loading ? (
          <div className="py-12 text-center">
            <i className="fas fa-circle-notch fa-spin text-3xl text-indigo-500 mb-3" />
            <p className="text-xs font-semibold text-slate-600">Memuat rekam jejak digital siswa...</p>
          </div>
        ) : error || !data ? (
          <div className="py-8 text-center">
            <p className="text-sm font-bold text-rose-600">{error || 'Data audit tidak ditemukan.'}</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto pr-1 space-y-4">
            {/* Status Card Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-center">
              <div>
                <span className="text-[10px] text-slate-400 font-bold block">STATUS AKHIR</span>
                <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-extrabold mt-0.5 ${
                  data.response?.status === 'Completed' ? 'bg-emerald-100 text-emerald-800' :
                  data.response?.status === 'Curang' ? 'bg-rose-100 text-rose-800' :
                  'bg-amber-100 text-amber-800'
                }`}>
                  {data.response?.status || 'Belum Selesai'}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-bold block">NILAI AKHIR</span>
                <span className="text-sm font-black text-slate-800 block mt-0.5">
                  {data.response?.score ?? '-'} <span className="text-[10px] text-slate-400 font-normal">/ 100</span>
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-bold block">SOAL TERJAWAB</span>
                <span className="text-sm font-bold text-slate-700 block mt-0.5">
                  {data.response?.answeredCount ?? 0} Soal
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-400 font-bold block">DURASI / AKTIVITAS</span>
                <span className="text-sm font-bold text-indigo-600 block mt-0.5">
                  {data.integrity?.elapsedLabel && data.integrity.elapsedLabel !== '-' ? `${data.integrity.elapsedLabel} • ` : ''}
                  {data.events.length} Log
                </span>
              </div>
            </div>

            {data.integrity && data.integrity.flags.length > 0 && (
              <div className={`rounded-2xl border p-3 space-y-1.5 ${
                data.integrity.riskLevel === 'high'
                  ? 'bg-rose-50 border-rose-200'
                  : 'bg-amber-50 border-amber-200'
              }`}>
                <p className={`text-xs font-extrabold flex items-center gap-1.5 ${
                  data.integrity.riskLevel === 'high' ? 'text-rose-700' : 'text-amber-700'
                }`}>
                  <i className="fas fa-shield-exclamation" />
                  Indikator Anomali Integritas ({data.integrity.riskLevel === 'high' ? 'Risiko Tinggi' : 'Perlu Perhatian'})
                </p>
                <div className="space-y-1">
                  {data.integrity.flags.map((flag) => (
                    <div key={flag.code} className="text-[11px] text-slate-700">
                      <span className="font-bold">{flag.label}:</span> {flag.detail}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Linimasa / Timeline Visual */}
            <div className="space-y-3 pt-2">
              <p className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <i className="fas fa-timeline text-indigo-500" />
                <span>Linimasa Kronologis Pengerjaan:</span>
              </p>

              <div className="relative pl-6 space-y-4 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
                {data.events.map((evt) => (
                  <div key={evt.id} className="relative group">
                    {/* Bullet */}
                    <div className="absolute -left-6 top-1 w-4 h-4 rounded-full bg-white border-2 border-indigo-500 flex items-center justify-center shadow-sm">
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-600" />
                    </div>

                    <div className="p-3 bg-white rounded-xl border border-slate-200/90 shadow-sm space-y-1 hover:border-indigo-300 transition-all">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${evt.badgeBg} ${evt.badgeColor}`}>
                          <i className={`fas ${evt.icon} text-[9px]`} />
                          <span>{evt.title}</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 font-semibold">
                          {evt.formattedTime}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed pt-0.5">
                        {evt.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between flex-shrink-0">
          <button
            onClick={printAuditTrail}
            disabled={!data || data.events.length === 0}
            className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-xl border border-indigo-200 flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <i className="fas fa-print" />
            <span>Cetak Berkas Forensik</span>
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold rounded-xl transition-all"
          >
            Tutup
          </button>
        </div>

        {/* Template Cetak Print (Hidden in screen) */}
        {data && (
          <div id="audit-trail-print-content" style={{ display: 'none' }}>
            <div className="header-kop">
              <h1>BERKAS AUDIT TRAIL FORENSIK DIGITAL UJIAN</h1>
              <p>SISTEM MANAJEMEN UJIAN TERPADU (SIMUTU) • DOKUMEN BUKTI RESMI</p>
            </div>

            <div className="info-grid">
              <div>
                <p><strong>Nama Peserta:</strong> ${data.student.nama}</p>
                <p><strong>Nomor Induk (NISN/ID):</strong> ${data.student.user_id}</p>
                <p><strong>Kelas / Rombel:</strong> ${data.student.kelas}</p>
              </div>
              <div>
                <p><strong>Mata Pelajaran:</strong> ${data.exam.subject}</p>
                <p><strong>Status Akhir:</strong> ${data.response?.status || '-'}</p>
                <p><strong>Nilai Ujian:</strong> ${data.response?.score ?? '-'} / 100</p>
              </div>
            </div>

            <div className="timeline-box">
              <h3 style={{ fontSize: '12px', borderBottom: '1px solid #cbd5e1', paddingBottom: '4px', marginBottom: '10px' }}>
                RIWAYAT LINIMASA AKTIVITAS DIGITAL:
              </h3>
              ${data.events.map(e => `
                <div class="event-row">
                  <div class="event-time">${e.formattedTime}</div>
                  <div class="event-desc">
                    <strong>[${e.title}]</strong>
                    <span>${e.description}</span>
                  </div>
                </div>
              `).join('')}
            </div>

            <table className="sig-table">
              <tbody>
                <tr>
                  <td style={{ width: '50%' }}>
                    <p>Mengetahui,<br />Kepala Sekolah</p>
                    <div style={{ height: '45px' }} />
                    <p><strong>_________________________</strong><br />NIP. .........................................</p>
                  </td>
                  <td style={{ width: '50%' }}>
                    <p>Petugas Proktor / Pengawas Ruang,</p>
                    <div style={{ height: '45px' }} />
                    <p><strong>_________________________</strong><br />NIP. .........................................</p>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
