import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { getPlatformSettings, platformFeeWithSettings } from '@/lib/rundrive/settings'
import { activeGateway, initializePayment } from '@/lib/rundrive/gateway'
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
    if (!pending) {
      await db.payment.create({
        data: {
          reference,
          rideId: ride.id,
          passengerId: passenger.id,
          userId: session.user.id,
          amount,
          platformFee: fee,
        },
      })
    }

    const gateway = activeGateway()
    if (!gateway) {
      // Gateway-less servers (e.g. this deployment) settle through the
      // clearly-scoped dev endpoint instead — production must configure a
      // gateway key (Paystack or Flutterwave), which disables that endpoint.
      return NextResponse.json({ ok: true, simulated: true, reference, amount })
    }

    const result = await initializePayment(gateway, {
      reference,
      amount,
      email: `${session.user.name.replace(/[^a-zA-Z0-9]/g, '.').toLowerCase()}@rundrive.campus`,
      name: session.user.name,
      description: `CampusRide fare — ${ride.fromLabel} → ${ride.toLabel}`,
      metadata: {
        rideId: ride.id,
        passengerId: passenger.id,
        userId: session.user.id,
      },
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
