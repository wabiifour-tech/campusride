#!/usr/bin/env bash
# Build the CampusRide stage for ZCode Sites.
# Usage: bash scripts/zcode-build-stage.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "[1/4] Building Next.js standalone..."
npm run build > /dev/null 2>&1 || { echo "build failed"; exit 1; }

echo "[2/4] Assembling stage..."
rm -rf .zcode-site/stage
mkdir -p .zcode-site/stage
cp -r .next/standalone/. .zcode-site/stage/
mkdir -p .zcode-site/stage/db-template
cp db/custom.db .zcode-site/stage/db-template/custom.db
rm -f .zcode-site/stage/.env

# sharp: keep only the glibc x64 builds (cloud is Debian 12)
rm -rf .zcode-site/stage/node_modules/@img/sharp-linuxmusl-x64 \
       .zcode-site/stage/node_modules/@img/sharp-libvips-linuxmusl-x64

# Turbopack creates .next/node_modules/@prisma/client-<hash> as a SYMLINK to
# node_modules/@prisma/client. The zcode-site packer dedupes directories by
# realpath: walking the symlink first marks the real directory as visited, so
# node_modules/@prisma/client is silently DROPPED from the package and the
# cloud fails with "Cannot find module '@prisma/client/runtime/library.js'".
# Fix: replace the symlink with a real copy so both paths ship.
PRISMA_ALIAS=$(find .zcode-site/stage/.next/node_modules/@prisma -maxdepth 1 -mindepth 1 -type l | head -1 || true)
if [ -n "$PRISMA_ALIAS" ]; then
  rm "$PRISMA_ALIAS"
  cp -r .zcode-site/stage/node_modules/@prisma/client "$PRISMA_ALIAS"
fi

# Prune unused wasm query engines (app uses SQLite + library engine)
for dir in .zcode-site/stage/node_modules/@prisma/client/runtime \
           .zcode-site/stage/.next/node_modules/@prisma/client-*/runtime; do
  rm -f "$dir"/query_engine_bg.{postgresql,cockroachdb,sqlserver,mysql,mongodb}.wasm-base64.{js,mjs}
done

cp scripts/zcode-start.sh .zcode-site/stage/start.sh
chmod +x .zcode-site/stage/start.sh

# Owner & Developer Console code: ship the locally persisted code with the
# deployment (stage ROOT — Next standalone only serves public/ + routes, so
# this file is never web-accessible). /api/owner/claim compares against it
# constant-time; the platform owner holds the value.
node scripts/ensure-env.mjs > /dev/null 2>&1 || true
if [ -s db/.owner_code ]; then
  cp db/.owner_code .zcode-site/stage/.owner-code
  echo "[stage] owner code bundled from db/.owner_code"
else
  node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))" \
    > .zcode-site/stage/.owner-code
  echo "[stage] owner code generated fresh (NOT persisted locally — note it or re-deploy with db/.owner_code)"
fi

echo "[3/4] Stage summary:"
du -sh .zcode-site/stage
find .zcode-site/stage -type f | wc -l

echo "[4/4] Done. Now run: node skills/site-deploy/scripts/zcode-site.mjs check .zcode-site/stage"
