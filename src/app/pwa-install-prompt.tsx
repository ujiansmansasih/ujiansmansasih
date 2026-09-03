'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'pwa_install_prompt_hide_until';
const DISMISS_MS = 24 * 60 * 60 * 1000; // Sembunyikan 24 jam jika user klik 'Nanti'

function isMobileDevice(userAgent: string) {
  return /android|iphone|ipad|ipod/i.test(userAgent);
}

function isIosSafari(userAgent: string) {
  const isIOS = /iphone|ipad|ipod/i.test(userAgent);
  const isSafari = /safari/i.test(userAgent) && !/crios|fxios|edgios|opr\//i.test(userAgent);
  return isIOS && isSafari;
}

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches;
}

function canShowPromptByTime() {
  if (typeof window === 'undefined') return false;
  const hiddenUntil = Number(window.localStorage.getItem(DISMISS_KEY) ?? '0');
  return Number.isNaN(hiddenUntil) || Date.now() >= hiddenUntil;
}

function hidePromptTemporarily() {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_MS));
}

export default function PwaInstallPrompt() {
  const pathname = usePathname();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallUi, setShowInstallUi] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [isIosMode, setIsIosMode] = useState(false);
  const [isInstalled, setIsInstalled] = useState(false);

  // Jangan tampilkan prompt saat siswa sedang berada dalam sesi ujian aktif
  const isExamPath = useMemo(() => pathname?.startsWith('/exam') ?? false, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const userAgent = window.navigator.userAgent || '';
    const mobile = isMobileDevice(userAgent);
    const installed = isStandaloneMode();
    setIsInstalled(installed);
    const iosMode = isIosSafari(userAgent);
    setIsIosMode(iosMode);

    if (installed || !canShowPromptByTime()) {
      return undefined;
    }

    // Jika iOS Safari di perangkat mobile
    if (mobile && iosMode) {
      setShowInstallUi(true);
    }

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
      setShowInstallUi(true);
    };

    const onAppInstalled = () => {
      setIsInstalled(true);
      setShowInstallUi(false);
      setDeferredPrompt(null);
      window.localStorage.removeItem(DISMISS_KEY);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt as EventListener);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt as EventListener);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  // Registrasi Service Worker di Production
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in window.navigator)) return undefined;
    const isProduction = process.env.NODE_ENV === 'production';

    if (!isProduction) {
      // Saat development di localhost, bersihkan service worker agar hot-reload tidak terganggu
      const cleanupDevServiceWorker = async () => {
        try {
          const registrations = await window.navigator.serviceWorker.getRegistrations();
          await Promise.all(registrations.map((reg) => reg.unregister()));
        } catch {}
      };
      void cleanupDevServiceWorker();
      return undefined;
    }

    let cancelled = false;
    const register = async () => {
      try {
        const reg = await window.navigator.serviceWorker.register('/sw.js', { scope: '/' });
        // Update check
        reg.onupdatefound = () => {
          const installingWorker = reg.installing;
          if (installingWorker) {
            installingWorker.onstatechange = () => {
              if (installingWorker.state === 'installed' && window.navigator.serviceWorker.controller) {
                // Versi baru PWA tersedia
              }
            };
          }
        };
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
  }, []);

  if (isExamPath || !showInstallUi || isInstalled) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === 'accepted') {
        setShowInstallUi(false);
        if (typeof window !== 'undefined') window.localStorage.removeItem(DISMISS_KEY);
      } else {
        hidePromptTemporarily();
        setShowInstallUi(false);
      }
      return;
    }

    if (isIosMode) {
      setShowIosGuide(true);
    }
  };

  const handleDismiss = () => {
    hidePromptTemporarily();
    setShowInstallUi(false);
    setShowIosGuide(false);
  };

  return (
    <>
      {/* Floating PWA Install Prompt (Responsive: Mobile, Tablet, & Desktop) */}
      <div className="fixed bottom-4 sm:bottom-6 left-3 sm:left-auto sm:right-6 right-3 sm:max-w-md z-[70] fade-in">
        <div className="rounded-2xl bg-slate-900/95 text-white shadow-2xl border border-white/20 p-3.5 sm:p-4 backdrop-blur-xl ring-1 ring-black/30">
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
                <span className="text-xs font-bold bg-blue-500/20 text-blue-300 px-2 py-0.5 rounded-full border border-blue-400/30">
                  PWA Tersedia
                </span>
              </div>
              <p className="text-sm font-bold text-white mt-1 leading-tight font-heading">
                Install Aplikasi SIMUTU
              </p>
              <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                Akses ujian instan langsung dari layar utama tanpa repot ketik ulang alamat browser.
              </p>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow-md shadow-blue-600/30 hover:shadow-blue-600/50 transition-all flex items-center gap-1.5 active:scale-95"
                >
                  <i className="fas fa-download text-[11px]" />
                  <span>Install Sekarang</span>
                </button>
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white text-xs font-semibold transition-all active:scale-95"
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

      {/* Modal Petunjuk Khusus iOS Safari (iPhone / iPad) */}
      {showIosGuide && isIosMode && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-sm" onClick={handleDismiss} />
          <div className="relative w-full max-w-sm rounded-3xl bg-slate-900 border border-white/20 text-white shadow-2xl p-6 fade-in space-y-4">
            <div className="flex items-center gap-3 border-b border-white/10 pb-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600/20 text-blue-400 flex items-center justify-center text-lg">
                <i className="fab fa-apple" />
              </div>
              <div>
                <h3 className="text-base font-bold font-heading">Install di iPhone / iPad</h3>
                <p className="text-xs text-slate-400">Petunjuk Safari iOS</p>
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
                  Gulir ke bawah dan pilih menu <b>"Tambahkan ke Layar Utama" (Add to Home Screen)</b>.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px] font-bold flex-shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  Ketuk <b>"Tambah" (Add)</b> di sudut kanan atas. Ikon SIMUTU akan muncul di layar utama HP Anda.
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
