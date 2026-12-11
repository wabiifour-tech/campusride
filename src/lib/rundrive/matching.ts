// Server-side shared-trip matching. Decides whether a new passenger may JOIN
// an existing accepted shared trip, using geographical coordinates (never
// just location names) plus a route-detour estimate.
//
// Rules (spec §2/§3):
//  - same destination label always matches;
//  - otherwise the joiner's destination must be within DEST_RADIUS_M of
//    EVERY existing passenger's destination (keeps the group coherent, never
//    matches opposite/unrelated directions);
//  - the joiner's pickup must be compatible with the planned route: within
//    PICKUP_RADIUS_M of the anchor pickup OR within ROUTE_CORRIDOR_M of the
//    anchor pickup→destination line;
//  - the estimated additional travel distance (detour) must stay within
//    MAX_DETOUR_M and MAX_DETOUR_RATIO of the base route.
import { km } from './geo'
import type { Passenger, Ride } from '@prisma/client'

export const DEST_RADIUS_M = 350
export const PICKUP_RADIUS_M = 600
export const ROUTE_CORRIDOR_M = 350
export const MAX_DETOUR_M = 900
export const MAX_DETOUR_RATIO = 0.45
// A shared trip older than this is no longer offered for joining.
export const JOIN_WINDOW_MS = 30 * 60 * 1000

type LL = { lat: number; lng: number } | null

const meters = (a: LL, b: LL): number | null => {
  const k = km(a as never, b as never)
  return k == null ? null : k * 1000
}

// Perpendicular distance from point p to the segment a→b (metres), or the
// distance to the nearest endpoint when the projection falls outside.
function distToSegment(p: LL, a: LL, b: LL): number | null {
  if (!p || !a || !b) return null
  // Equirectangular projection around p — small-campus scale, so this is
  // accurate enough and avoids heavy trigonometry.
  const r = Math.PI / 180
  const cos = Math.cos(p.lat * r)
  const px = (p.lng - a.lng) * cos
  const py = p.lat - a.lat
  const bx = (b.lng - a.lng) * cos
  const by = b.lat - a.lat
  const len2 = bx * bx + by * by
  let t = len2 > 0 ? (px * bx + py * by) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  const dx = px - t * bx
  const dy = py - t * by
  // ~111 km per degree: convert degree-space distance to metres.
  return Math.sqrt(dx * dx + dy * dy) * 111000
}

export type MatchInput = {
  ride: Ride
  passengers: Pick<Passenger, 'fromLat' | 'fromLng' | 'toLat' | 'toLng' | 'toLabel' | 'fromLabel' | 'status'>[]
  from: { label: string; lat: number | null; lng: number | null }
  to: { label: string; lat: number | null; lng: number | null }
}

export type MatchResult = { ok: true; detourM: number | null } | { ok: false; reason: string }

export function sharedTripCompatible(input: MatchInput): MatchResult {
  const { ride, passengers, from, to } = input
  const anchorFrom: LL =
    ride.fromLat != null && ride.fromLng != null ? { lat: ride.fromLat, lng: ride.fromLng } : null
  const anchorTo: LL =
    ride.toLat != null && ride.toLng != null ? { lat: ride.toLat, lng: ride.toLng } : null
  const myFrom: LL = from.lat != null && from.lng != null ? { lat: from.lat, lng: from.lng } : null
  const myTo: LL = to.lat != null && to.lng != null ? { lat: to.lat, lng: to.lng } : null

  // Destination compatibility: same label always matches; otherwise the
  // joiner's destination must be within DEST_RADIUS_M of EVERY existing
  // passenger's destination (and of the trip's anchor destination).
  const dests: { label: string; pos: LL }[] = passengers
    .filter((p) => p.status !== 'cancelled' && p.status !== 'expired')
    .map((p) => ({
      label: p.toLabel,
      pos: p.toLat != null && p.toLng != null ? { lat: p.toLat, lng: p.toLng } : null,
    }))
  if (ride.toLabel) dests.push({ label: ride.toLabel, pos: anchorTo })

  for (const d of dests) {
    if (d.label === to.label) continue // exact same named destination
    const dist = meters(myTo, d.pos)
    if (dist == null) return { ok: false, reason: 'destination coordinates unavailable' }
    if (dist > DEST_RADIUS_M) {
      return {
        ok: false,
        reason: `destination ${Math.round(dist)}m from the trip's ${d.label} (max ${DEST_RADIUS_M}m)`,
      }
    }
  }

  // Pickup compatibility: near the anchor pickup, or inside the route
  // corridor between the anchor pickup and the anchor destination.
  const nearPickup = meters(myFrom, anchorFrom)
  const onRoute = distToSegment(myFrom, anchorFrom, anchorTo)
  const pickupOk =
    from.label === ride.fromLabel ||
    (nearPickup != null && nearPickup <= PICKUP_RADIUS_M) ||
    (onRoute != null && onRoute <= ROUTE_CORRIDOR_M)
  if (!pickupOk) {
    return {
      ok: false,
      reason: `pickup is not on the trip's route (pickup ${nearPickup != null ? Math.round(nearPickup) + 'm' : '?'} from start, ${onRoute != null ? Math.round(onRoute) + 'm' : '?'} from route)`,
    }
  }

  // Detour estimate: anchor pickup → joiner pickup → joiner destination →
  // anchor destination, compared with the base route length.
  const base = meters(anchorFrom, anchorTo)
  if (base != null && myFrom && myTo && anchorFrom && anchorTo) {
    const leg1 = meters(anchorFrom, myFrom) ?? 0
    const leg2 = meters(myFrom, myTo) ?? 0
    const leg3 = meters(myTo, anchorTo) ?? 0
    const detour = leg1 + leg2 + leg3 - base
    if (detour > MAX_DETOUR_M || detour > base * MAX_DETOUR_RATIO) {
      return {
        ok: false,
        reason: `detour of ${Math.round(detour)}m is too large for this trip`,
      }
    }
    return { ok: true, detourM: Math.round(detour) }
  }
  return { ok: true, detourM: null }
}
