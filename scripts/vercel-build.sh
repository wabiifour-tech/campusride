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
  if [[ "$u" =~ ^postgres(ql)?://([^:]+):([^@]+)@([^/?]+)(.*)$ ]]; then
    # Show host:port plus the NAMES of any query params (values redacted)
    local tail="${BASH_REMATCH[5]}"
    local params=""
    if [[ -n "${tail}" ]]; then
      params=$(echo "$tail" | sed -E 's/=[^&?]*/=***/g; s/\?/ /')
    fi
    echo "postgres://${BASH_REMATCH[2]}:***@${BASH_REMATCH[4]}${params}"
  else
    echo "<not set or not a postgres URL: ${u:0:12}...>"
  fi
}
echo "[vercel] DATABASE_URL = $(mask_url "${DATABASE_URL:-}")"

if [[ "${DATABASE_URL:-}" =~ ^postgres(ql)?:// ]]; then
  echo "[vercel] Postgres DATABASE_URL detected — switching Prisma to postgres"
  node scripts/db-switch-to-pg.mjs
  npx prisma generate
  # Supabase transaction pooler (port 6543) runs PgBouncer in TRANSACTION
  # mode, which does not support the DDL that prisma db push issues. But the
  # SESSION pooler on port 5432 shares the SAME credentials and host — it is
  # only a different port. Rewrite the URL and push through that instead,
  # so the production schema stays in sync with every deploy instead of
  # silently drifting (a drifted schema 500s the whole app).
  #
  # The push is additive-safe by construction: prisma db push aborts on any
  # destructive change unless --accept-data-loss is passed (never here), so
  # the worst case is a failed push + warning, never data loss.
  push_schema() {
    local url="$1"
    local label="$2"
    echo "[vercel] pushing schema to the database via ${label} (idempotent; first run creates the tables)"
    echo "[vercel] url = $(mask_url "${url}")"
    if ! timeout 240 env DATABASE_URL="${url}" npx prisma db push --skip-generate; then
      echo "[vercel] ------------------------------------------------------------"
      echo "[vercel]  WARNING: prisma db push FAILED or TIMED OUT (240s)."
      echo "[vercel]  Continuing the build — if the schema is already deployed"
      echo "[vercel]  this deployment will still work at runtime. If the schema"
      echo "[vercel]  is BEHIND the code, runtime queries will 500 until the"
      echo "[vercel]  next successful push. Re-run this deploy to retry."
      echo "[vercel] ------------------------------------------------------------"
    fi
  }

  if [[ "$DATABASE_URL" =~ :6543/ ]] || [[ "$DATABASE_URL" =~ :6543\? ]] || [[ "$DATABASE_URL" =~ :6543$ ]]; then
    echo "[vercel] Transaction pooler (port 6543) detected — rewriting to the session pooler (port 5432) for schema push."
    SESSION_URL=$(node -e '
      const u = new URL(process.env.DATABASE_URL)
      if (u.port === "6543") {
        u.port = "5432"
        // pooler-only params are wrong for a session-mode DDL connection
        u.searchParams.delete("pgbouncer")
        u.searchParams.delete("connection_limit")
        u.searchParams.delete("pool_timeout")
        if (!u.searchParams.has("sslmode")) u.searchParams.set("sslmode", "require")
      }
      process.stdout.write(u.toString())
    ')
    push_schema "$SESSION_URL" "session pooler (5432)"
  else
    push_schema "$DATABASE_URL" "direct URL"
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
