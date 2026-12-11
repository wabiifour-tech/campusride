// Shared settlement path for platform payments. Called ONLY after a payment
// has been verified (signed webhook + server-side re-verification in
// production, or the gateway-less dev settlement endpoint on servers without
// a gateway key). Confirms the held seat/charter booking, records the
// platform deduction and the driver payout, and — when the last seat fills —
// notifies the driver and passengers that the shared trip may depart.
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { pushToUser } from '@/lib/rundrive/push'
import { appendLedger } from '@/lib/rundrive/ledger'
import { getPlatformSettings, platformFeeWithSettings } from '@/lib/rundrive/settings'
import type { TripType } from '@/lib/rundrive/types'

// How long a driver-approved seat stays reserved while the passenger pays.
export const HOLD_TTL_MS = 15 * 60 * 1000

export async function settlePaymentSuccess(
  reference: string,
  opts: { processingFee?: number; gatewayStatus?: string } = {}
): Promise<{ ok: boolean; reason?: string; rideId?: string; full?: boolean }> {
  const payment = await db.payment.findUnique({ where: { reference } })
  if (!payment) return { ok: false, reason: 'unknown reference' }
  if (payment.status !== 'pending') return { ok: false, reason: `payment already ${payment.status}` }
  if (!payment.passengerId) return { ok: false, reason: 'not a seat payment' }

  const processing = Math.max(0, Math.round(opts.processingFee ?? 0))
  // Fee configuration is read BEFORE the transaction (a second client
  // inside a $transaction would contend for the SQLite lock).
  const settings = await getPlatformSettings()
  let confirmed = false
  try {
    await db.$transaction(async (tx) => {
      const passenger = await tx.passenger.findUnique({ where: { id: payment.passengerId! } })
      if (!passenger) throw new Error('passenger-gone')
      if (passenger.status !== 'hold') throw new Error('seat-no-longer-held')
      const ride = await tx.ride.findUnique({ where: { id: passenger.rideId } })
      if (!ride || !['accepted', 'started'].includes(ride.status)) {
        throw new Error('trip-not-active')
      }
      const fee = platformFeeWithSettings(
        settings,
        (ride.tripType as TripType) || 'shared',
        passenger.fare
      )
      await tx.payment.update({
        where: { reference },
        data: {
          status: 'success',
          gatewayStatus: opts.gatewayStatus ?? 'verified',
          platformFee: fee,
          processingFee: processing,
          driverPayout: Math.max(0, payment.amount - fee - processing),
        },
      })
      await tx.passenger.update({
        where: { id: passenger.id },
        data: { status: 'confirmed', platformFee: fee, paymentId: payment.id },
      })
      confirmed = true
    })
  } catch (e) {
    // The seat was lost (expired/cancelled/trip gone) between hold and
    // payment: record the money as refunded — the driver owes nothing.
    const reason = e instanceof Error ? e.message : 'settlement-failed'
    await db.payment.update({
      where: { reference },
      data: { status: 'refunded', gatewayStatus: reason },
    })
    // Ledger: refund as a SEPARATE entry — the original payment row is
    // preserved untouched (§4).
    await appendLedger({
      type: 'refund',
      paymentId: payment.id,
      paymentRef: payment.reference,
      amount: -payment.amount,
      reason: `Seat lost before confirmation (${reason}) — funds returned to the passenger`,
      actorId: 'system',
    })
    return { ok: false, reason }
  }

  const passenger = (await db.passenger.findUnique({ where: { id: payment.passengerId } }))!
  const ride = (await db.ride.findUnique({ where: { id: passenger.rideId } }))!

  // Ledger: record the verified collection as its own append-only entry —
  // the original Payment row is never rewritten afterwards (§4).
  await appendLedger({
    type: 'collection',
    paymentId: payment.id,
    paymentRef: payment.reference,
    driverId: ride.driverId ?? null,
    amount: payment.amount,
    reason: `Fare collected via ${opts.gatewayStatus === 'verified' ? 'gateway' : 'dev settlement'}`,
    actorId: 'system',
  })
  const all = await db.passenger.findMany({ where: { rideId: ride.id } })
  const confirmedSeats = all.filter((p) => p.status === 'confirmed').length
  const full = ride.tripType === 'charter' ? confirmedSeats >= 1 : confirmedSeats >= ride.capacity
  await emitUpdate()

  // Real-time + push: the passenger's seat is confirmed; when this was the
  // final seat, everyone learns the trip is ready to depart.
  try {
    await pushToUser(passenger.riderId, {
      id: `seat:${passenger.id}`,
      type: 'seat-confirmed',
      title: 'Seat confirmed',
      body: `Payment received — your ${ride.tripType === 'charter' ? 'charter booking' : 'seat'} on the ${ride.fromLabel} → ${ride.toLabel} trip is confirmed.`,
      vibrate: [200],
    })
    if (full) {
      if (ride.driverId) {
        await pushToUser(ride.driverId, {
          id: `full:${ride.id}`,
          type: 'trip-full',
          title: 'Shared trip full — ready to depart',
          body: `All ${ride.capacity} seats are confirmed for ${ride.fromLabel} → ${ride.toLabel}. You can start the trip.`,
          vibrate: [300, 150, 300],
        })
      }
      for (const p of all.filter((x) => x.status === 'confirmed')) {
        await pushToUser(p.riderId, {
          id: `full:${ride.id}:${p.id}`,
          type: 'trip-full',
          title: 'Your shared trip is full',
          body: `All seats for ${ride.fromLabel} → ${ride.toLabel} are confirmed — the driver will depart shortly.`,
          vibrate: [200],
        })
      }
    }
  } catch {
    /* best-effort */
  }
  return { ok: true, rideId: ride.id, full }
}
