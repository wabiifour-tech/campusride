import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ownerGuard, stepUpGuard } from '@/lib/rundrive/owner'
import { logAudit } from '@/lib/rundrive/records'
import {
  getPlatformSettings,
  saveSetting,
  SETTING_DEFAULTS,
  SETTING_KEYS,
} from '@/lib/rundrive/settings'

export const dynamic = 'force-dynamic'

// GET /api/owner/settings — System Settings (§14 nav): the effective
// platform configuration and when/by whom each key was last changed.
export async function GET() {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const [values, rows, users] = await Promise.all([
      getPlatformSettings(true),
      db.setting.findMany(),
      db.user.findMany({ select: { id: true, name: true } }),
    ])
    const nameById = new Map(users.map((u) => [u.id, u.name]))
    const meta: Record<string, { updatedBy: string | null; updatedAt: number | null }> = {}
    for (const r of rows) {
      meta[r.key] = {
        updatedBy: r.updatedById ? nameById.get(r.updatedById) ?? r.updatedById : null,
        updatedAt: r.updatedAt.getTime(),
      }
    }
    return NextResponse.json({ values, defaults: SETTING_DEFAULTS, meta })
  } catch {
    return NextResponse.json({ error: 'settings failed' }, { status: 500 })
  }
}

// POST /api/owner/settings — update platform configuration. Every value is
// re-validated server-side (clamped to a safe range); nothing outside the
// known keys can be stored. Requires step-up authorisation; every change
// is audit-logged with the exact old → new values.
export async function POST(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  const up = await stepUpGuard(req, g.session)
  if (up) return up
  try {
    const b = await req.json()
    const changes: string[] = []
    for (const key of SETTING_KEYS) {
      if (b[key] === undefined) continue
      const n = Math.round(Number(b[key]))
      if (!Number.isFinite(n)) {
        return NextResponse.json({ error: `${key} must be a number` }, { status: 400 })
      }
      // Per-key safe ranges — anything outside is rejected, never clamped
      // silently (the owner sees exactly what will be stored).
      const range: Record<string, [number, number]> = {
        feeShared150: [0, 500],
        feeShared200: [0, 500],
        feeCharter150: [0, 500],
        feeCharter200: [0, 500],
        auditRetentionDays: [7, 3650],
      }
      const [min, max] = range[key]
      if (n < min || n > max) {
        return NextResponse.json(
          { error: `${key} must be between ${min} and ${max}` },
          { status: 400 }
        )
      }
      const current = await getPlatformSettings(true)
      if (current[key] !== n) {
        await saveSetting(key, String(n), g.session.user.id)
        changes.push(`${key}: ${current[key]} → ${n}`)
      }
    }
    if (!changes.length) {
      return NextResponse.json({ ok: true, changed: 0 })
    }
    await logAudit(
      g.session.user.id,
      'owner-settings',
      `platform settings changed — ${changes.join('; ')}`
    )
    return NextResponse.json({ ok: true, changed: changes.length })
  } catch {
    return NextResponse.json({ error: 'settings update failed' }, { status: 500 })
  }
}
