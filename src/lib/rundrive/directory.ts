// ============================================================================
// Server-side synchronisation of the ONE centralised campus location directory.
//
// syncDirectory() is idempotent and version-guarded (Setting 'directory.version'):
//  - fresh database          → seeds the full standard directory;
//  - legacy database (v1/v2) → archives the legacy landmark rows (never
//                              deletes them — historical ride labels keep
//                              resolving) and installs the approved register;
//  - already-migrated (v3)   → no-op.
//
// v3 = the university-approved DESTINATION FARE REGISTER: 59 standard + 22
// higher-fare ACTIVE destinations, plus removed/retired entries. The v3 sync
// force-refreshes every register row (names, aliases, fare classification,
// active status) because the register is authoritative — with ONE protection:
// coordinates an administrator verified on the ground are never downgraded
// back to the placeholder centroid.
//
// Rides, passengers, payments, users and drivers are NEVER touched.
// ============================================================================
import { db } from '@/lib/db'
import {
  DIRECTORY,
  DIRECTORY_VERSION,
  LEGACY_OBSOLETE,
  LEGACY_SUPERSEDED_BY,
  REMOVED_DESTINATIONS,
  REGISTER_COUNTS,
  type DirectoryEntry,
} from './locations'

export type DirectoryStats = {
  total: number
  active: number
  verified: number
  awaitingVerification: number
  archived: number
  standard: number
  higher: number
  inactive: number
}

let lastStats: DirectoryStats | null = null

export function getDirectoryStats(): DirectoryStats {
  return (
    lastStats ?? {
      total: 0,
      active: 0,
      verified: 0,
      awaitingVerification: 0,
      archived: 0,
      standard: 0,
      higher: 0,
      inactive: 0,
    }
  )
}

const toRow = (e: DirectoryEntry) => ({
  id: e.id,
  name: e.name,
  lat: e.lat,
  lng: e.lng,
  aliases: JSON.stringify(e.aliases),
  category: e.category,
  description: e.description,
  pickupEligible: e.pickupEligible,
  dropoffEligible: e.dropoffEligible,
  vehicleAccessible: e.vehicleAccessible,
  verified: e.verified,
  active: e.active,
  archived: false,
  fareClass: e.fareClass,
  source: 'register',
})

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

const parseAliases = (raw: string): string[] => {
  try {
    const a = JSON.parse(raw || '[]')
    return Array.isArray(a) ? a.map(String) : []
  } catch {
    return []
  }
}

// A row matches a REMOVED destination when its official name OR one of its
// aliases is the removed name (case/space-insensitive).
const matchesRemoved = (row: { name: string; aliases: string }): boolean => {
  const aliases = parseAliases(row.aliases).map(norm)
  const names = [row.name, ...aliases].map(norm)
  return REMOVED_DESTINATIONS.some((r) => names.includes(norm(r)))
}

