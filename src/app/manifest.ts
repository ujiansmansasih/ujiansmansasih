import type { MetadataRoute } from 'next';

const PWA_ICON_ROOT = '/pwa-icons';
const pwaIcon = (file: string) => `${PWA_ICON_ROOT}/${file}`;

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SIMUTU - Sistem Manajemen Ujian Terpadu',
    short_name: 'SIMUTU',
    description: 'Sistem Manajemen Ujian Terpadu sekolah terintegrasi.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0f172a',
    theme_color: '#1d4ed8',
    lang: 'id-ID',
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
  };
}
