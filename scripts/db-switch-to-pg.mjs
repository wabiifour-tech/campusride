// Rewrites prisma/schema.prisma in place for a Postgres deployment (Vercel
// + Neon/Supabase). Used only at build time by scripts/vercel-build.sh;
// the committed schema stays SQLite so local dev and ZCode Sites keep
// working unchanged. The models are identical across providers — only the
// datasource provider and the engine binary targets differ.
//
// Run: node scripts/db-switch-to-pg.mjs
import { readFileSync, writeFileSync } from 'fs'

const p = 'prisma/schema.prisma'
let s = readFileSync(p, 'utf8')

if (!s.includes('provider = "sqlite"')) {
  if (s.includes('provider = "postgres"')) {
    console.log('[pg] schema already postgres — nothing to do')
    process.exit(0)
  }
  console.error('[pg] unexpected schema: no sqlite provider found')
  process.exit(1)
}

s = s.replace('provider = "sqlite"', 'provider = "postgres"')

// binaryTargets: native (build machine) + debian (ZCode sandbox) +
// rhel-openssl-3.0.x (Vercel's Amazon Linux 2 runtime).
const targets =
  'binaryTargets = ["native", "debian-openssl-3.0.x", "rhel-openssl-3.0.x"]'
if (/^\s*binaryTargets\s*=.*$/m.test(s)) {
  s = s.replace(/^\s*binaryTargets\s*=.*$/m, '  ' + targets)
} else {
  s = s.replace(
    'provider = "prisma-client-js"',
    'provider = "prisma-client-js"\n  ' + targets
  )
}

writeFileSync(p, s)
console.log('[pg] schema switched to postgres with Vercel binary targets')
