import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { getPlatformSettings, platformFeeWithSettings } from '@/lib/rundrive/settings'
import { activeGateway, initializePayment } from '@/lib/rundrive/gateway'
import {
  clearSplitPayment,
  markSplitPayment,
  readSubaccount,
  splitForPayment,
} from '@/lib/rundrive/subaccounts'
import type { TripType } from '@/lib/rundrive/types'

// POST /api/payments/init — initialise a platform payment for a RESERVED
// seat (or charter booking) held by the authenticated rider.
//
// All transportation payments pass through the platform — cash or direct
// transfers to the driver are not part of the booking flow. The gateway
// SECRET KEY never leaves the server (it lives in .env); the browser only
// ever receives a hosted-checkout URL (Paystack authorization_url or
// Flutterwave payment link). A seat is confirmed ONLY after the signed
// webhook + server-side verification records success (or, on servers without
// any gateway key, the gateway-less dev settlement endpoint).
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const { passengerId } = await req.json()
    const passenger = await db.passenger.findUnique({ where: { id: String(passengerId ?? '') } })
    if (!passenger || passenger.riderId !== session.user.id) {
      return NextResponse.json({ error: 'booking not found' }, { status: 404 })
    }
    if (passenger.status !== 'hold') {
      return NextResponse.json(
        { error: 'this seat is not reserved for payment — it may have expired' },
        { status: 409 }
      )
    }
    const ride = await db.ride.findUnique({ where: { id: passenger.rideId } })
    if (!ride || ride.status !== 'accepted') {
      return NextResponse.json({ error: 'this trip is no longer awaiting payment' }, { status: 409 })
    }
    const already = await db.payment.findFirst({
      where: { passengerId: passenger.id, status: 'success' },
    })
    if (already) {
      return NextResponse.json({ error: 'this seat is already paid' }, { status: 409 })
    }

    const amount = passenger.fare
    const fee = platformFeeWithSettings(
      await getPlatformSettings(),
      (ride.tripType as TripType) || 'shared',
      amount
    )

    // Idempotent re-init: reuse the pending payment for this seat.
    const pending = await db.payment.findFirst({
      where: { passengerId: passenger.id, status: 'pending' },
    })
    const reference =
      pending?.reference ?? `RD-${passenger.id}-${Date.now().toString(36)}`
    let paymentId = pending?.id ?? null
    if (!pending) {
      const created = await db.payment.create({
        data: {
          reference,
          rideId: ride.id,
          passengerId: passenger.id,
          userId: session.user.id,
          amount,
          platformFee: fee,
        },
      })
      paymentId = created.id
    }

    const gateway = activeGateway()
    if (!gateway) {
      // Gateway-less servers (e.g. this deployment) settle through the
      // clearly-scoped dev endpoint instead — production must configure a
      // gateway key (Paystack or Flutterwave), which disables that endpoint.
      return NextResponse.json({ ok: true, simulated: true, reference, amount })
    }

    // The customer email sent to the gateway. Riders register with a matric
    // number, not an email, so one is derived. Flutterwave VALIDATES the
    // address ("Customer email must be a valid email" on a synthetic TLD),
    // so it must be on a real, resolvable-looking domain — the domain this
    // deployment is served from, which also keeps receipts consistent.
    const host = (
      req.headers.get('x-forwarded-host') ||
      req.headers.get('host') ||
      'campusrideng.name.ng'
    )
      .split(',')[0]
      .trim()
      .replace(/:\d+$/, '')
    const localPart =
      (session.user.matricNo || session.user.name)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '.')
        .replace(/\.+/g, '.')
        .replace(/^\.+|\.+$/g, '') || 'rider'

    // AUTOMATIC DRIVER PAYOUT — if this trip's driver has a registered
    // Flutterwave subaccount (Admin dashboard → Payouts), the payment request
    // carries it and Flutterwave splits at settlement: the platform fee
    // (identical to the fee recorded above) settles to the platform's
    // Flutterwave balance, the rest goes straight to the driver's bank
    // account. Unregistered drivers keep the pre-split behaviour (the whole
    // fare settles to the platform account).
    const sub = ride.driverId ? await readSubaccount(ride.driverId) : null
    const attachSplit = Boolean(sub && gateway === 'flutterwave')
    if (paymentId) {
      if (attachSplit && sub) {
        // The driver's share of THIS payment settles straight to their bank —
        // mark it so settlement batches/owner balances never pay it again.
        await markSplitPayment(paymentId, sub.id)
      } else {
        // A re-init without a split (driver unregistered mid-hold) must drop
        // any stale marker — this charge will NOT split, so the driver's
        // share stays with the platform and remains settlement-eligible.
        await clearSplitPayment(paymentId)
      }
    }

    const result = await initializePayment(gateway, {
      reference,
      amount,
      email: `${localPart}@${host}`,
      name: session.user.name,
      // The origin this request actually arrived on (behind Vercel's proxy)
      // — the gateway redirects the rider back here after checkout.
      origin: `https://${host}`,
      description: `CampusRide fare — ${ride.fromLabel} → ${ride.toLabel}`,
      metadata: {
        rideId: ride.id,
        passengerId: passenger.id,
        userId: session.user.id,
      },
      ...(sub && attachSplit ? { subaccounts: splitForPayment(sub, fee) } : {}),
    })
    if ('error' in result) {
      await db.payment.update({
        where: { reference },
        data: { status: 'failed', gatewayStatus: 'init-failed' },
      })
      return NextResponse.json({ error: result.error }, { status: 502 })
    }
    await emitUpdate()
    return NextResponse.json({ ok: true, authorizationUrl: result.url, reference })
  } catch {
    return NextResponse.json({ error: 'failed to initialise payment' }, { status: 500 })
  }
}
