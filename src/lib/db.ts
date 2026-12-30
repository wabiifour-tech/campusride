import { PrismaClient } from '@prisma/client'

// Supabase's transaction pooler (port 6543) runs PgBouncer in TRANSACTION
// mode, which does not support the prepared statements Prisma issues by
// default — every other query dies with
//   `prepared statement "sN" does not exist` (SQLSTATE 26000).
//
// A Vercel lambda serves MANY CONCURRENT requests from the same instance
// sharing ONE Prisma client. connection_limit=1 serialises every request
// behind a single pooled connection — the heavy /api/state poll then starves
// the pool and callers die with
//   "Timed out fetching a new connection from the connection pool"
// (default pool_timeout is only 10s). Supabase's transaction pooler accepts
// hundreds of client connections, so a small per-lambda pool is safe:
//   - pgbouncer=true      → disable prepared statements (required, see above)
//   - connection_limit=5  → concurrency inside a warm lambda
//   - pool_timeout=30     → survive slow queries without 500s
//   - sslmode=require     → TLS to Supabase
function withPoolerParams(url: string | undefined): string | undefined {
  if (!url || !url.startsWith('postgres')) return url
  if (!/:6543(\/|\?|$)/.test(url)) return url // direct / session pooler: fine as-is
  const required: Record<string, string> = {
    pgbouncer: 'true',
    connection_limit: '5',
    pool_timeout: '30',
    sslmode: 'require',
  }
  let out = url
  for (const [k, v] of Object.entries(required)) {
    if (!new RegExp(`[?&]${k}=`).test(out)) {
      out += (out.includes('?') ? '&' : '?') + `${k}=${v}`
    }
  }
  return out
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // 'query' logging serialises every statement to stdout — measurably
    // slower per request and extremely noisy for a route like /api/state
    // that issues dozens of queries. Production logs errors only.
    log: process.env.NODE_ENV === 'production' ? ['error'] : ['query', 'error', 'warn'],
    datasourceUrl: withPoolerParams(process.env.DATABASE_URL),
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
