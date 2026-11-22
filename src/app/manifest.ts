import type { MetadataRoute } from 'next';

const PWA_ICON_ROOT = '/pwa-icons';
const pwaIcon = (file: string) => `${PWA_ICON_ROOT}/${file}`;

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SIMUTU - Sistem Manajemen Ujian Terpadu',
    short_name: 'SIMUTU',
    description: 'Platform Sistem Manajemen Ujian Terpadu sekolah terintegrasi, aman, dan realtime.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'any',
    background_color: '#020617',
    theme_color: '#297bbf',
    lang: 'id-ID',
    dir: 'ltr',
    categories: ['education', 'productivity'],
    icons: [
      {
        src: pwaIcon('icon-192x192.png'),
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: pwaIcon('icon-512x512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: pwaIcon('icon-maskable-512x512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: pwaIcon('apple-touch-icon-180x180.png'),
        sizes: '180x180',
        type: 'image/png',
      },
    ],
    shortcuts: [
      {
        name: 'Halaman Utama',
        short_name: 'SIMUTU',
        description: 'Buka Halaman Get Started SIMUTU',
        url: '/',
        icons: [
          {
            src: pwaIcon('icon-192x192.png'),
            sizes: '192x192',
          },
        ],
      },
      {
        name: 'Masuk Ujian',
        short_name: 'Login',
        description: 'Masuk ke portal ujian online SIMUTU',
        url: '/login',
        icons: [
          {
            src: pwaIcon('icon-192x192.png'),
            sizes: '192x192',
          },
        ],
      },
    ],
  };
}
