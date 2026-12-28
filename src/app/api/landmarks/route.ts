import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { slug } from '@/lib/rundrive/geo'
import { syncDirectory, activeDirectory } from '@/lib/rundrive/directory'
import {
  CATEGORIES,
  REMOVED_DESTINATIONS,
  type DirectoryCategory,
} from '@/lib/rundrive/locations'

export const dynamic = 'force-dynamic'

type LandmarkRow = {
  id: string
  name: string
  lat: number
  lng: number
  aliases: string
  category: string
  description: string
  pickupEligible: boolean
  dropoffEligible: boolean
  vehicleAccessible: boolean
  verified: boolean
  active: boolean
  archived: boolean
  fareClass: string
  source: string
  updatedAt: Date
}

const parseAliases = (raw: unknown): string[] => {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((a) => String(a).trim()).filter(Boolean).map((a) => a.slice(0, 80)))].slice(0, 12)
  }
  if (typeof raw === 'string') {
    return parseAliases(raw.split(','))
  }
  return []
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

// Names removed from the active directory by instruction (Admus Concepts
// Hotel & Suites, CarePlace): they can never be re-created or re-activated.
const isRemovedName = (name: string, aliases: string[] = []) =>
  REMOVED_DESTINATIONS.some(
    (r) => norm(r) === norm(name) || aliases.some((a) => norm(a) === norm(r))
  )

const toDTO = (l: LandmarkRow) => ({
  id: l.id,
  name: l.name,
  lat: l.lat,
  lng: l.lng,
  aliases: JSON.parse(l.aliases || '[]') as string[],
  category: l.category,
  categoryLabel: CATEGORIES.find((c) => c.key === l.category)?.label ?? 'Other campus facilities',
  description: l.description,
  pickupEligible: l.pickupEligible,
  dropoffEligible: l.dropoffEligible,
  vehicleAccessible: l.vehicleAccessible,
  verified: l.verified,
  active: l.active,
  archived: l.archived,
  fareClass: l.fareClass === 'higher' ? 'higher' : 'standard',
  source: l.source,
})

