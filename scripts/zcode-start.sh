#!/usr/bin/env bash
# ZCode Sites start.sh — CampusRide (Next.js standalone).
# Runs in the foreground on 0.0.0.0:3000. All state lives under $DATA_DIR
# (writable but temporary: lost when the instance is recycled).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"
export DATA_DIR="${DATA_DIR:-$PWD/data}"
mkdir -p "$DATA_DIR"

# ---- Database (SQLite) ----
# First boot: copy the pristine template (schema + verified campus directory,
# zero user accounts). Later boots reuse the live file under $DATA_DIR.
DB_FILE="$DATA_DIR/custom.db"
if [ ! -f "$DB_FILE" ]; then
  cp db-template/custom.db "$DB_FILE"
fi
export DATABASE_URL="file:$DB_FILE"

# ---- Additive schema migration (safe upgrade for existing databases) ----
# Applies column/table additions for deployments whose live database
# predates a feature — WITHOUT touching any existing account, ride or
# payment record. Fresh templates already have everything: no-ops there.
#   User.matricNo      — matriculation-number sign-in (rider accounts)
#   User.isOwner       — Owner & Developer Console access flag
#   Ride.startedAt     — journey departure timestamp (driver Start)
#   Ride.completedAt   — journey completion timestamp (driver Complete)
#   AuditLog table     — administrative access audit trail
node -e '
const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const userCols = await p.$queryRawUnsafe("PRAGMA table_info(\"User\")");
  if (!userCols.some((c) => c.name === "matricNo")) {
    await p.$executeRawUnsafe("ALTER TABLE \"User\" ADD COLUMN \"matricNo\" TEXT");
    await p.$executeRawUnsafe(
      "CREATE UNIQUE INDEX \"User_matricNo_key\" ON \"User\"(\"matricNo\")"
    );
    console.log("[start] added User.matricNo (matriculation sign-in) to the existing database");
  }
  if (!userCols.some((c) => c.name === "isOwner")) {
    await p.$executeRawUnsafe("ALTER TABLE \"User\" ADD COLUMN \"isOwner\" BOOLEAN NOT NULL DEFAULT 0");
    console.log("[start] added User.isOwner (Owner & Developer Console) to the existing database");
  }
  const rideCols = await p.$queryRawUnsafe("PRAGMA table_info(\"Ride\")");
  if (!rideCols.some((c) => c.name === "startedAt")) {
    await p.$executeRawUnsafe("ALTER TABLE \"Ride\" ADD COLUMN \"startedAt\" DATETIME");
    console.log("[start] added Ride.startedAt (journey departure timestamp)");
  }
  if (!rideCols.some((c) => c.name === "completedAt")) {
    await p.$executeRawUnsafe("ALTER TABLE \"Ride\" ADD COLUMN \"completedAt\" DATETIME");
    console.log("[start] added Ride.completedAt (journey completion timestamp)");
  }
  const tables = await p.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type=\"table\" AND name=\"AuditLog\""
  );
  if (!tables.length) {
    await p.$executeRawUnsafe(
      "CREATE TABLE \"AuditLog\" (\"id\" TEXT NOT NULL PRIMARY KEY, \"actorId\" TEXT NOT NULL, \"action\" TEXT NOT NULL, \"detail\" TEXT NOT NULL DEFAULT \x27\x27, \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    );
    await p.$executeRawUnsafe("CREATE INDEX \"AuditLog_createdAt_idx\" ON \"AuditLog\"(\"createdAt\")");
    await p.$executeRawUnsafe("CREATE INDEX \"AuditLog_actorId_idx\" ON \"AuditLog\"(\"actorId\")");
    console.log("[start] created AuditLog table (administrative access audit)");
  }
  // Owner & Developer Console tables (financial ledger, settlements,
  // settings, backups) — additive only, existing records untouched.
  const ledger = await p.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type=\"table\" AND name=\"LedgerEntry\""
  );
  if (!ledger.length) {
    await p.$executeRawUnsafe(
      "CREATE TABLE \"LedgerEntry\" (\"id\" TEXT NOT NULL PRIMARY KEY, \"type\" TEXT NOT NULL, \"paymentId\" TEXT, \"paymentRef\" TEXT, \"driverId\" TEXT, \"amount\" INTEGER NOT NULL, \"reason\" TEXT NOT NULL DEFAULT \x27\x27, \"actorId\" TEXT NOT NULL, \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    );
    await p.$executeRawUnsafe("CREATE INDEX \"LedgerEntry_driverId_idx\" ON \"LedgerEntry\"(\"driverId\")");
    await p.$executeRawUnsafe("CREATE INDEX \"LedgerEntry_paymentId_idx\" ON \"LedgerEntry\"(\"paymentId\")");
    await p.$executeRawUnsafe("CREATE INDEX \"LedgerEntry_createdAt_idx\" ON \"LedgerEntry\"(\"createdAt\")");
    console.log("[start] created LedgerEntry table (auditable financial ledger)");
  }
  const settle = await p.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type=\"table\" AND name=\"Settlement\""
  );
  if (!settle.length) {
    await p.$executeRawUnsafe(
      "CREATE TABLE \"Settlement\" (\"id\" TEXT NOT NULL PRIMARY KEY, \"driverId\" TEXT NOT NULL, \"amount\" INTEGER NOT NULL, \"status\" TEXT NOT NULL DEFAULT \x27pending\x27, \"paymentIds\" TEXT NOT NULL, \"note\" TEXT NOT NULL DEFAULT \x27\x27, \"createdById\" TEXT NOT NULL, \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, \"completedAt\" DATETIME, \"completedById\" TEXT, \"cancelledAt\" DATETIME, \"cancelledById\" TEXT)"
    );
    await p.$executeRawUnsafe("CREATE INDEX \"Settlement_driverId_idx\" ON \"Settlement\"(\"driverId\")");
    await p.$executeRawUnsafe("CREATE INDEX \"Settlement_status_idx\" ON \"Settlement\"(\"status\")");
    console.log("[start] created Settlement table (driver payout batches)");
  }
  const setting = await p.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type=\"table\" AND name=\"Setting\""
  );
  if (!setting.length) {
    await p.$executeRawUnsafe(
      "CREATE TABLE \"Setting\" (\"key\" TEXT NOT NULL PRIMARY KEY, \"value\" TEXT NOT NULL, \"updatedById\" TEXT, \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, \"updatedAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    );
    console.log("[start] created Setting table (platform configuration)");
  }
  const backup = await p.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type=\"table\" AND name=\"Backup\""
  );
  if (!backup.length) {
    await p.$executeRawUnsafe(
      "CREATE TABLE \"Backup\" (\"id\" TEXT NOT NULL PRIMARY KEY, \"createdById\" TEXT NOT NULL, \"sizeBytes\" INTEGER NOT NULL, \"counts\" TEXT NOT NULL, \"data\" TEXT NOT NULL, \"createdAt\" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    );
    await p.$executeRawUnsafe("CREATE INDEX \"Backup_createdAt_idx\" ON \"Backup\"(\"createdAt\")");
    console.log("[start] created Backup table (authorised database snapshots)");
  }
  // Landmark — centralised campus location directory fields (task: clean up
  // and replace the campus location database). Additive only; the directory
  // data migration itself (archiving the legacy 33-entry list and seeding the
  // verified Redeemer\x27s University directory) runs in-app via
  // lib/rundrive/directory.ts syncDirectory(), guarded by the Setting row
  // \x27directory.version\x27. Ride/payment/account records are never touched.
  const lmCols = await p.$queryRawUnsafe("PRAGMA table_info(\"Landmark\")");
  if (!lmCols.some((c) => c.name === "verified")) {
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"aliases\" TEXT NOT NULL DEFAULT \x27[]\x27");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"category\" TEXT NOT NULL DEFAULT \x27other\x27");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"description\" TEXT NOT NULL DEFAULT \x27\x27");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"pickupEligible\" BOOLEAN NOT NULL DEFAULT 1");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"dropoffEligible\" BOOLEAN NOT NULL DEFAULT 1");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"vehicleAccessible\" BOOLEAN NOT NULL DEFAULT 0");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"verified\" BOOLEAN NOT NULL DEFAULT 0");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"archived\" BOOLEAN NOT NULL DEFAULT 0");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"source\" TEXT NOT NULL DEFAULT \x27legacy\x27");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"createdAt\" DATETIME NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'");
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"updatedAt\" DATETIME NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'");
    console.log("[start] added Landmark campus-directory columns (aliases, category, verification, archive)");
  }
  // Landmark.active / Landmark.fareClass — approved destination fare register
  // (standard ₦150 / higher ₦200 per passenger; see lib/rundrive/fees). A row
  // without them defaults to active + standard, then the in-app directory
  // sync (directory.version guard) refreshes the register classifications.
  if (!lmCols.some((c) => c.name === "active")) {
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"active\" BOOLEAN NOT NULL DEFAULT 1");
    console.log("[start] added Landmark.active (bookable destination register)");
  }
  if (!lmCols.some((c) => c.name === "fareClass")) {
    await p.$executeRawUnsafe("ALTER TABLE \"Landmark\" ADD COLUMN \"fareClass\" TEXT NOT NULL DEFAULT \x27standard\x27");
    console.log("[start] added Landmark.fareClass (approved shared-ride fare classification)");
  }
  await p.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
