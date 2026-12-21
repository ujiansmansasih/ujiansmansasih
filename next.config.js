/** @type {import('next').NextConfig} */
const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
const extraFrameAncestor =
  appUrl && appUrl.startsWith('https://') ? ` ${appUrl.replace(/\/+$/, '')}` : '';

const nextConfig = {
  async redirects() {
    return [];
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: '**.supabase.co' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'upload.wikimedia.org' },
    ],
  },
  async headers() {
    return [
      {
        source: '/pwa-icons/(.*)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        source: '/:asset(favicon\\.ico|favicon\\.png|icon-simutu\\.webp|icon-simutu\\.png|logosekolah\\.png|fotosekolah1\\.webp|fotosekolah1-mobile\\.webp|fotosekolah1\\.png|avatar-kepsek-pria\\.webp)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          {
            key: 'Content-Security-Policy',
            value: `frame-ancestors 'self' https://smansasihsmart.online https://smansasihsmart.vercel.app${extraFrameAncestor}`,
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
        ],
      },
    ];
  },
  // Supaya MathJax & TinyMCE berjalan baik
  transpilePackages: [],
};

module.exports = nextConfig;
