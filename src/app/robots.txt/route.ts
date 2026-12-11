import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// GET /robots.txt — crawler directives + sitemap reference.
// Same rules as before (all major crawlers allowed, API endpoints
// disallowed for generic agents). The Sitemap: line is pinned to the
// PUBLIC production domain — the proxy chain's internal deployment
// hostname (*.fcapp.run) must never appear here. Only local development
// falls back to the request host.
const PUBLIC_ORIGIN = process.env.SITE_URL || 'https://rundrive-vx7h.zai-ai.site'

function originOf(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? ''
  if (host.startsWith('localhost') || host.startsWith('127.')) {
    return `http://${host}` // local development only
  }
  return PUBLIC_ORIGIN // the public production domain, always
}

export async function GET(req: NextRequest) {
  const origin = originOf(req)
  const body = `User-agent: Googlebot
Allow: /

User-agent: Bingbot
Allow: /

User-agent: Twitterbot
Allow: /

User-agent: facebookexternalhit
Allow: /

User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${origin}/sitemap.xml
`
  return new NextResponse(body, {
    status: 200,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      // Never cached at the edge (same reasoning as the sitemap route).
      'cache-control': 'no-store',
    },
  })
}
