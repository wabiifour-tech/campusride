// Creates db/custom.db from the Prisma schema (empty database — the campus
// directory seeds itself in-app on the first request). Needed after a fresh
// clone before running the ZCode Sites build (scripts/zcode-build-stage.sh
// bundles db/custom.db) or starting local dev.
// Run: npm run db:bootstrap
import { execSync } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import { join, resolve } from 'path'
import { fileURLToPath } from 'url'

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
mkdirSync(join(ROOT, 'db'), { recursive: true })
const DB = join(ROOT, 'db/custom.db')
if (existsSync(DB)) {
  console.log('[bootstrap] db/custom.db already exists — leaving it untouched')
  process.exit(0)
}
// Force the target with an absolute file: URL — a relative one in .env
// would be resolved against prisma/ by the CLI, not the project root.
execSync('npx prisma db push --skip-generate', {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: `file:${DB}` },
})
console.log('[bootstrap] created db/custom.db (schema only, zero rows)')
