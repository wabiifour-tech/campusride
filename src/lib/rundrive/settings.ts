// Platform configuration managed through the Owner & Developer Console
// (System Settings, §1/§14). Values live in the Setting table, are
// validated server-side before storage and cached briefly for the hot
// payment path. Defaults mirror the shipped platform behaviour — an unset
// key NEVER changes existing functionality.
import { db } from '@/lib/db'

export type PlatformSettings = {
  // Platform deduction tiers (naira). Keys mirror fees.ts defaults.
  feeShared150: number // shared, fare < ₦200
  feeShared200: number // shared, fare ≥ ₦200
  feeCharter150: number // charter, fare < ₦200
  feeCharter200: number // charter, fare ≥ ₦200
  // Audit-log retention window (days) for administrative access records.
  auditRetentionDays: number
}

export const SETTING_DEFAULTS: PlatformSettings = {
  feeShared150: 10,
  feeShared200: 15,
  feeCharter150: 15,
  feeCharter200: 20,
  auditRetentionDays: 180,
}

const CACHE_TTL_MS = 20_000
let cache: { at: number; values: PlatformSettings } | null = null

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n) || n < min || n > max) return fallback
  return n
}

export async function getPlatformSettings(force = false): Promise<PlatformSettings> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.values
  const values = { ...SETTING_DEFAULTS }
  try {
    const rows = await db.setting.findMany()
    for (const row of rows) {
      switch (row.key) {
        case 'feeShared150':
          values.feeShared150 = clampInt(row.value, 0, 500, SETTING_DEFAULTS.feeShared150)
          break
        case 'feeShared200':
          values.feeShared200 = clampInt(row.value, 0, 500, SETTING_DEFAULTS.feeShared200)
          break
        case 'feeCharter150':
          values.feeCharter150 = clampInt(row.value, 0, 500, SETTING_DEFAULTS.feeCharter150)
          break
        case 'feeCharter200':
          values.feeCharter200 = clampInt(row.value, 0, 500, SETTING_DEFAULTS.feeCharter200)
          break
        case 'auditRetentionDays':
          values.auditRetentionDays = clampInt(row.value, 7, 3650, SETTING_DEFAULTS.auditRetentionDays)
          break
      }
    }
  } catch {
    // A settings read must never break a payment — fall back to defaults.
  }
  cache = { at: Date.now(), values }
  return values
}

// Configured platform deduction for a fare (same tier rules as fees.ts).
export function platformFeeWithSettings(
  s: PlatformSettings,
  tripType: 'shared' | 'charter',
  fare: number
): number {
  const tier200 = fare >= 200
  if (tripType === 'charter') return tier200 ? s.feeCharter200 : s.feeCharter150
  return tier200 ? s.feeShared200 : s.feeShared150
}

export async function saveSetting(key: string, value: string, actorId: string): Promise<boolean> {
  await db.setting.upsert({
    where: { key },
    update: { value, updatedById: actorId },
    create: { key, value, updatedById: actorId },
  })
  cache = null // invalidate immediately
  return true
}

export const SETTING_KEYS = Object.keys(SETTING_DEFAULTS) as (keyof PlatformSettings)[]
