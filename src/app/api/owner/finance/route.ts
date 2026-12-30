import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ownerGuard, stepUpGuard } from '@/lib/rundrive/owner'
import { logAudit } from '@/lib/rundrive/records'
import {
  buildFinanceRows,
  platformFinancials,
  driverAccount,
  appendLedger,
} from '@/lib/rundrive/ledger'
import { splitPaymentIds } from '@/lib/rundrive/subaccounts'

export const dynamic = 'force-dynamic'

// GET /api/owner/finance — the financial dashboard (§2) and the
// transaction-level ledger view (§2/§4). Optional ?driverId= returns that
// driver's individual financial account (§3) instead of the platform view.
// Every successful payment keeps its ORIGINAL row — this endpoint derives
// everything at read time and never mutates financial records.
export async function GET(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const url = new URL(req.url)
    const driverId = url.searchParams.get('driverId')
    if (driverId) {
      const account = await driverAccount(driverId)
      if (!account) return NextResponse.json({ error: 'driver not found' }, { status: 404 })
      await logAudit(g.session.user.id, 'owner-finance-view', `driver account ${driverId}`)
      return NextResponse.json({ account })
    }
    const status = url.searchParams.get('status')
    const tripType = url.searchParams.get('tripType')
    const search = url.searchParams.get('search')
    const [financials, rows] = await Promise.all([
      platformFinancials(),
      buildFinanceRows({
        status: status || null,
        tripType: tripType || null,
        search: search || null,
      }),
    ])
    await logAudit(g.session.user.id, 'owner-finance-view', 'financial dashboard + transactions')
    return NextResponse.json({ financials, transactions: rows })
  } catch {
    return NextResponse.json({ error: 'finance failed' }, { status: 500 })
  }
}

// POST /api/owner/finance — authorised financial operations (§3/§4).
//   action=adjustment — signed amount against a driver's account; a reason
//                       is MANDATORY, the owner's identity is recorded and
//                       an immutable ledger entry is created.
//   action=reversal   — record a reversal of a successful payment as a
//                       separate ledger entry; the original payment row is
//                       never modified.
// Both require step-up authorisation (fresh PIN proof).
export async function POST(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  const up = await stepUpGuard(req, g.session)
  if (up) return up
  try {
    const b = await req.json()
    const action = String(b.action ?? '')
    const reason = String(b.reason ?? '').trim()
    if (reason.length < 10) {
      return NextResponse.json(
        { error: 'a reason of at least 10 characters is required for every financial adjustment' },
        { status: 400 }
      )
    }

    if (action === 'adjustment') {
      const driverId = String(b.driverId ?? '')
      const amount = Math.round(Number(b.amount))
      if (!driverId) return NextResponse.json({ error: 'driverId required' }, { status: 400 })
      if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1_000_000) {
        return NextResponse.json(
          { error: 'amount must be a non-zero naira value up to ±1,000,000' },
          { status: 400 }
        )
      }
      const driver = await db.driver.findUnique({ where: { id: driverId } })
      if (!driver) return NextResponse.json({ error: 'driver not found' }, { status: 404 })
      await appendLedger({
        type: 'adjustment',
        driverId,
        amount,
        reason,
        actorId: g.session.user.id,
      })
      await logAudit(
        g.session.user.id,
        'owner-adjustment',
        `${amount >= 0 ? '+' : ''}${amount} naira on driver ${driverId}: ${reason}`
      )
      return NextResponse.json({ ok: true })
    }

    if (action === 'reversal') {
      const paymentId = String(b.paymentId ?? '')
      const payment = await db.payment.findUnique({ where: { id: paymentId } })
      if (!payment) return NextResponse.json({ error: 'payment not found' }, { status: 404 })
      if (payment.status !== 'success') {
        return NextResponse.json(
          { error: 'only successful payments can be reversed' },
          { status: 409 }
        )
      }
      const ride = await db.ride.findUnique({ where: { id: payment.rideId } })
      // The reversal offsets the driver liability and the platform cut of
      // this payment — recorded as a separate entry, the original stays.
      // SPLIT payments: the driver's share was settled straight to their
      // bank by Flutterwave at payment time — the platform never held it,
      // so the reversal records 0 against the driver (the refund clawback
      // runs through the driver's subaccount on Flutterwave's side).
      const split = await splitPaymentIds([payment.id])
      const isSplit = split.has(payment.id)
      await appendLedger({
        type: 'reversal',
        paymentId: payment.id,
        paymentRef: payment.reference,
        driverId: ride?.driverId ?? null,
        amount: isSplit ? 0 : -payment.driverPayout,
        reason: isSplit
          ? `${reason} (split payment — the driver's share was settled directly to their bank; refund clawback is handled by Flutterwave)`
          : reason,
        actorId: g.session.user.id,
      })
      await logAudit(
        g.session.user.id,
        'owner-reversal',
        `payment ${payment.reference} reversed: ${reason}`
      )
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'unknown action' }, { status: 400 })
  } catch {
    return NextResponse.json({ error: 'operation failed' }, { status: 500 })
  }
}
