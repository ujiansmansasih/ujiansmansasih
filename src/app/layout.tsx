// src/app/layout.tsx
import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import './globals.css';
import DynamicFavicon from './dynamic-favicon';
import PwaInstallPrompt from './pwa-install-prompt';

const PWA_ICON_ROOT = '/pwa-icons';

export const metadata: Metadata = {
  title: 'Ujian Online',
  description: 'Sistem Ujian Online Terintegrasi',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'PSAJ Online',
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: `${PWA_ICON_ROOT}/icon-192x192.png`, sizes: '192x192', type: 'image/png' },
      { url: `${PWA_ICON_ROOT}/icon-512x512.png`, sizes: '512x512', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: `${PWA_ICON_ROOT}/apple-touch-icon-180x180.png`,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#1d4ed8',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function () {
                try {
                  if (typeof window === 'undefined') return;
                  var MIGRATION_KEY = 'psaj_sw_cleanup_v3_done';
                  if (window.localStorage.getItem(MIGRATION_KEY) === '1') return;
                  if (!('serviceWorker' in navigator)) {
                    window.localStorage.setItem(MIGRATION_KEY, '1');
                    return;
                  }

                  var finish = function () {
                    try { window.localStorage.setItem(MIGRATION_KEY, '1'); } catch (_) {}
                  };

                  navigator.serviceWorker.getRegistrations().then(function (registrations) {
                    if (!registrations || registrations.length === 0) {
                      finish();
                      return;
                    }

                    var targets = registrations.filter(function (reg) {
                      var active = reg.active && reg.active.scriptURL ? reg.active.scriptURL : '';
                      var waiting = reg.waiting && reg.waiting.scriptURL ? reg.waiting.scriptURL : '';
                      var installing = reg.installing && reg.installing.scriptURL ? reg.installing.scriptURL : '';
                      return /\\/sw\\.js(\\?|$)/.test(active) || /\\/sw\\.js(\\?|$)/.test(waiting) || /\\/sw\\.js(\\?|$)/.test(installing);
                    });

                    if (targets.length === 0) {
                      finish();
                      return;
                    }

                    Promise.all(
                      targets.map(function (reg) {
                        return reg.unregister().catch(function () { return false; });
                      })
                    ).then(function (results) {
                      var changed = Array.isArray(results) && results.some(function (ok) { return Boolean(ok); });
                      var cleanCaches = Promise.resolve();
                      if ('caches' in window) {
                        cleanCaches = window.caches.keys().then(function (keys) {
                          return Promise.all(
                            keys
                              .filter(function (key) { return key.indexOf('psaj-') === 0; })
                              .map(function (key) { return window.caches.delete(key); })
                          );
                        });
                      }

                      cleanCaches.finally(function () {
                        finish();
                        if (changed) window.location.reload();
                      });
                    });
                  }).catch(function () {
                    finish();
                  });
                } catch (_) {
                  // Abaikan error migrasi cache agar tidak mengganggu rendering.
                }
              })();
            `,
          }}
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Poppins:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css"
          rel="stylesheet"
        />
      </head>
      <body className="font-sans bg-transparent text-slate-700 overflow-x-hidden antialiased">
        <Script
          id="mathjax-config"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              window.MathJax = {
                tex: { inlineMath: [['$','$'],['\\\\(','\\\\)']], displayMath: [['$$','$$'],['\\\\[','\\\\]']] },
                svg: { fontCache: 'global' }
              };
            `,
          }}
        />
        <Script
          src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"
          id="MathJax-script"
          strategy="lazyOnload"
        />
        <DynamicFavicon />
        <PwaInstallPrompt />
        {children}
      </body>
    </html>
  );
}
