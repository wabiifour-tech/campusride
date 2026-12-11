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
    return [
      {
        source: "/api/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
};

export default nextConfig;
