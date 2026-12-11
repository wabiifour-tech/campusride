import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { getSession, claimThrottled, claimFailed, claimSucceeded } from '@/lib/rundrive/auth'
import { logAudit } from '@/lib/rundrive/records'

// POST /api/owner/claim — grant THIS session's account access to the
// Owner & Developer Console by presenting the server-held owner code
// (RD_OWNER_CODE — generated/persisted by the deployment, never shipped
// to the client and never inferable from the app).
//
// Owner rights are COMPLETELY SEPARATE from school-administrator rights:
// isAdmin comes from the transport-staff staff-ID flow, isOwner ONLY from
// this code. School administrators never receive developer privileges.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const expected = process.env.RD_OWNER_CODE
    if (!expected) {
      return NextResponse.json(
        { error: 'Owner access is not configured on this server' },
        { status: 503 }
      )
    }
    // Brute-force protection (§7: protect owner account recovery): 5
    // wrong codes per account lock the claim flow for 10 minutes.
    if (claimThrottled(session.user.id)) {
      await logAudit(session.user.id, 'owner-claim-failed', 'claim LOCKED (too many wrong codes)')
      return NextResponse.json(
        { error: 'Too many wrong codes — the claim flow is locked for 10 minutes' },
        { status: 429 }
      )
    }
    const b = await req.json()
    const given = String(b.code ?? '')
    const a = Buffer.from(given)
    const e = Buffer.from(expected)
    const match = a.length === e.length && timingSafeEqual(a, e)
    if (!match) {
      claimFailed(session.user.id)
      await logAudit(session.user.id, 'owner-claim-failed', 'wrong owner code')
      return NextResponse.json({ error: 'That owner code is not correct' }, { status: 403 })
    }
    claimSucceeded(session.user.id)
    if (!session.user.isOwner) {
      await db.user.update({ where: { id: session.user.id }, data: { isOwner: true } })
    }
    await logAudit(session.user.id, 'owner-claim', 'Owner & Developer Console access granted')
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'claim failed' }, { status: 500 })
  }
}
