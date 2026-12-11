// Shared geo helpers (used by both server and client).

export type Pos = { lat: number; lng: number }

export const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-')

export function km(a?: Pos | null, b?: Pos | null): number | null {
  if (!a || !b) return null
  const R = 6371
  const r = Math.PI / 180
  const dl = (b.lat - a.lat) * r
  const dg = (b.lng - a.lng) * r
  const x =
    Math.sin(dl / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dg / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(x))
}

export function suggestFare(a?: Pos | null, b?: Pos | null): number {
  const d = km(a, b)
  if (d == null) return 400
  return Math.max(200, Math.round((200 + d * 150) / 50) * 50)
}

// The campus location directory itself now lives in lib/rundrive/locations.ts
// (ONE centralised directory, seeded from OpenStreetMap-verified data).
// Vehicle types served by the platform.
export const VEHICLES = ['Keke', 'Car', 'Bike', 'Shuttle'] as const
export const VEHICLE_ICONS: Record<string, string> = {
  Keke: '🛺',
  Car: '🚗',
  Bike: '🏍️',
  Shuttle: '🚌',
}

// Maximum passenger capacity per vehicle type. A shared trip never accepts
// passengers beyond this; a bike seat fills with a single passenger.
export const VEHICLE_CAPACITY: Record<string, number> = {
  Keke: 3,
  Car: 6,
  Bike: 1,
  Shuttle: 8,
}
export const vehicleCapacity = (v: string): number => VEHICLE_CAPACITY[v] || 1
