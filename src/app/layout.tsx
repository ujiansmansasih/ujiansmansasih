// src/app/layout.tsx
import type { Metadata } from 'next';
import './globals.css';
import DynamicFavicon from './dynamic-favicon';

export const metadata: Metadata = {
  title: 'Ujian Online',
  description: 'Sistem Ujian Online Terintegrasi',
  icons: {
    icon: '/favicon.ico',
    shortcut: '/favicon.ico',
    apple: '/favicon.ico',
  },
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
        {children}
      </body>
    </html>
  );
}
