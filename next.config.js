/** @type {import('next').NextConfig} */
const canonicalDomain = 'www.ujiansmansasih.online';
const canonicalRedirectHosts = [
  'psaj-smansasih.vercel.app',
  'ujiansmansasih.online',
  'psaj-smansasih-smansasih.vercel.app',
  'psaj-smansasih-smansasihjaya-smansasih.vercel.app',
];

const nextConfig = {
  async redirects() {
    return canonicalRedirectHosts.map((host) => ({
      source: '/:path*',
      has: [{ type: 'host', value: host }],
      destination: `https://${canonicalDomain}/:path*`,
      permanent: true,
    }));
  },
  images: {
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
        source: '/:asset(favicon\\.ico|favicon\\.png|icon-simutu\\.webp|icon-simutu\\.png|logosekolah\\.png|fotosekolah1\\.webp|fotosekolah1\\.png|avatar-kepsek-pria\\.webp)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' },
        ],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          {
            key: 'Content-Security-Policy',
            value:
              "frame-ancestors 'self' https://www.ujiansmansasih.online https://ujiansmansasih.online https://ujianonline-smansasih.vercel.app https://smansasihsmart.vercel.app https://smansasihsmart.online"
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
