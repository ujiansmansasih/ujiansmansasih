'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'pwa_install_prompt_hide_until';
const DISMISS_MS = 24 * 60 * 60 * 1000;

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

  const isExamPath = useMemo(() => pathname?.startsWith('/exam') ?? false, [pathname]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const userAgent = window.navigator.userAgent || '';
    const mobile = isMobileDevice(userAgent);
    const installed = isStandaloneMode();
    setIsInstalled(installed);
    const iosMode = isIosSafari(userAgent);
    setIsIosMode(iosMode);

    if (!mobile || installed || !canShowPromptByTime()) {
      return undefined;
    }

    setShowInstallUi(iosMode);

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

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in window.navigator)) return undefined;
    const isProduction = process.env.NODE_ENV === 'production';

    // Saat development, nonaktifkan SW dan bersihkan cache PWA lama agar tidak bikin halaman nyangkut.
    if (!isProduction) {
      const cleanupDevServiceWorker = async () => {
        try {
          const registrations = await window.navigator.serviceWorker.getRegistrations();
          await Promise.all(registrations.map((reg) => reg.unregister()));
        } catch {
          // Abaikan kegagalan cleanup registry.
        }

        if ('caches' in window) {
          try {
            const keys = await window.caches.keys();
            await Promise.all(
              keys
                .filter((key) => key.startsWith('psaj-'))
                .map((key) => window.caches.delete(key)),
            );
          } catch {
            // Abaikan kegagalan cleanup cache.
          }
        }
      };
      void cleanupDevServiceWorker();
      return undefined;
    }

    let cancelled = false;
    const register = async () => {
      try {
        await window.navigator.serviceWorker.register('/sw.js', { scope: '/' });
      } catch {
        // Abaikan error agar aplikasi tetap berjalan normal.
      }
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

    setShowIosGuide(true);
  };

  const handleDismiss = () => {
    hidePromptTemporarily();
    setShowInstallUi(false);
    setShowIosGuide(false);
  };

  return (
    <>
      <div className="fixed bottom-4 left-3 right-3 z-[70] sm:hidden">
        <div className="rounded-2xl bg-slate-900/95 text-white shadow-2xl border border-white/15 px-4 py-3 backdrop-blur">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-500/25 flex items-center justify-center flex-shrink-0">
              <i className="fas fa-download text-blue-300 text-sm" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-tight">Install Aplikasi Ujian</p>
              <p className="text-[11px] text-slate-200 mt-1 leading-relaxed">
                Buka lebih cepat dari icon di layar utama tanpa ketik ulang link browser.
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="px-3 py-1.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white text-xs font-semibold transition-colors"
                >
                  Install Sekarang
                </button>
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs transition-colors"
                >
                  Nanti
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDismiss}
              className="text-slate-300 hover:text-white w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center"
              aria-label="Tutup notifikasi install"
            >
              <i className="fas fa-times text-xs" />
            </button>
          </div>
        </div>
      </div>

      {showIosGuide && isIosMode && (
        <div className="fixed inset-0 z-[80] sm:hidden flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/65 backdrop-blur-sm" onClick={handleDismiss} />
          <div className="relative w-full max-w-sm rounded-2xl bg-white text-slate-800 shadow-2xl p-5">
            <h3 className="text-base font-bold mb-2">Cara Install di iPhone/iPad</h3>
            <ol className="list-decimal pl-4 text-sm text-slate-700 space-y-1.5">
              <li>Klik tombol Bagikan di browser Safari.</li>
              <li>Pilih menu Add to Home Screen.</li>
              <li>Klik Add, lalu icon aplikasi muncul di layar utama.</li>
            </ol>
            <button
              type="button"
              onClick={handleDismiss}
              className="mt-4 w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
            >
              Tutup
            </button>
          </div>
        </div>
      )}
    </>
  );
}
