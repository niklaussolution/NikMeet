import type { NextConfig } from 'next';

// In development the browser talks only to the web origin (localhost:3100);
// /api/* is proxied to the NestJS API so auth cookies stay first-party.
// In production Nginx does the same routing.
const API_ORIGIN = process.env.API_ORIGIN ?? 'http://localhost:4100';

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` }];
  },
};

export default nextConfig;
