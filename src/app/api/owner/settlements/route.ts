import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ownerGuard, stepUpGuard } from '@/lib/rundrive/owner'
import { logAudit } from '@/lib/rundrive/records'
import {
  createSettlement,
  confirmSettlement,
  cancelSettlement,
  eligibleSettlementPayments,
} from '@/lib/rundrive/ledger'
import { executeDriverPayout, type PayoutResult } from '@/lib/rundrive/payout'

export const dynamic = 'force-dynamic'

// GET /api/owner/settlements — pending and completed driver settlements
// (§2/§5 nav) plus each driver's currently eligible payments (successful
// payments on COMPLETED journeys not attached to any settlement).
export async function GET() {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const settlements = await db.settlement.findMany({ orderBy: { createdAt: 'desc' }, take: 300 })
    const users = await db.user.findMany({ select: { id: true, name: true } })
    const nameById = new Map(users.map((u) => [u.id, u.name]))
    const drivers = await db.driver.findMany()
    const eligible: Record<string, { reference: string; payout: number; createdAt: number }[]> = {}
    for (const d of drivers) {
      const list = await eligibleSettlementPayments(d.id)
      if (list.length) {
        eligible[d.id] = list.map((p) => ({
          reference: p.reference,
          payout: p.driverPayout,
          createdAt: p.createdAt.getTime(),
        }))
      }
    }
    await logAudit(g.session.user.id, 'owner-finance-view', 'driver settlements')
    return NextResponse.json({
      settlements: settlements.map((s) => ({
        id: s.id,
        driverId: s.driverId,
        driverName: nameById.get(s.driverId) ?? 'Unknown driver',
        amount: s.amount,
        status: s.status,
        paymentCount: s.paymentIds.split(',').filter(Boolean).length,
        note: s.note,
        createdById: s.createdById,
        createdByName: nameById.get(s.createdById) ?? 'Unknown',
        createdAt: s.createdAt.getTime(),
        completedAt: s.completedAt?.getTime() ?? null,
        completedByName: s.completedById ? nameById.get(s.completedById) ?? 'Unknown' : null,
        cancelledAt: s.cancelledAt?.getTime() ?? null,
      })),
      eligible,
    })
  } catch {
    return NextResponse.json({ error: 'settlements failed' }, { status: 500 })
  }
}

// POST /api/owner/settlements — settlement lifecycle (§4):
//   action=create  {driverId, note?, paymentIds?}  → pending settlement
//                  (NOT paid out — only eligible completed-journey payments)
//   action=confirm {id}    → payout CONFIRMED (completed); only from pending
//   action=cancel  {id, reason?} → reverse before confirmation
// A payment can never be settled twice: eligibility excludes every payment
// attached to a pending/completed settlement. All actions require step-up
// authorisation and are audit-logged + ledger-recorded.
export async function POST(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  const up = await stepUpGuard(req, g.session)
  if (up) return up
  try {
    const b = await req.json()
    const action = String(b.action ?? '')

    if (action === 'create') {
      const driverId = String(b.driverId ?? '')
      const note = String(b.note ?? '')
      const paymentIds = Array.isArray(b.paymentIds) ? b.paymentIds.map(String) : undefined
      const res = await createSettlement(g.session.user.id, driverId, note, paymentIds)
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 })
      await logAudit(
        g.session.user.id,
        'owner-settlement',
        `settlement ${res.settlementId} created for driver ${driverId}${note ? ` — ${note}` : ''}`
      )
      return NextResponse.json({ ok: true, id: res.settlementId })
    }
    if (action === 'confirm') {
      const res = await confirmSettlement(g.session.user.id, String(b.id ?? ''))
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 409 })
      // Automatic payout: now that the settlement is confirmed, try the
      // Flutterwave bank transfer straight from the platform balance to the
      // driver's account. The result is appended to the settlement note and
      // recorded in the audit ledger (see lib/rundrive/payout.ts); the
      // response carries it so the console can show the transfer status.
      let payout: PayoutResult | null = null
      const s = await db.settlement.findUnique({ where: { id: res.settlementId! } })
      if (s) payout = await executeDriverPayout(s)
      await logAudit(
        g.session.user.id,
        'owner-settlement',
        `settlement ${res.settlementId} payout CONFIRMED` +
          (payout?.attempted
            ? payout.ok
              ? ` — auto-transfer ${payout.transferId} to ${payout.bank} (${payout.transferStatus})`
              : ` — AUTO-PAYOUT FAILED: ${payout.error ?? 'unknown error'}`
            : ` — ${payout?.skipped ?? 'auto-payout not attempted'}`)
      )
      return NextResponse.json({ ok: true, payout })
    }
    if (action === 'cancel') {
      const reason = String(b.reason ?? '')
      const res = await cancelSettlement(g.session.user.id, String(b.id ?? ''), reason)
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 409 })
      await logAudit(
        g.session.user.id,
        'owner-settlement',
        `settlement ${res.settlementId} cancelled before confirmation${reason ? ` — ${reason}` : ''}`
      )
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'unknown action' }, { status: 400 })
  } catch {
    return NextResponse.json({ error: 'settlement operation failed' }, { status: 500 })
  }
}
