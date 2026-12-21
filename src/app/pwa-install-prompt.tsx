'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'simutu_pwa_install_dismissed_until';
const SEEN_KEY = 'simutu_pwa_install_seen_once';
const INSTALLED_KEY = 'simutu_pwa_is_installed';
// Jika user klik 'Nanti' atau 'X', jangan tampilkan lagi selama 14 hari (2 minggu)
const DISMISS_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000;

function isIosSafari(userAgent: string) {
  const isIOS = /iphone|ipad|ipod/i.test(userAgent);
  const isSafari = /safari/i.test(userAgent) && !/crios|fxios|edgios|opr\//i.test(userAgent);
  return isIOS && isSafari;
}

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  const isLocalStorageInstalled = window.localStorage.getItem(INSTALLED_KEY) === 'true';
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const matchMediaStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
  return isLocalStorageInstalled || iosStandalone || matchMediaStandalone;
}

function isDismissCooldownActive(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(SEEN_KEY) === 'true') return true;
    const raw = window.localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const hideUntil = Number(raw);
    if (Number.isNaN(hideUntil)) return false;
    return Date.now() < hideUntil;
  } catch {
    return false;
  }
}

function markPromptSeenOnce() {
  try {
    window.localStorage.setItem(SEEN_KEY, 'true');
  } catch {}
}

