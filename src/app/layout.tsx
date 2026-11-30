// src/app/layout.tsx
import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import './globals.css';
import DynamicFavicon from './dynamic-favicon';
import PwaInstallPrompt from './pwa-install-prompt';
import SessionAutoLogoutGuard from '@/components/session-auto-logout';

const PWA_ICON_ROOT = '/pwa-icons';

export const metadata: Metadata = {
  title: 'SIMUTU',
  description: 'SIMUTU - Sistem Manajemen Ujian Terpadu',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'SIMUTU',
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/icon-simutu.png', sizes: '512x512', type: 'image/png' },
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
  themeColor: '#297bbf',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className="notranslate" translate="no">
      <head>
        <meta name="google" content="notranslate" />
        <meta name="googlebot" content="notranslate" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function () {
                try {
                  if (typeof window === 'undefined') return;
                  // HANYA jalankan pembersihan agresif ini di localhost
                  if (window.location.hostname !== 'localhost') return;
                  
                  if ('serviceWorker' in navigator) {
                    navigator.serviceWorker.getRegistrations().then(function (regs) {
                      for (var i = 0; i < regs.length; i++) {
                        regs[i].unregister();
                      }
                    });
                  }
                  if ('caches' in window) {
                    caches.keys().then(function (keys) {
                      for (var j = 0; j < keys.length; j++) {
                        caches.delete(keys[j]);
                      }
                    });
                  }
                } catch (_) {}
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
        <SessionAutoLogoutGuard />
        {children}
      </body>
    </html>
  );
}
