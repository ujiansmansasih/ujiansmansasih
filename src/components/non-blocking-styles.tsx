'use client';

import { useEffect } from 'react';

const FONT_AWESOME_CSS_URL =
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css';

/**
 * Memuat CSS Font Awesome secara non-blocking setelah First Paint
 * agar tidak menghambat render awal halaman di jaringan lambat.
 */
export default function NonBlockingStyles() {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (document.querySelector(`link[href="${FONT_AWESOME_CSS_URL}"]`)) return;

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONT_AWESOME_CSS_URL;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  }, []);

  return null;
}
