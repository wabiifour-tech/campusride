import { PrismaClient } from '@prisma/client'

// Supabase's transaction pooler (port 6543) runs PgBouncer in TRANSACTION
// mode, which does not support the prepared statements Prisma issues by
// default — every other query dies with
//   `prepared statement "sN" does not exist` (SQLSTATE 26000).
// When DATABASE_URL points at the transaction pooler and the operator has
// not configured it explicitly, append the PgBouncer-safe parameters here so
// the app works regardless of how the URL was pasted into the environment.
function withPoolerParams(url: string | undefined): string | undefined {
  if (!url || !url.startsWith('postgres')) return url
  if (!/:6543(\/|\?|$)/.test(url)) return url // direct / session pooler: fine as-is
  if (/[?&]pgbouncer=/.test(url)) return url // already configured explicitly
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}pgbouncer=true&connection_limit=1&sslmode=require`
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ['query'],
    datasourceUrl: withPoolerParams(process.env.DATABASE_URL),
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db