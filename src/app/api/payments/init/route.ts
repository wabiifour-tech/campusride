import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { getPlatformSettings, platformFeeWithSettings } from '@/lib/rundrive/settings'
import type { TripType } from '@/lib/rundrive/types'

// POST /api/payments/init — initialise a platform payment for a RESERVED
// seat (or charter booking) held by the authenticated rider.
//
// All transportation payments pass through the platform — cash or direct
// transfers to the driver are not part of the booking flow. The Paystack
// SECRET KEY never leaves the server (it lives in .env). The browser only
// ever receives an authorization URL. A seat is confirmed ONLY after the
// signed webhook + server-side verification records success (or, on servers
// without a gateway key, the gateway-less dev settlement endpoint).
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

    const secret = process.env.PAYSTACK_SECRET_KEY
    if (!secret) {
      // Gateway-less servers (e.g. this deployment) settle through the
      // clearly-scoped dev endpoint instead — production must configure
      // PAYSTACK_SECRET_KEY, which disables that endpoint entirely.
      return NextResponse.json({ ok: true, simulated: true, reference, amount })
    }

    const res = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `${session.user.name.replace(/[^a-zA-Z0-9]/g, '.').toLowerCase()}@rundrive.campus`,
        amount: amount * 100, // kobo
        currency: 'NGN',
        reference,
        metadata: {
          rideId: ride.id,
          passengerId: passenger.id,
          userId: session.user.id,
          custom: 'campusride',
        },
      }),
    })
    const data = await res.json()
    if (!res.ok || !data?.data?.authorization_url) {
      await db.payment.update({ where: { reference }, data: { status: 'failed', gatewayStatus: 'init-failed' } })
      return NextResponse.json({ error: 'gateway rejected the transaction' }, { status: 502 })
    }
    await emitUpdate()
    return NextResponse.json({ ok: true, authorizationUrl: data.data.authorization_url, reference })
  } catch {
    return NextResponse.json({ error: 'failed to initialise payment' }, { status: 500 })
  }
}
