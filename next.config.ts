import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // API endpoints are JSON data routes, not pages: keep them out of search
  // results. (robots.txt Disallow already stops crawling; this header makes
  // the noindex explicit if a URL ever gets linked publicly. Not a security
  // measure — access control stays on the server session, as always.)
  async headers() {
    // Brand icons are stable assets; a day of browser caching is safe and
    // keeps home-screen launches fast.
    const iconSources = [
      ...[48, 72, 96, 128, 144, 152, 167, 180, 192, 256, 384, 512].map(
        (s) => `/icon-${s}.png`
      ),
      "/icon-maskable-192.png",
      "/icon-maskable-512.png",
      "/apple-touch-icon.png",
    ].map((source) => ({
      source,
      headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
    }))
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      // PWA freshness: the service worker and manifest must always be
      // revalidated so an update is picked up on the next navigation —
      // a stale cached sw.js is the classic "my update never ships" trap.
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
        ],
      },
      ...iconSources,
    ]
  },
};

export default nextConfig;
