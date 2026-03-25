// src/app/layout.tsx
import type { Metadata, Viewport } from 'next';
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
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=Poppins:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css"
          rel="stylesheet"
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              window.MathJax = {
                tex: { inlineMath: [['$','$'],['\\\\(','\\\\)']], displayMath: [['$$','$$'],['\\\\[','\\\\]']] },
                svg: { fontCache: 'global' }
              };
            `,
          }}
        />
        <script
          src="https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js"
          id="MathJax-script"
          async
        />
      </head>
      <body className="font-sans bg-slate-50 text-slate-700 overflow-x-hidden">
        <DynamicFavicon />
        <PwaInstallPrompt />
        {children}
      </body>
    </html>
  );
}
