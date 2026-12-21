'use client';

export interface ExamConfirmModalState {
  show: boolean;
  unansweredCount: number;
  unansweredNums: number[];
  firstUnanswered: number;
}

export interface ExamViolationModalState {
  show: boolean;
  message: string;
  count: number;
}

interface ExamModalsProps {
  previewImage: string | null;
  onClosePreviewImage: () => void;
  showFiveMinAlert: boolean;
  onCloseFiveMinAlert: () => void;
  confirmModal: ExamConfirmModalState;
  onJumpToQuestion: (index: number) => void;
  onConfirmSubmit: () => void;
  violationModal: ExamViolationModalState;
  maxViolations: number;
  fullscreenSupported: boolean;
  isFullscreen: boolean;
  onAcknowledgeViolation: () => void;
}

export default function ExamModals({
  previewImage,
  onClosePreviewImage,
  showFiveMinAlert,
  onCloseFiveMinAlert,
  confirmModal,
  onJumpToQuestion,
  onConfirmSubmit,
  violationModal,
  maxViolations,
  fullscreenSupported,
  isFullscreen,
  onAcknowledgeViolation,
}: ExamModalsProps) {
  return (
    <>
      {/* Modal Zoom Gambar Soal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/80 backdrop-blur-sm fade-in"
          onClick={onClosePreviewImage}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-2.5 shadow-2xl flex flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={onClosePreviewImage}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-slate-900/70 text-white hover:bg-slate-900 flex items-center justify-center transition-all z-10"
              title="Tutup Preview"
            >
              <i className="fas fa-times" />
            </button>
            <img
              src={previewImage}
              alt="Preview Gambar Soal"
              className="max-w-full max-h-[80vh] object-contain rounded-xl"
            />
            <p className="text-xs text-slate-500 mt-2">Klik area luar atau tombol silang untuk menutup.</p>
          </div>
        </div>
      )}

      {/* Modal Peringatan Sisa Waktu 5 Menit */}
      {showFiveMinAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-6 text-center border border-amber-200">
            <div className="w-16 h-16 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center mx-auto mb-4 text-2xl animate-bounce">
              <i className="fas fa-hourglass-half" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2 font-heading">
              Waktu Ujian Tinggal 5 Menit!
            </h3>
            <p className="text-xs text-slate-600 mb-5 leading-relaxed">
              Sisa waktu pengerjaan Anda tersisa <strong>5 menit</strong> lagi. Periksa kembali jawaban Anda dan pastikan seluruh nomor sudah terjawab.
            </p>
            <button
              onClick={onCloseFiveMinAlert}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-semibold text-xs transition-all shadow-md shadow-amber-500/20"
            >
              Saya Mengerti, Lanjutkan
            </button>
          </div>
        </div>
      )}

      {/* Modal konfirmasi soal belum dijawab */}
      {confirmModal.show && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}
        >
          <div className="bg-slate-800 rounded-3xl shadow-2xl w-full max-w-sm p-8 text-center fade-in">
            <div className="flex justify-center mb-5">
              <div
                className="w-20 h-20 rounded-full flex items-center justify-center"
                style={{ background: 'rgba(220,38,38,0.2)' }}
              >
                <div className="w-14 h-14 rounded-full bg-red-600 flex items-center justify-center">
                  <i className="fas fa-exclamation-triangle text-white text-2xl" />
                </div>
              </div>
            </div>
            <h2 className="text-xl font-bold text-white mb-3">
              Ada {confirmModal.unansweredCount} Soal Belum Dijawab
            </h2>
            <p className="text-slate-400 text-sm mb-4 leading-relaxed">
              Anda masih memiliki soal yang belum terjawab.<br />
              Yakin ingin mengakhiri ujian?
            </p>
            <div className="bg-slate-700/50 rounded-2xl p-3 mb-6">
              <p className="text-xs text-slate-400 mb-2">Nomor soal belum dijawab:</p>
              <div className="flex flex-wrap gap-1.5 justify-center">
                {confirmModal.unansweredNums.slice(0, 15).map((n) => (
                  <button
                    key={n}
                    onClick={() => onJumpToQuestion(n - 1)}
                    className="w-8 h-8 rounded-lg bg-red-500/20 text-red-400 text-xs font-bold hover:bg-red-500/40 transition-all border border-red-500/30"
                  >
                    {n}
                  </button>
                ))}
                {confirmModal.unansweredNums.length > 15 && (
                  <span className="text-xs text-slate-400 self-center">
                    +{confirmModal.unansweredNums.length - 15} lagi
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-2">Klik nomor untuk ke soal tersebut</p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => onJumpToQuestion(confirmModal.firstUnanswered)}
                className="flex-1 py-3 rounded-2xl font-semibold text-sm transition-all"
                style={{ background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.8)' }}
              >
                Batal
              </button>
              <button
                onClick={onConfirmSubmit}
                className="flex-1 py-3 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm transition-all"
              >
                Ya, Akhiri
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal peringatan pelanggaran anti-curang */}
      {violationModal.show && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm fade-in">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-6 text-center border-2 border-rose-200">
            <div className="w-16 h-16 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto mb-4 text-2xl">
              <i className="fas fa-shield-exclamation" />
            </div>
            <span className="inline-block px-3 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-xs font-extrabold mb-2">
              Pelanggaran {violationModal.count} / {maxViolations}
            </span>
            <h3 className="text-lg font-bold text-slate-800 mb-2 font-heading">
              Peringatan Pengawasan Ujian
            </h3>
            <p className="text-xs text-slate-600 mb-4 leading-relaxed">
              {violationModal.message}
            </p>
            <p className="text-[11px] text-rose-600 font-semibold mb-5">
              Jika mencapai {maxViolations} pelanggaran, ujian akan dihentikan otomatis dan akun dikunci.
            </p>
            <button
              onClick={onAcknowledgeViolation}
              className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs transition-all shadow-md shadow-rose-600/20"
            >
              {fullscreenSupported && !isFullscreen
                ? 'Kembali ke Layar Penuh & Lanjutkan'
                : 'Saya Mengerti, Lanjutkan Ujian'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