// Run once per server process; re-runs after a directory change bump.
export async function syncDirectory(force = false): Promise<void> {
  const setting = await db.setting.findUnique({ where: { key: 'directory.version' } })
  if (!force && setting && Number(setting.value) >= DIRECTORY_VERSION) {
    await refreshStats()
    return
  }

  // FIRST migration (no version recorded yet): every pre-existing landmark
  // row is a legacy v1 entry by definition — tag it so the upsert below
  // refreshes it. Rows created by administrators can only exist AFTER a
  // version was recorded; admin work is protected from later syncs below.
  const firstRun = !setting
  if (firstRun) {
    await db.landmark.updateMany({ data: { source: 'legacy' } })
  }

  // 1. Insert / refresh the approved register entries (id-stable upserts).
  //    On a version bump the register is AUTHORITATIVE: name, aliases,
  //    category, fare classification, eligibility and active status are all
  //    re-applied. The single exception: coordinates an administrator
  //    verified on the ground are never downgraded to the placeholder.
  for (const e of DIRECTORY) {
    const existing = await db.landmark.findUnique({ where: { id: e.id } })
    if (!existing) {
      await db.landmark.create({ data: toRow(e) })
      continue
    }
    const keepSurveyed =
      existing.verified &&
      existing.source === 'admin' &&
      !e.verified // admin pinned better coordinates than the register has
    await db.landmark.update({
      where: { id: e.id },
      data: {
        ...toRow(e),
        ...(keepSurveyed ? { lat: existing.lat, lng: existing.lng, verified: true } : {}),
      },
    })
  }

  // 2. Archive rows that are NOT part of the directory (legacy v1 list,
  //    renamed-away entries) — preserved for history, never deleted.
  const dirIds = new Set(DIRECTORY.map((e) => e.id))
  const strayRows = await db.landmark.findMany({ where: { archived: false } })
  for (const row of strayRows) {
    if (dirIds.has(row.id)) continue
    const supersededBy = LEGACY_SUPERSEDED_BY[row.name]
    const obsolete = LEGACY_OBSOLETE.includes(row.name)
    const removed = matchesRemoved(row)
    await db.landmark.update({
      where: { id: row.id },
      data: {
        archived: true,
        active: false,
        // Retired by instruction (Admus / CarePlace) or superseded/obsolete.
        description: removed
          ? 'Retired (removed from the active destination register by instruction). Historical bookings keep their original labels.'
          : obsolete
            ? 'Archived (obsolete): vague name with no single physical referent — replaced by the standard faculty and building entries.'
            : supersededBy
              ? `Archived (superseded): same physical location as "${DIRECTORY.find((d) => d.id === supersededBy)?.name ?? supersededBy}" — bookable under that official name.`
              : 'Archived (legacy entry).',
      },
    })
  }

  // 3. Removed destinations (Admus Concepts Hotel & Suites, CarePlace): any
  //    surviving row under those names is retired — archived AND inactive,
  //    never deleted. (Rows sharing a directory id were already handled in
  //    step 1; this catches admin-created rows under other ids.)
  const allRows = await db.landmark.findMany({ where: { archived: false } })
  for (const row of allRows) {
    if (dirIds.has(row.id)) continue
    if (matchesRemoved(row)) {
      await db.landmark.update({
        where: { id: row.id },
        data: {
          archived: true,
          active: false,
          description: 'Retired (removed from the active destination register by instruction).',
        },
      })
    }
  }

  // 4. Record the directory version.
  await db.setting.upsert({
    where: { key: 'directory.version' },
    create: { key: 'directory.version', value: String(DIRECTORY_VERSION), updatedById: null },
    update: { value: String(DIRECTORY_VERSION) },
  })

  await refreshStats()
}

async function refreshStats(): Promise<void> {
  const [total, active, verified, awaiting, archived, standard, higher, inactive] =
    await Promise.all([
      db.landmark.count(),
      db.landmark.count({ where: { archived: false, active: true } }),
      db.landmark.count({ where: { archived: false, active: true, verified: true } }),
      db.landmark.count({ where: { archived: false, active: true, verified: false } }),
      db.landmark.count({ where: { archived: true } }),
      db.landmark.count({ where: { archived: false, active: true, fareClass: 'standard' } }),
      db.landmark.count({ where: { archived: false, active: true, fareClass: 'higher' } }),
      db.landmark.count({ where: { archived: false, active: false } }),
    ])
  lastStats = {
    total,
    active,
    verified,
    awaitingVerification: awaiting,
    archived,
    standard,
    higher,
    inactive,
  }
}

// The ACTIVE booking directory: one centralised list for BOTH pickup and
// destination selectors — every bookable, university-approved destination.
// Archived and inactive (out-of-register) locations never appear here.
export async function activeDirectory() {
  return db.landmark.findMany({
    where: { archived: false, active: true },
    orderBy: { name: 'asc' },
  })
}

// Resolve a user-supplied label (official name OR any searchable alias) to an
// ACTIVE directory location. Case/space-insensitive.
export async function resolveLocation(label: string) {
  const rows = await activeDirectory()
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
  const target = norm(label)
  return (
    rows.find((r) => norm(r.name) === target) ??
    rows.find((r) => {
      let aliases: string[] = []
      try {
        aliases = JSON.parse(r.aliases)
      } catch {
        aliases = []
      }
      return aliases.some((a) => norm(a) === target)
    }) ??
    null
  )
}

// Sanity check used by the test suite: the register totals must always be
// 59 standard + 22 higher = 81 active.
export const EXPECTED_REGISTER_COUNTS = {
  standard: 59,
  higher: 22,
  total: 81,
  directoryStandard: REGISTER_COUNTS.standard,
  directoryHigher: REGISTER_COUNTS.higher,
}