'

# ---- Session signing secret ----
# Generated once per instance and kept in $DATA_DIR. A recycle starts a new
# secret, which only invalidates signed-in sessions (users sign in again);
# accounts and PIN hashes live in the database.
if [ ! -s "$DATA_DIR/.auth_secret" ]; then
  node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))" \
    > "$DATA_DIR/.auth_secret"
fi
export AUTH_SECRET="$(cat "$DATA_DIR/.auth_secret")"

# ---- VAPID keypair for Web Push ----
# Same format as web-push's generateVAPIDKeys(): base64url of the raw
# 65-byte uncompressed P-256 public point and the 32-byte private scalar.
if [ ! -s "$DATA_DIR/.vapid_public" ] || [ ! -s "$DATA_DIR/.vapid_private" ]; then
  node -e '
    const { generateKeyPairSync } = require("crypto");
    const fs = require("fs");
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const jwk = privateKey.export({ type: "jwk", format: "jwk" });
    const pub = Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from(jwk.x, "base64url"),
      Buffer.from(jwk.y, "base64url"),
    ]).toString("base64url");
    fs.writeFileSync(process.argv[1], pub);
    fs.writeFileSync(process.argv[2], jwk.d);
  ' "$DATA_DIR/.vapid_public" "$DATA_DIR/.vapid_private"