export default function PwaInstallPrompt() {
  const pathname = usePathname();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);

  // Tampilkan notifikasi PWA hanya di halaman Get Started ('/')
  const isGetStartedPath = useMemo(() => pathname === '/', [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const standalone = isStandaloneMode();
    setIsInstalled(standalone);

    // Jika bukan di halaman Get Started ('/'), pastikan banner & panduan langsung tertutup
    if (!isGetStartedPath) {
      setShowBanner(false);
      setShowIosGuide(false);
      setShowAndroidGuide(false);
      return undefined;
    }

    // Jika sudah terinstall atau pernah tampil/ditutup, jangan tampilkan banner lagi
    if (standalone || isDismissCooldownActive()) {
      setShowBanner(false);
      return undefined;
    }

    const ua = window.navigator.userAgent || '';
    const ios = isIosSafari(ua) || /iphone|ipad|ipod/i.test(ua);
    setIsIos(ios);

    markPromptSeenOnce();
    setShowBanner(true);

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      if (window.location.pathname === '/' && !isDismissCooldownActive() && !standalone) {
        markPromptSeenOnce();
        setShowBanner(true);
      }
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setShowBanner(false);
      setDeferredPrompt(null);
      try {
        window.localStorage.setItem(INSTALLED_KEY, 'true');
        window.localStorage.removeItem(DISMISS_KEY);
      } catch {}
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt as EventListener);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt as EventListener);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, [isGetStartedPath]);

  // Registrasi Service Worker di Lingkungan Production
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in window.navigator)) return undefined;

    let cancelled = false;
    const register = async () => {
      try {
        await window.navigator.serviceWorker.register('/sw.js', { scope: '/' });
      } catch {}
    };

    if (document.readyState === 'complete') {
      void register();
    } else {
      const onLoad = () => {
        if (!cancelled) void register();
      };
      window.addEventListener('load', onLoad, { once: true });
      return () => {
        cancelled = true;
        window.removeEventListener('load', onLoad);
      };
    }

    return () => {
      cancelled = true;
    };
  }, [isGetStartedPath]);

  // Tutup banner PWA otomatis setelah 1500ms dan tandai sudah tampil sekali
  useEffect(() => {
    if (!isGetStartedPath || !showBanner || showIosGuide || showAndroidGuide) return undefined;

    const timer = window.setTimeout(() => {
      markPromptSeenOnce();
      setShowBanner(false);
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [isGetStartedPath, showBanner, showIosGuide, showAndroidGuide]);

  if (!isGetStartedPath || !showBanner || isInstalled) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
          try {
            window.localStorage.setItem(INSTALLED_KEY, 'true');
          } catch {}
          setShowBanner(false);
        } else {
          // Jika user menutup dialog browser
          handleDismiss();
        }
      } catch {
        setShowAndroidGuide(true);
      }
      return;
    }

    if (isIos) {
      setShowIosGuide(true);
      return;
    }

    // Jika di Android/Chrome tapi deferredPrompt belum dipicu oleh browser
    setShowAndroidGuide(true);
  };

  const handleDismiss = () => {
    try {
      // Simpan waktu penolakan agar tidak bolak-balik keluar selama 14 hari
      window.localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_COOLDOWN_MS));
    } catch {}
    setShowBanner(false);
    setShowIosGuide(false);
    setShowAndroidGuide(false);
  };

  return (
    <>
      {/* Banner PWA Install Floating Responsif (Muncul Pertama Kali Masuk) */}
      <div className="fixed bottom-3 sm:bottom-6 left-3 sm:left-auto sm:right-6 right-3 sm:max-w-md z-[70] fade-in">
        <div className="rounded-2xl bg-slate-900/95 text-white shadow-2xl border border-blue-500/30 p-3.5 sm:p-4 backdrop-blur-xl ring-1 ring-white/10">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center flex-shrink-0 shadow-md">
              <img
                src="/icon-simutu.webp"
                alt="SIMUTU Icon"
                className="w-6 h-6 object-contain"
                onError={(e) => {
                  e.currentTarget.src = '/icon-simutu.png';
                }}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-400/30 uppercase tracking-wider">
                  Aplikasi PWA
                </span>
              </div>
              <p className="text-sm font-bold text-white mt-1 leading-tight font-heading">
                Pasang SIMUTU di HP Anda
              </p>
              <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                Akses ujian instan langsung dari layar utama HP tanpa membuka browser & ketik URL.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow-md shadow-blue-600/30 hover:shadow-blue-600/50 transition-all flex items-center gap-1.5 active:scale-95 touch-manipulation"
                >
                  <i className="fas fa-download text-[11px]" />
                  <span>Pasang Aplikasi</span>
                </button>
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white text-xs font-semibold transition-all active:scale-95 touch-manipulation"
                >
                  Nanti
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              className="text-slate-400 hover:text-white w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center transition-colors flex-shrink-0"
              aria-label="Tutup notifikasi install"
            >
              <i className="fas fa-times text-xs" />
            </button>
          </div>
        </div>
      </div>

      {/* Modal Petunjuk untuk Android / Chrome Browser */}
      {showAndroidGuide && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm" onClick={handleDismiss} />
          <div className="relative w-full max-w-sm rounded-3xl bg-slate-900 border border-white/20 text-white shadow-2xl p-5 sm:p-6 fade-in space-y-4">
            <div className="flex items-center gap-3 border-b border-white/10 pb-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600/20 text-emerald-400 flex items-center justify-center text-lg">
                <i className="fab fa-android" />
              </div>
              <div>
                <h3 className="text-base font-bold font-heading">Pasang Aplikasi di Android</h3>
                <p className="text-xs text-slate-400">Browser Chrome / Edge</p>
              </div>
            </div>

            <ol className="text-xs text-slate-300 space-y-2.5">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  Ketuk ikon <b>Menu Titik Tiga (⋮)</b> di sudut kanan atas browser Chrome.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  Pilih menu <b>&ldquo;Install aplikasi&rdquo;</b> atau <b>&ldquo;Tambahkan ke Layar Utama&rdquo; (Add to Home screen)</b>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  Ketuk <b>&ldquo;Install&rdquo;</b>. Aplikasi SIMUTU akan langsung terpasang di menu HP Anda!
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={handleDismiss}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold shadow-lg transition-all"
            >
              Mengerti & Tutup
            </button>
          </div>
        </div>
      )}

      {/* Modal Petunjuk Khusus iOS Safari (iPhone / iPad) */}
      {showIosGuide && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm" onClick={handleDismiss} />
          <div className="relative w-full max-w-sm rounded-3xl bg-slate-900 border border-white/20 text-white shadow-2xl p-5 sm:p-6 fade-in space-y-4">
            <div className="flex items-center gap-3 border-b border-white/10 pb-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600/20 text-blue-400 flex items-center justify-center text-lg">
                <i className="fab fa-apple" />
              </div>
              <div>
                <h3 className="text-base font-bold font-heading">Pasang di iPhone / iPad</h3>
                <p className="text-xs text-slate-400">Browser Safari iOS</p>
              </div>
            </div>

            <ol className="text-xs text-slate-300 space-y-2.5">
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  Ketuk tombol <b>Bagikan (Share)</b> <i className="fas fa-arrow-up-from-bracket text-blue-400 mx-1" /> di bilah bawah browser Safari.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  Gulir ke bawah dan pilih menu <b>&ldquo;Tambahkan ke Layar Utama&rdquo; (Add to Home Screen)</b>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  Ketuk <b>&ldquo;Tambah&rdquo; (Add)</b> di sudut kanan atas. Ikon SIMUTU akan muncul di layar utama HP Anda.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={handleDismiss}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg transition-all"
            >
              Mengerti & Tutup
            </button>
          </div>
        </div>
      )}
    </>
  );
}
