import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// GET /sitemap.xml — standards-compliant XML sitemap for search engines
// (http://www.sitemaps.org/protocols/sitemap-protocol.html).
//
// CampusRide's public production domain is FIXED. The site is reached through
// a proxy chain whose internal hop carries a deployment hostname
// (*.fcapp.run) — deriving the domain from request headers would leak that
// internal hostname into the sitemap (the Google Search Console
// "URL not allowed" error). So the public domain is pinned (SITE_URL overrides it) here; only local
// development falls back to the request host.
//
// The homepage is the ONLY public page (single-page app: booking, map and
// sign-in are all part of it; driver/admin views are private, client-side,
// behind the signed session). No URLs are invented.
//
// lastmod = the date the page content last meaningfully changed.
// Bump this constant when the landing page content changes.
const PUBLIC_ORIGIN = process.env.SITE_URL || 'https://rundrive-vx7h.zai-ai.site'
const LASTMOD = '2026-12-11'

function originOf(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? ''
  if (host.startsWith('localhost') || host.startsWith('127.')) {
    return `http://${host}` // local development only
  }
  return PUBLIC_ORIGIN // the public production domain, always
}

export async function GET(req: NextRequest) {
  const origin = originOf(req)
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${origin}/</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`
  return new NextResponse(xml, {
    status: 200,
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      // Never cached at the edge: a stale sitemap outlives fixes (the GSC
      // "URL not allowed" error stuck around because of a 1-hour edge
      // cache). Sitemaps are tiny and cheap to generate per request.
      'cache-control': 'no-store',
    },
  })
}
