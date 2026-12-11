import { NextRequest, NextResponse } from 'next/server'
import { verifyPin, createStepUpToken } from '@/lib/rundrive/auth'
import { ownerGuard } from '@/lib/rundrive/owner'
import { logAudit } from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// POST /api/owner/verify — step-up authorisation for the Owner & Developer
// Console (§7: strong authentication / MFA where supported).
//
// The owner re-proves the account PIN; a short-lived (10 min) signed
// step-up token is returned and required by every sensitive owner
// operation (financial adjustments, settlements, administrator management,
// backups, settings). Wrong attempts are audit-logged and throttled.
const fails = new Map<string, { n: number; until: number }>()

export async function POST(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const userId = g.session.user.id
    const now = Date.now()
    const state = fails.get(userId)
    if (state && state.until > now) {
      return NextResponse.json(
        { error: `too many attempts — try again in ${Math.ceil((state.until - now) / 60000)} min` },
        { status: 429 }
      )
    }
    const b = await req.json()
    const pin = String(b.pin ?? '')
    if (!verifyPin(pin, g.session.user.pinHash)) {
      const n = (state?.n ?? 0) + 1
      fails.set(userId, { n, until: n >= 5 ? now + 10 * 60 * 1000 : 0 })
      await logAudit(userId, 'owner-stepup-failed', 'wrong PIN for console authorisation')
      return NextResponse.json({ error: 'wrong PIN' }, { status: 403 })
    }
    fails.delete(userId)
    await logAudit(userId, 'owner-stepup', 'Console actions authorised (PIN verified)')
    return NextResponse.json({ ok: true, stepUp: createStepUpToken(userId), ttlMs: 10 * 60 * 1000 })
  } catch {
    return NextResponse.json({ error: 'verification failed' }, { status: 500 })
  }
}
