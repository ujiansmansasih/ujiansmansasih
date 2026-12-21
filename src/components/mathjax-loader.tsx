'use client';

import { usePathname } from 'next/navigation';
import Script from 'next/script';

/**
 * Muat MathJax hanya pada halaman yang menampilkan soal atau rumus matematika
 * agar halaman publik ('/', '/login') tetap ringan.
 */
export default function MathJaxLoader() {
  const pathname = usePathname();
  const needsMathJax =
    Boolean(pathname?.startsWith('/exam')) ||
    Boolean(pathname?.startsWith('/dashboard'));

  if (!needsMathJax) return null;

  return (
    <>
      <Script
        id="mathjax-config"
        strategy="afterInteractive"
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
    </>
  );
}