// GET /api/landmarks — the ONE centralised campus directory.
//
// Public (no sign-in): ACTIVE register destinations only — exactly the set
// the pickup and destination selectors offer, each carrying its approved
// fare classification. Out-of-register (inactive) and archived locations
// never reach the booking options.
// Signed-in administrators additionally get the full management view
// (including inactive + archived entries and directory statistics).
export async function GET() {
  try {
    await syncDirectory()
    const active = await activeDirectory()
    const session = await getSession()
    if (session && (session.user.isAdmin || session.user.isOwner)) {
      const all = await db.landmark.findMany({ orderBy: [{ archived: 'asc' }, { name: 'asc' }] })
      return NextResponse.json({
        locations: all.map(toDTO),
      stats: {
        total: all.length,
        active: all.filter((l) => !l.archived && l.active).length,
        verified: all.filter((l) => !l.archived && l.active && l.verified).length,
        awaitingVerification: all.filter((l) => !l.archived && l.active && !l.verified).length,
        archived: all.filter((l) => l.archived).length,
        standard: all.filter((l) => !l.archived && l.active && l.fareClass !== 'higher').length,
        higher: all.filter((l) => !l.archived && l.active && l.fareClass === 'higher').length,
        inactive: all.filter((l) => !l.archived && !l.active).length,
      },
    })
    }
    return NextResponse.json({ locations: active.map(toDTO) })
  } catch (e) {
    return NextResponse.json(
      { error: 'landmarks failed: ' + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    )
  }
}

// POST /api/landmarks — ADMINISTRATOR location management (task §8).
// Actions:
//   create  { name, category, description?, aliases?, lat?, lng?, fareClass?,
//             pickupEligible?, dropoffEligible?, vehicleAccessible?, verified? }
//   update  { id, ...editable fields incl. fareClass }   (the location ID never changes)
//   pin     { id, lat, lng }             on-the-ground GPS verification
//   verify  { id, lat?, lng? }           approve (optionally re-coordinate)
//   activate { id } / deactivate { id }  active/inactive status (booking options)
//   archive { id }                        retire (record kept forever)
//   merge   { sourceId, targetId }       confirmed duplicate → alias of target
// Every action is audit-logged; nothing is ever deleted. Drivers and riders
// can never modify destinations or fares — this route is administrators-only.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin && !session.user.isOwner) {
    return NextResponse.json({ error: 'only administrators can manage the campus directory' }, { status: 403 })
  }
  try {
    const b = await req.json()
    const action = String(b.action ?? 'pin')
    const audit = (detail: string) =>
      db.auditLog.create({
        data: {
          actorId: session.user.id,
          action: 'location-manage',
          detail: `${action}: ${detail}`,
        },
      })

    if (action === 'create') {
      const name = String(b.name ?? '').trim().slice(0, 80)
      if (!name) return NextResponse.json({ error: 'name required' }, { status: 400 })
      const newAliases = parseAliases(b.aliases)
      if (isRemovedName(name, newAliases)) {
        return NextResponse.json(
          { error: 'this location was removed from the campus destination register and cannot be re-added' },
          { status: 403 }
        )
      }
      let id = slug(name)
      if (await db.landmark.findUnique({ where: { id } })) {
        return NextResponse.json({ error: 'a location with a similar name already exists' }, { status: 409 })
      }
      const category = (CATEGORIES.find((c) => c.key === b.category)?.key ?? 'other') as DirectoryCategory
      const hasCoords =
        typeof b.lat === 'number' && typeof b.lng === 'number' && isFinite(b.lat) && isFinite(b.lng)
      // A new location starts UNVERIFIED unless the administrator supplies
      // surveyed coordinates — unverified rows carry the documented
      // placeholder position, never invented coordinates.
      const verified = b.verified === true && hasCoords
      // Active (bookable, fare-bearing) only when the admin verifies it with
      // coordinates; otherwise it waits out of the booking options.
      const row = await db.landmark.create({
        data: {
          id,
          name,
          category,
          description: String(b.description ?? '').slice(0, 300),
          aliases: JSON.stringify(newAliases),
          lat: hasCoords ? b.lat : 7.68,
          lng: hasCoords ? b.lng : 4.4579,
          pickupEligible: b.pickupEligible !== false,
          dropoffEligible: b.dropoffEligible !== false,
          vehicleAccessible: b.vehicleAccessible === true && verified,
          verified,
          active: verified,
          fareClass: b.fareClass === 'higher' ? 'higher' : 'standard',
          archived: false,
          source: 'admin',
        },
      })
      await audit(
        `created "${name}" (${category}, ${row.fareClass === 'higher' ? 'higher-fare ₦200' : 'standard ₦150'})${verified ? ' — verified & active' : ' — awaiting verification'}`
      )
      await emitUpdate()
      return NextResponse.json({ ok: true, location: toDTO(row) })
    }

    if (action === 'update' || action === 'pin' || action === 'verify') {
      const id = String(b.id ?? '')
      const row = await db.landmark.findUnique({ where: { id } })
      if (!row) return NextResponse.json({ error: 'location not found' }, { status: 404 })

      const data: Record<string, unknown> = { source: 'admin' }
      if (action === 'update') {
        if (b.name != null) {
          const name = String(b.name).trim().slice(0, 80)
          if (!name) return NextResponse.json({ error: 'name required' }, { status: 400 })
          if (isRemovedName(name)) {
            return NextResponse.json(
              { error: 'this location was removed from the campus destination register and cannot be re-added' },
              { status: 403 }
            )
          }
          data.name = name
        }
        // Fare classification — administrators only. Changing it changes the
        // register fare for NEW bookings; confirmed bookings keep their fare
        // snapshot (ride/passenger/payment rows are never rewritten).
        if (b.fareClass != null) {
          data.fareClass = b.fareClass === 'higher' ? 'higher' : 'standard'
        }
        if (b.category != null) {
          data.category = CATEGORIES.find((c) => c.key === b.category)?.key ?? 'other'
        }
        if (b.description != null) data.description = String(b.description).slice(0, 300)
        if (b.aliases != null) data.aliases = JSON.stringify(parseAliases(b.aliases))
        if (b.pickupEligible != null) data.pickupEligible = b.pickupEligible === true
        if (b.dropoffEligible != null) data.dropoffEligible = b.dropoffEligible === true
        if (b.vehicleAccessible != null) data.vehicleAccessible = b.vehicleAccessible === true
        if (typeof b.lat === 'number' && typeof b.lng === 'number' && isFinite(b.lat) && isFinite(b.lng)) {
          data.lat = b.lat
          data.lng = b.lng
        }
      }
      if ((action === 'pin' || action === 'verify') && typeof b.lat === 'number' && typeof b.lng === 'number' && isFinite(b.lat) && isFinite(b.lng)) {
        data.lat = b.lat
        data.lng = b.lng
      }
      if (action === 'pin' || action === 'verify') {
        // Approving requires real coordinates: a pin (on-the-ground GPS) or
        // surveyed values. Verification without coordinates is refused.
        if (data.lat == null) {
          return NextResponse.json(
            { error: 'verification requires coordinates — pin the location on the ground or enter surveyed latitude/longitude' },
            { status: 400 }
          )
        }
        data.verified = true
        if (row.vehicleAccessible !== true && b.vehicleAccessible == null) {
          // keep as-is: accessibility is configured explicitly by the admin
        }
      }
      const updated = await db.landmark.update({ where: { id }, data })
      await audit(
        `${action === 'pin' ? 'pinned' : action === 'verify' ? 'verified' : 'updated'} "${updated.name}"${
          data.lat != null ? ` @ ${(data.lat as number).toFixed(5)},${(data.lng as number).toFixed(5)}` : ''
        }`
      )
      await emitUpdate()
      return NextResponse.json({ ok: true, location: toDTO(updated) })
    }

    if (action === 'archive' || action === 'activate' || action === 'deactivate') {
      const id = String(b.id ?? '')
      const row = await db.landmark.findUnique({ where: { id } })
      if (!row) return NextResponse.json({ error: 'location not found' }, { status: 404 })
      if (action === 'activate' && isRemovedName(row.name, JSON.parse(row.aliases || '[]'))) {
        return NextResponse.json(
          { error: 'this location was removed from the campus destination register and cannot be re-activated' },
          { status: 403 }
        )
      }
      const updated = await db.landmark.update({
        where: { id },
        data:
          action === 'archive'
            ? { archived: true, active: false }
            : action === 'deactivate'
              ? { active: false }
              : { active: true, archived: false },
      })
      await audit(
        action === 'archive'
          ? `archived "${updated.name}"`
          : action === 'deactivate'
            ? `deactivated "${updated.name}" (removed from booking options — record kept)`
            : `activated "${updated.name}"`
      )
      await emitUpdate()
      return NextResponse.json({ ok: true, location: toDTO(updated) })
    }

    if (action === 'merge') {
      // Confirmed duplicate: the SOURCE entry is archived (never deleted) and
      // its name/aliases become searchable aliases of the TARGET, so every
      // historical reference still resolves to the surviving building.
      const sourceId = String(b.sourceId ?? '')
      const targetId = String(b.targetId ?? '')
      if (!sourceId || !targetId) return NextResponse.json({ error: 'sourceId and targetId required' }, { status: 400 })
      if (sourceId === targetId) {
        return NextResponse.json({ error: 'cannot merge a location into itself' }, { status: 400 })
      }
      const source = await db.landmark.findUnique({ where: { id: sourceId } })
      const target = await db.landmark.findUnique({ where: { id: targetId } })
      if (!source || !target) return NextResponse.json({ error: 'location not found' }, { status: 404 })
      if (source.archived) {
        return NextResponse.json({ error: 'source is already archived' }, { status: 409 })
      }
      const mergedAliases = [
        ...new Set([
          ...JSON.parse(target.aliases || '[]') as string[],
          source.name,
          ...JSON.parse(source.aliases || '[]') as string[],
        ]),
      ].slice(0, 24)
      await db.landmark.update({
        where: { id: targetId },
        data: { aliases: JSON.stringify(mergedAliases), source: 'admin' },
      })
      await db.landmark.update({
        where: { id: sourceId },
        data: {
          archived: true,
          description: `Merged into "${target.name}" — same physical location. Retained for historical references.`,
        },
      })
      await audit(`merged "${source.name}" into "${target.name}" (aliases preserved)`)
      await emitUpdate()
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'unknown action' }, { status: 400 })
  } catch {
    return NextResponse.json({ error: 'failed to update the campus directory' }, { status: 500 })
  }
}
