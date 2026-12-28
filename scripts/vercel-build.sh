#!/usr/bin/env bash
# Vercel build command (see vercel.json).
#
# Vercel's serverless filesystem is ephemeral, so a real deployment needs a
# hosted Postgres (Neon / Supabase / any DATABASE_URL). When DATABASE_URL is
# a postgres URL this script:
#   1. switches the Prisma provider to postgres (engines for Vercel's
#      Amazon Linux runtime),
#   2. generates the client,
#   3. pushes the schema to the database (first deploy creates the tables;
#      the campus directory seeds itself in-app on first request), and
#   4. runs the Next.js build.
# Without a Postgres URL it builds with SQLite and warns loudly that data
# will not persist — useful for previews only.
set -euo pipefail

cd "$(dirname "$0")/.."

# Diagnostics: show a MASKED view of the effective DATABASE_URL (password
# redacted) so build logs make connection misconfiguration obvious.
mask_url() {
  local u="${1:-}"
  if [[ "$u" =~ ^postgres(ql)?://([^:]+):([^@]+)@([^/?]+) ]]; then
    echo "postgres://${BASH_REMATCH[2]}:***@${BASH_REMATCH[4]}"
  else
    echo "<not set or not a postgres URL: ${u:0:12}...>"
  fi
}
echo "[vercel] DATABASE_URL = $(mask_url "${DATABASE_URL:-}")"

if [[ "${DATABASE_URL:-}" =~ ^postgres(ql)?:// ]]; then
  echo "[vercel] Postgres DATABASE_URL detected — switching Prisma to postgres"
  node scripts/db-switch-to-pg.mjs
  npx prisma generate
  echo "[vercel] pushing schema to the database (idempotent; first run creates the tables)"
  if ! npx prisma db push --skip-generate; then
    echo "[vercel] --------------------------------------------------------------"
    echo "[vercel]  WARNING: prisma db push FAILED (see the error above)."
    echo "[vercel]  Continuing the build so the deployment diagnostic messages"
    echo "[vercel]  can surface the real runtime error. If the schema is already"
    echo "[vercel]  deployed this build will still work at runtime."
    echo "[vercel] --------------------------------------------------------------"
  fi
else
  echo "[vercel] ------------------------------------------------------------------"
  echo "[vercel]  WARNING: DATABASE_URL is not a Postgres URL."
  echo "[vercel]  Building with SQLite. On Vercel the filesystem is EPHEMERAL:"
  echo "[vercel]  every account, ride and payment is LOST between invocations."
  echo "[vercel]  Set DATABASE_URL to a hosted Postgres (Neon/Supabase) in the"
  echo "[vercel]  Vercel project settings for a real deployment. Preview only."
  echo "[vercel] ------------------------------------------------------------------"
  npx prisma generate
fi

echo "[vercel] building Next.js"
npx next build