fi
export VAPID_PUBLIC_KEY="$(cat "$DATA_DIR/.vapid_public")"
export VAPID_PRIVATE_KEY="$(cat "$DATA_DIR/.vapid_private")"

# ---- Owner & Developer Console code (RD_OWNER_CODE) ----
# Generated once per instance, kept in $DATA_DIR, NEVER exposed to clients.
# The platform owner uses it once to claim owner access for their account
# (constant-time compared in /api/owner/claim). If the platform provides
# RD_OWNER_CODE explicitly, that value wins.
if [ -z "${RD_OWNER_CODE:-}" ]; then
  # 1. A code shipped with the deployment (stage root, never web-served —
  #    only the platform owner can build/deploy the package).
  if [ -s ".owner-code" ]; then
    export RD_OWNER_CODE="$(cat .owner-code)"
    echo "[start] Owner & Developer Console code loaded from the deployment package"
  else
    # 2. Per-instance generated code, kept in $DATA_DIR.
    if [ ! -s "$DATA_DIR/.owner_code" ]; then
      node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))" \
        > "$DATA_DIR/.owner_code"
      echo "[start] generated a new Owner & Developer Console code (stored in \$DATA_DIR/.owner_code)"
    fi
    export RD_OWNER_CODE="$(cat "$DATA_DIR/.owner_code")"
    echo "[start] Owner & Developer Console code loaded (length ${#RD_OWNER_CODE})"
  fi
fi

exec node server.js
