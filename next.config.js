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
  // Supaya MathJax & TinyMCE berjalan baik
  transpilePackages: [],
};

module.exports = nextConfig;
