import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession, driverIsEffectivelyOnline } from '@/lib/rundrive/auth'
import { pushToUser } from '@/lib/rundrive/push'
import { vehicleCapacity } from '@/lib/rundrive/geo'
import { sharedTripCompatible, JOIN_WINDOW_MS } from '@/lib/rundrive/matching'
import { resolveLocation } from '@/lib/rundrive/directory'
import { charterFare, sharedFare } from '@/lib/rundrive/fees'
import { notifyAsync, rideNotifyFromDb } from '@/lib/rundrive/notify'
import type { TripType } from '@/lib/rundrive/types'

type PosJSON = { lat: number; lng: number } | null

// The label used when a rider books from their live GPS position instead of
// a named campus location (kept in sync with the client's GPS_LABEL).
const GPS_PICKUP_LABEL = 'My location'

const pos = (p: PosJSON) =>
  p && typeof p.lat === 'number' && typeof p.lng === 'number' && isFinite(p.lat) && isFinite(p.lng)
    ? { lat: p.lat, lng: p.lng }
    : null

const ACTIVE_FOR_RIDER = ['open', 'pending', 'accepted', 'started']
const ACTIVE_FOR_DRIVER = ['accepted', 'started']

// POST /api/rides — rider creates a trip request (shared or charter).
// body: { fromLabel, toLabel, fromPos?, toPos?, riderPos?,
//         tripType?: 'shared'|'charter', targetedDriverId? }
// Identity comes from the session — riderId is NEVER taken from the body.
//
// FARES ARE ALWAYS COMPUTED SERVER-SIDE from the university-approved
// destination register (Landmark.fareClass → lib/rundrive/fees):
//   shared  — the FIXED individual passenger fare (₦150 standard / ₦200
//             higher) for the chosen destination. Every passenger pays it in
//             full; it is never divided, never a minimum, never negotiable.
//   charter — the approved whole-vehicle fare for the ACCEPTING driver's
//             vehicle type (Keke ₦450/₦600 · Car ₦900/₦1,200 · Shuttle
//             ₦1,200/₦1,800). For a Choose-Your-Driver request the target
//             vehicle is known up front; for a broadcast charter the fare is
//             fixed when the rider accepts a driver's offer.
// A fare submitted by the browser is never trusted: if one is sent and does
// not match the register, the request is REJECTED.
//
// Shared requests are matched FIRST against existing accepted shared trips
// with free seats and a compatible route (see lib/rundrive/matching); a
// match becomes a join request the driver approves. Charter requests always
// create a new booking that reserves the entire vehicle once accepted.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const b = await req.json()
    // 120 chars: long campus landmark names ("Admin Block (Bursary, Registrar,
    // …)") must round-trip untruncated or destination-label matching against
    // the landmark list silently degrades to coordinate matching.
    const fromLabel = String(b.fromLabel ?? '').slice(0, 120)
    const toLabel = String(b.toLabel ?? '').slice(0, 120)
    if (!fromLabel || !toLabel || fromLabel === toLabel) {
      return NextResponse.json({ error: 'pickup and destination must differ' }, { status: 400 })
    }
    const tripType: TripType = b.tripType === 'charter' ? 'charter' : 'shared'
    let f = pos(b.fromPos)
    let t = pos(b.toPos)
    const rp = pos(b.riderPos)

    // ---- centralised campus directory validation ----
    // The destination must be an ACTIVE, drop-off-eligible campus location
    // from the approved register; the pickup is either the rider's live GPS
    // position or an active pickup-eligible location. Coordinates for NAMED
    // locations are always taken from the directory — never trusted from the
    // client — and the register fare is computed from the destination's
    // approved classification.
    // (Historical rides keep their stored labels/coordinates untouched.)
    const dest = await resolveLocation(toLabel)
    if (!dest) {
      return NextResponse.json(
        { error: 'destination is not in the verified campus directory' },
        { status: 400 }
      )
    }
    if (!dest.dropoffEligible) {
      return NextResponse.json(
        { error: 'drop-off is not allowed at that location' },
        { status: 400 }
      )
    }
    t = { lat: dest.lat, lng: dest.lng }
    if (fromLabel === GPS_PICKUP_LABEL) {
      const p = rp ?? f
      if (!p) {
        return NextResponse.json(
          { error: 'GPS pickup requires your location — enable location or pick a campus location' },
          { status: 400 }
        )
      }
      f = p
    } else {
      const src = await resolveLocation(fromLabel)
      if (!src) {
        return NextResponse.json(
          { error: 'pickup is not in the verified campus directory' },
          { status: 400 }
        )
      }
      if (!src.pickupEligible) {
        return NextResponse.json(
          { error: 'pickup is not allowed at that location' },
          { status: 400 }
        )
      }
      f = { lat: src.lat, lng: src.lng }
    }

    // One active booking per rider: no second request while an existing
    // request / reserved seat / confirmed seat is live.
    const existingMine = await db.ride.findFirst({
      where: { riderId: session.user.id, status: { in: ACTIVE_FOR_RIDER } },
    })
    if (!existingMine) {
      const activeSeat = await db.passenger.findFirst({
        where: { riderId: session.user.id, status: { in: ['pending', 'hold', 'confirmed'] } },
      })
      if (activeSeat) {
        const seatRide = await db.ride.findUnique({ where: { id: activeSeat.rideId } })
        if (seatRide && ACTIVE_FOR_RIDER.includes(seatRide.status)) {
          return NextResponse.json(
            { error: 'you already have an active booking' },
            { status: 409 }
          )
        }
      }
    } else {
      return NextResponse.json({ error: 'you already have an active request' }, { status: 409 })
    }

    // Choose Your Driver: a specific approved, online, non-busy driver.
    let targetedDriverId: string | null = null
    let targetDriver: { vehicle: string } | null = null
    if (b.targetedDriverId != null) {
      targetedDriverId = String(b.targetedDriverId)
      const target = await db.driver.findUnique({ where: { id: targetedDriverId } })
      if (!target || !driverIsEffectivelyOnline(target) || target.suspended) {
        return NextResponse.json({ error: 'that driver is not available' }, { status: 409 })
      }
      targetDriver = target
      const busy = await db.ride.findFirst({
        where: { driverId: targetedDriverId, status: { in: ACTIVE_FOR_DRIVER } },
      })
      if (busy) {
        // The selected driver is driving. For a SHARED request we still try
        // to join that driver's existing shared trip when the route is
        // compatible; anything else is unavailable.
        if (tripType === 'shared' && busy.tripType === 'shared' && busy.status === 'accepted') {
          const joined = await tryJoinTrip(busy, session.user.id, session.user.name, {
            label: fromLabel,
            lat: f?.lat ?? null,
            lng: f?.lng ?? null,
          }, {
            label: toLabel,
            lat: t?.lat ?? null,
            lng: t?.lng ?? null,
          }, sharedFare(dest.fareClass))
          if (joined.ok) return NextResponse.json({ ok: true, joined: true, rideId: busy.id })
          return NextResponse.json(
            { error: `that driver's current trip does not match your route — ${joined.reason}` },
            { status: 409 }
          )
        }
        return NextResponse.json({ error: 'that driver is on a trip right now' }, { status: 409 })
      }
    }

    // Shared matching: find an accepted shared trip with free seats whose
    // route is compatible with this request. The driver must approve the
    // join before the seat is reserved.
    if (tripType === 'shared') {
      const candidates = await db.ride.findMany({
        where: {
          tripType: 'shared',
          status: 'accepted',
          createdAt: { gt: new Date(Date.now() - JOIN_WINDOW_MS) },
        },
        orderBy: { createdAt: 'asc' },
        take: 50,
      })
      // Prefer the fullest compatible trip (closest to departure).
      for (const cand of [...candidates].sort((a, z) => z.capacity - a.capacity)) {
        const driver = cand.driverId
          ? await db.driver.findUnique({ where: { id: cand.driverId } })
          : null
        if (
          !driver ||
          !driver.approved ||
          driver.suspended ||
          !driverIsEffectivelyOnline(driver)
        ) {
          continue
        }
        if (targetedDriverId && cand.driverId !== targetedDriverId) continue
        const joined = await tryJoinTrip(cand, session.user.id, session.user.name, {
          label: fromLabel,
          lat: f?.lat ?? null,
          lng: f?.lng ?? null,
        }, {
          label: toLabel,
          lat: t?.lat ?? null,
          lng: t?.lng ?? null,
        }, sharedFare(dest.fareClass))
        if (joined.ok) {
          await emitUpdate()
          return NextResponse.json({ ok: true, joined: true, rideId: cand.id })
        }
      }
    }

    // ---- REGISTER FARE (server-side, single source of truth) ----
    // Shared: the fixed individual passenger fare for this destination.
    // Charter: the approved whole-vehicle fare for the target driver's
    // vehicle (Choose-Your-Driver), or 0 = "set from the accepting driver's
    // vehicle" for a broadcast charter (fixed when the rider accepts an
    // offer / the driver accepts the request — never client-side).
    let fare: number
    if (tripType === 'shared') {
      fare = sharedFare(dest.fareClass)
    } else if (targetDriver) {
      const cf = charterFare(targetDriver.vehicle, dest.fareClass)
      if (cf == null) {
        return NextResponse.json(
          { error: 'charter is not available for that vehicle — the approved charter schedule covers Keke, Car and Shuttle' },
          { status: 400 }
        )
      }
      fare = cf
    } else {
      fare = 0 // broadcast charter: fixed at acceptance from the vehicle type
    }

    // Reject manipulated frontend prices: a submitted fare that does not
    // match the approved register fare is refused outright (localStorage /
    // browser calculations are never proof of a valid fare).
    if (
      b.fare != null &&
      Number.isFinite(Number(b.fare)) &&
      Math.round(Number(b.fare)) !== fare
    ) {
      return NextResponse.json(
        { error: 'fare is fixed by the university destination register — it cannot be set from the browser' },
        { status: 400 }
      )
    }

    const ride = await db.ride.create({
      data: {
        riderId: session.user.id, // ownership from the session
        targetedDriverId,
        tripType,
        capacity: tripType === 'charter' ? 1 : 0, // set from the vehicle when a driver accepts
        fromLabel,
        toLabel,
        fromLat: f?.lat ?? null,
        fromLng: f?.lng ?? null,
        toLat: t?.lat ?? null,
        toLng: t?.lng ?? null,
        riderLat: rp?.lat ?? null,
        riderLng: rp?.lng ?? null,
        fare,
        status: targetedDriverId ? 'pending' : 'open',
      },
    })
    // The initiating rider's own seat request, awaiting a driver. The fare
    // snapshot is the register fare for THIS destination.
    await db.passenger.create({
      data: {
        rideId: ride.id,
        riderId: session.user.id,
        fromLabel,
        fromLat: f?.lat ?? null,
        fromLng: f?.lng ?? null,
        toLabel,
        toLat: t?.lat ?? null,
        toLng: t?.lng ?? null,
        fare,
        status: 'pending',
      },
    })
    await emitUpdate()

    // Background push: notify ONLY the selected driver about the new trip
    // request — broadcast trips (no targeted driver) notify nobody. Sent
    // after the ride row is confirmed in the DB; push failures never
    // affect the ride itself.
    if (targetedDriverId) {
      try {
        await pushToUser(targetedDriverId, {
          id: `request:${ride.id}`,
          type: 'new-request',
          title: tripType === 'charter' ? 'New Charter Request' : 'New Ride Request',
          body: `${session.user.name} ${tripType === 'charter' ? 'wants to charter your vehicle' : 'offers'} \u20a6${fare} \u00b7 ${fromLabel} \u2192 ${toLabel}`,
          vibrate: [300, 150, 300],
        })
      } catch {
        /* best-effort */
      }
    }

    // Email/SMS trip notifications through the notification gateway —
    // fire-and-forget, exactly like push: a provider outage can never
    // affect the booking itself. ride_booked confirms the request to the
    // rider; a Choose-Your-Driver booking also SMSes the targeted driver.
    notifyAsync(rideNotifyFromDb(ride, 'ride_booked'))
    if (targetedDriverId) {
      notifyAsync(rideNotifyFromDb(ride, 'ride_requested'))
    }

    return NextResponse.json({ ok: true, rideId: ride.id })
  } catch {
    return NextResponse.json({ error: 'failed to create ride' }, { status: 500 })
  }
}

// Creates a 'pending' join request on an accepted shared trip. Never
// reserves the seat — the driver must approve first (acceptPassenger).
// `fare` is the register fare for the JOINER'S OWN destination — every
// passenger pays the full individual fare for the destination they chose.
async function tryJoinTrip(
  trip: { id: string; capacity: number },
  riderId: string,
  riderName: string,
  from: { label: string; lat: number | null; lng: number | null },
  to: { label: string; lat: number | null; lng: number | null },
  fare: number
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const passengers = await db.passenger.findMany({ where: { rideId: trip.id } })
  const occupied = passengers.filter((p) => p.status === 'confirmed' || p.status === 'hold').length
  if (occupied >= trip.capacity) return { ok: false, reason: 'trip is full' }
  if (passengers.some((p) => p.riderId === riderId && ['pending', 'hold', 'confirmed'].includes(p.status))) {
    return { ok: false, reason: 'you already have a seat request on this trip' }
  }
  const ride = await db.ride.findUnique({ where: { id: trip.id } })
  if (!ride) return { ok: false, reason: 'trip not found' }
  const compat = sharedTripCompatible({ ride, passengers, from, to })
  if (!compat.ok) return { ok: false, reason: compat.reason }
  try {
    await db.passenger.create({
      data: {
        rideId: trip.id,
        riderId,
        fromLabel: from.label,
        fromLat: from.lat,
        fromLng: from.lng,
        toLabel: to.label,
        toLat: to.lat,
        toLng: to.lng,
        fare,
        status: 'pending',
      },
    })
  } catch {
    return { ok: false, reason: 'you already have a seat request on this trip' }
  }
  // Push the driver: a passenger wants to join their shared trip.
  if (ride.driverId) {
    try {
      await pushToUser(ride.driverId, {
        id: `join:${trip.id}:${riderId}`,
        type: 'join-request',
        title: 'Passenger wants to join your trip',
        body: `${riderName} \u00b7 ${from.label} \u2192 ${to.label} \u00b7 ${compat.ok ? (compat.detourM != null ? `+${compat.detourM}m detour` : 'on your route') : ''}`,
        vibrate: [300, 150, 300],
      })
    } catch {
      /* best-effort */
    }
  }
  return { ok: true }
}

// Refund any successful payment tied to a passenger (cancellation before
// departure) and fail pending ones. Seats are always released by the caller.
async function refundPassengerPayments(passengerIds: string[]) {
  if (!passengerIds.length) return
  const passengers = await db.passenger.findMany({ where: { id: { in: passengerIds } } })
  const paymentIds = passengers.map((p) => p.paymentId).filter(Boolean) as string[]
  for (const pid of paymentIds) {
    const pay = await db.payment.findUnique({ where: { id: pid } })
    if (!pay) continue
    if (pay.status === 'success') {
      await db.payment.update({ where: { id: pid }, data: { status: 'refunded', gatewayStatus: 'refunded-before-departure' } })
    } else if (pay.status === 'pending') {
      await db.payment.update({ where: { id: pid }, data: { status: 'failed', gatewayStatus: 'cancelled-before-payment' } })
    }
  }
}

// PATCH /api/rides — trusted, ownership-checked state transitions.
// body: { id, action, ... }
// Every action validates BOTH the authenticated caller and the current ride
// status; protected fields (driverId, ownership, fare, payment state) are
// never accepted from the client. Conditional updates and interactive
// transactions make transitions atomic — two passengers racing for the final
// seat, or a driver racing a cancellation, can never both succeed.
export async function PATCH(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  const me = session.user
  const myDriver = session.driver
  try {
    const b = await req.json()
    const id = String(b.id ?? '')
    if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
    const ride = await db.ride.findUnique({ where: { id } })
    if (!ride) return NextResponse.json({ error: 'ride not found' }, { status: 404 })

    switch (b.action) {
      // Rider accepts a driver's offer on their own open ride.
      case 'accept': {
        if (ride.status !== 'open') {
          return NextResponse.json({ error: 'ride is not open' }, { status: 409 })
        }
        if (ride.riderId !== me.id) {
          return NextResponse.json({ error: 'only the rider can accept an offer' }, { status: 403 })
        }
        const driverId = String(b.driverId ?? '')
        const offer = await db.offer.findUnique({
          where: { rideId_driverId: { rideId: id, driverId } },
        })
        if (!offer) {
          return NextResponse.json({ error: 'no such offer on this ride' }, { status: 409 })
        }
        const driver = await db.driver.findUnique({ where: { id: driverId } })
        if (!driver || !driver.approved || driver.suspended) {
          return NextResponse.json({ error: 'driver is not approved' }, { status: 409 })
        }
        const busy = await db.ride.findFirst({
          where: { driverId, status: { in: ACTIVE_FOR_DRIVER } },
        })
        if (busy) {
          return NextResponse.json({ error: 'driver is already on a trip' }, { status: 409 })
        }
        const capacity =
          ride.tripType === 'charter' ? 1 : vehicleCapacity(driver.vehicle)
        // Atomic: only succeeds if the ride is still open. The vehicle is
        // now reserved for THIS booking type until the journey completes or
        // is properly cancelled. The offer price was computed server-side
        // from the approved register (see /api/rides/offers) — the rider's
        // acceptance records it as the fare snapshot.
        const res = await db.ride.updateMany({
          where: { id, status: 'open' },
          data: {
            status: 'accepted',
            driverId,
            price: offer.price,
            fare: offer.price,
            capacity,
          },
        })
        if (res.count === 0) {
          return NextResponse.json({ error: 'ride was just taken' }, { status: 409 })
        }
        // The initiating rider's seat is now reserved pending payment.
        await db.passenger.updateMany({
          where: { rideId: id, riderId: me.id, status: 'pending' },
          data: { status: 'hold', fare: offer.price },
        })
        // Background push: tell the winning driver their offer was
        // accepted (they may be waiting in another tab or on their phone).
        try {
          await pushToUser(driverId, {
            id: `accepted:${id}`,
            type: 'counter-accepted',
            title: 'Your Offer Was Accepted!',
            body: `${me.name} accepted your \u20a6${offer.price} offer \u00b7 ${ride.fromLabel} \u2192 ${ride.toLabel}. Head to the pickup.`,
            vibrate: [200, 100, 200],
          })
        } catch {
          /* best-effort */
        }
        // Gateway email/SMS: confirm the acceptance to both parties.
        notifyAsync(
          rideNotifyFromDb(
            { ...ride, driverId, price: offer.price, fare: offer.price },
            'ride_accepted'
          )
        )
        break
      }

      // The selected driver accepts a Choose-Your-Driver request.
      case 'acceptDirect': {
        if (ride.status !== 'pending' || !ride.targetedDriverId) {
          return NextResponse.json({ error: 'no direct request pending' }, { status: 409 })
        }
        if (!myDriver || ride.targetedDriverId !== me.id) {
          return NextResponse.json({ error: 'this request was sent to another driver' }, { status: 403 })
        }
        if (!myDriver.approved || myDriver.suspended) {
          return NextResponse.json({ error: 'you are not an approved driver' }, { status: 403 })
        }
        if (!driverIsEffectivelyOnline(myDriver)) {
          return NextResponse.json({ error: 'go online to accept rides' }, { status: 409 })
        }
        const capacity =
          ride.tripType === 'charter' ? 1 : vehicleCapacity(myDriver.vehicle)
        // REGISTER FARE for this acceptance, recomputed server-side from the
        // destination's approved classification and THIS driver's vehicle:
        //   shared  — fixed individual passenger fare (₦150/₦200)
        //   charter — approved whole-vehicle fare (Keke/Car/Shuttle × class)
        // Drivers cannot negotiate or modify it.
        const destRow = await resolveLocation(ride.toLabel)
        const destClass = destRow?.fareClass ?? (ride.fare >= 200 ? 'higher' : 'standard')
        const regFare =
          ride.tripType === 'charter'
            ? charterFare(myDriver.vehicle, destClass)
            : sharedFare(destClass)
        if (regFare == null) {
          return NextResponse.json(
            { error: 'charter is not available for your vehicle — the approved charter schedule covers Keke, Car and Shuttle' },
            { status: 409 }
          )
        }
        // Transaction: re-check the driver is free, then atomically claim.
        const claimed = await db.$transaction(async (tx) => {
          const busy = await tx.ride.findFirst({
            where: { driverId: me.id, status: { in: ACTIVE_FOR_DRIVER } },
          })
          if (busy) return false
          const res = await tx.ride.updateMany({
            where: { id, status: 'pending', targetedDriverId: me.id },
            data: { status: 'accepted', driverId: me.id, price: regFare, fare: regFare, capacity },
          })
          if (res.count !== 1) return false
          await tx.passenger.updateMany({
            where: { rideId: id, status: 'pending' },
            data: { status: 'hold', fare: regFare },
          })
          return true
        })
        if (!claimed) {
          return NextResponse.json({ error: 'ride was just taken or you are busy' }, { status: 409 })
        }
        // Background push: tell the rider their price was accepted, with
        // the driver's details. Only sent after the claim is confirmed.
        try {
          const vehicleDesc = [
            myDriver.vehicleModel || myDriver.vehicle,
            myDriver.vehicleColour,
            myDriver.plate,
          ]
            .filter(Boolean)
            .join(' \u00b7 ')
          const isCharter = ride.tripType === 'charter'
          await pushToUser(ride.riderId, {
            id: `accepted:${id}`,
            type: isCharter ? 'charter-accepted' : 'offer-accepted',
            title: isCharter ? 'Your Charter Was Accepted!' : 'Your Ride Offer Has Been Accepted!',
            body: `${me.name} accepted your \u20a6${regFare} ${isCharter ? 'charter' : 'fare'} \u00b7 ${vehicleDesc} \u00b7 ${ride.fromLabel} \u2192 ${ride.toLabel}${isCharter ? '. Your vehicle is reserved — pay to confirm.' : ''}`,
            vibrate: [200, 100, 200],
          })
        } catch {
          /* best-effort */
        }
        // Gateway email/SMS: confirm the acceptance to both parties.
        notifyAsync(
          rideNotifyFromDb(
            { ...ride, driverId: me.id, price: regFare, fare: regFare },
            'ride_accepted'
          )
        )
        break
      }

      // The selected driver declines a direct request.
      case 'decline': {
        if (ride.status !== 'pending' || ride.targetedDriverId !== me.id) {
          return NextResponse.json({ error: 'not your request to decline' }, { status: 403 })
        }
        await db.ride.updateMany({
          where: { id, status: 'pending', targetedDriverId: me.id },
          data: { status: 'declined' },
        })
        await db.passenger.updateMany({
          where: { rideId: id, status: 'pending' },
          data: { status: 'cancelled' },
        })
        break
      }

      // Driver of an accepted SHARED trip approves an additional passenger.
      // ATOMIC seat reservation: confirmed + held seats are re-counted
      // inside the transaction, so two concurrent approvals for the final
      // seat can never both succeed.
      case 'acceptPassenger': {
        if (ride.status !== 'accepted' || ride.driverId !== me.id) {
          return NextResponse.json({ error: 'not your trip' }, { status: 403 })
        }
        if (ride.tripType !== 'shared') {
          return NextResponse.json({ error: 'charter bookings cannot take extra passengers' }, { status: 409 })
        }
        const passengerId = String(b.passengerId ?? '')
        const passenger = await db.passenger.findUnique({ where: { id: passengerId } })
        if (!passenger || passenger.rideId !== id || passenger.status !== 'pending') {
          return NextResponse.json({ error: 'no such join request' }, { status: 409 })
        }
        // REGISTER FARE for this seat: recomputed server-side from the
        // JOINER'S OWN destination classification — every passenger pays the
        // full individual fare for the destination they chose (never the
        // trip's anchor fare, never a divided fare).
        const seatDest = await resolveLocation(passenger.toLabel)
        const seatFare = seatDest ? sharedFare(seatDest.fareClass) : ride.price ?? ride.fare
        try {
          const seats = await db.$transaction(async (tx) => {
            const all = await tx.passenger.findMany({ where: { rideId: id } })
            const occupied = all.filter(
              (p) => p.status === 'confirmed' || p.status === 'hold'
            ).length
            if (occupied >= ride.capacity) throw new Error('full')
            const res = await tx.passenger.updateMany({
              where: { id: passengerId, status: 'pending' },
              data: { status: 'hold', fare: seatFare },
            })
            if (res.count === 0) throw new Error('gone')
            return occupied + 1
          })
          try {
            await pushToUser(passenger.riderId, {
              id: `joinok:${passengerId}`,
              type: 'join-accepted',
              title: 'You can join the shared trip!',
              body: `${me.name} approved your seat \u00b7 ${ride.fromLabel} \u2192 ${ride.toLabel}. Pay \u20a6${seatFare} to confirm it.`,
              vibrate: [200, 100, 200],
            })
          } catch {
            /* best-effort */
          }
          return NextResponse.json({ ok: true, seats })
        } catch (e) {
          const why = e instanceof Error ? e.message : ''
          return NextResponse.json(
            { error: why === 'full' ? 'trip is full — seat no longer available' : 'join request no longer available' },
            { status: 409 }
          )
        }
      }

      // Driver declines an additional passenger's join request.
      case 'declinePassenger': {
        if (ride.status !== 'accepted' || ride.driverId !== me.id) {
          return NextResponse.json({ error: 'not your trip' }, { status: 403 })
        }
        const passengerId = String(b.passengerId ?? '')
        const passenger = await db.passenger.findUnique({ where: { id: passengerId } })
        if (!passenger || passenger.rideId !== id) {
          return NextResponse.json({ error: 'no such join request' }, { status: 409 })
        }
        await db.passenger.updateMany({
          where: { id: passengerId, status: 'pending' },
          data: { status: 'cancelled' },
        })
        try {
          await pushToUser(passenger.riderId, {
            id: `joinno:${passengerId}`,
            type: 'trip-cancelled',
            title: 'Join request declined',
            body: `${me.name} could not add you to the ${ride.fromLabel} \u2192 ${ride.toLabel} trip.`,
          })
        } catch {
          /* best-effort */
        }
        break
      }

      // Rider cancels their own open/pending request, or releases their own
      // seat on an accepted (not started) shared trip. The initiating rider
      // cancelling an accepted trip cancels it for every passenger.
      case 'cancel': {
        // Driver-side cancellation of an accepted trip (before departure):
        // everyone is released and refunded.
        if (ride.driverId === me.id && ride.status === 'accepted') {
          const passengers = await db.passenger.findMany({ where: { rideId: id } })
          await db.$transaction(async (tx) => {
            await tx.ride.updateMany({
              where: { id, status: 'accepted' },
              data: { status: 'cancelled' },
            })
            await tx.passenger.updateMany({
              where: { rideId: id, status: { in: ['pending', 'hold', 'confirmed'] } },
              data: { status: 'cancelled' },
            })
          })
          await refundPassengerPayments(passengers.map((p) => p.id))
          for (const p of passengers.filter((x) => x.status === 'confirmed' || x.status === 'hold')) {
            try {
              await pushToUser(p.riderId, {
                id: `cancelled:${id}:${p.id}`,
                type: 'trip-cancelled',
                title: 'Your trip was cancelled',
                body: `The driver cancelled the ${ride.fromLabel} \u2192 ${ride.toLabel} trip. Any payment will be refunded.`,
              })
            } catch {
              /* best-effort */
            }
          }
          break
        }
        if (ride.riderId !== me.id) {
          return NextResponse.json({ error: 'only the rider can cancel' }, { status: 403 })
        }
        // Whole-trip cancellation while still unassigned.
        if (['open', 'pending'].includes(ride.status)) {
          const res = await db.ride.updateMany({
            where: { id, riderId: me.id, status: { in: ['open', 'pending'] } },
            data: { status: 'cancelled' },
          })
          if (res.count === 0) {
            return NextResponse.json({ error: 'ride can no longer be cancelled' }, { status: 409 })
          }
          await db.passenger.updateMany({
            where: { rideId: id, status: 'pending' },
            data: { status: 'cancelled' },
          })
          break
        }
        // Initiator cancels an accepted trip before it starts: release all
        // passengers with refunds.
        if (ride.status === 'accepted') {
          const passengers = await db.passenger.findMany({ where: { rideId: id } })
          await db.$transaction(async (tx) => {
            await tx.ride.updateMany({
              where: { id, status: 'accepted' },
              data: { status: 'cancelled' },
            })
            await tx.passenger.updateMany({
              where: { rideId: id, status: { in: ['pending', 'hold', 'confirmed'] } },
              data: { status: 'cancelled' },
            })
          })
          await refundPassengerPayments(passengers.map((p) => p.id))
          if (ride.driverId) {
            try {
              await pushToUser(ride.driverId, {
                id: `cancelled:${id}`,
                type: 'trip-cancelled',
                title: 'Your trip was cancelled',
                body: `The rider cancelled the ${ride.fromLabel} \u2192 ${ride.toLabel} trip.`,
              })
            } catch {
              /* best-effort */
            }
            // Gateway SMS: free the driver's queue — the trip is no longer
            // waiting for them.
            notifyAsync(rideNotifyFromDb(ride, 'ride_cancelled'))
          }
          break
        }
        return NextResponse.json({ error: 'ride can no longer be cancelled' }, { status: 409 })
      }

      // A JOINING passenger releases their own seat on an accepted (not
      // started) shared trip. The trip itself continues for the others.
      case 'cancelSeat': {
        const passengerId = String(b.passengerId ?? '')
        const passenger = await db.passenger.findUnique({ where: { id: passengerId } })
        if (!passenger || passenger.rideId !== id || passenger.riderId !== me.id) {
          return NextResponse.json({ error: 'not your seat' }, { status: 403 })
        }
        if (ride.status !== 'accepted') {
          return NextResponse.json({ error: 'seat can no longer be cancelled' }, { status: 409 })
        }
        const res = await db.passenger.updateMany({
          where: { id: passengerId, status: { in: ['pending', 'hold', 'confirmed'] } },
          data: { status: 'cancelled' },
        })
        if (res.count === 0) {
          return NextResponse.json({ error: 'seat can no longer be cancelled' }, { status: 409 })
        }
        await refundPassengerPayments([passengerId])
        if (ride.driverId) {
          try {
            await pushToUser(ride.driverId, {
              id: `seatcancelled:${passengerId}`,
              type: 'trip-cancelled',
              title: 'A passenger dropped out',
              body: `A seat opened up on your ${ride.fromLabel} \u2192 ${ride.toLabel} trip.`,
            })
          } catch {
            /* best-effort */
          }
        }
        break
      }

      // Assigned driver starts the trip. A shared vehicle departs ONLY when
      // every seat is confirmed (paid); a charter departs only once its
      // booking is paid. Re-checked atomically against the passenger table.
      case 'start': {
        let why = 'you cannot start this ride'
        const ok = await db.$transaction(async (tx) => {
          const r = await tx.ride.findUnique({ where: { id } })
          if (!r || r.driverId !== me.id || r.status !== 'accepted') return false
          const all = await tx.passenger.findMany({ where: { rideId: id } })
          const confirmed = all.filter((p) => p.status === 'confirmed').length
          const needed = r.tripType === 'charter' ? 1 : r.capacity
          if (confirmed < needed) {
            why =
              r.tripType === 'charter'
                ? 'the charter booking must be paid before departure'
                : `shared trips depart only when full — ${confirmed} of ${needed} seats confirmed`
            return false
          }
          const res = await tx.ride.updateMany({
            where: { id, driverId: me.id, status: 'accepted' },
            data: { status: 'started', startedAt: new Date() },
          })
          if (res.count === 0) return false
          // Any join requests that were never decided are released.
          await tx.passenger.updateMany({
            where: { rideId: id, status: 'pending' },
            data: { status: 'cancelled' },
          })
          return true
        })
        if (!ok) {
          return NextResponse.json({ error: why }, { status: 409 })
        }
        // Gateway SMS/email: tell the rider the driver has arrived and the
        // trip started.
        notifyAsync(rideNotifyFromDb(ride, 'driver_arrived'))
        break
      }

      // Assigned driver completes the trip: seats close, the driver returns
      // to the general available pool (if still online), passengers rate.
      case 'complete': {
        // The ONLY transition that marks a journey completed — recorded
        // with its completion timestamp for the accountability records.
        // A successful payment alone never completes a journey.
        const completedAt = new Date()
        const res = await db.ride.updateMany({
          where: { id, driverId: me.id, status: 'started' },
          data: { status: 'done', price: ride.price ?? ride.fare, completedAt },
        })
        if (res.count === 0) {
          return NextResponse.json({ error: 'you cannot complete this ride' }, { status: 403 })
        }
        const passengers = await db.passenger.findMany({
          where: { rideId: id, status: 'confirmed' },
        })
        for (const p of passengers) {
          try {
            await pushToUser(p.riderId, {
              id: `done:${id}:${p.id}`,
              type: 'trip-completed',
              title: 'Ride completed successfully',
              body: `Your ${ride.fromLabel} \u2192 ${ride.toLabel} trip is complete. Rate your ride in the app.`,
            })
          } catch {
            /* best-effort */
          }
        }
        // Gateway email to the initiating rider (joining passengers get the
        // push above and can rate in-app).
        notifyAsync(rideNotifyFromDb(ride, 'ride_completed'))
        break
      }

      // A passenger rates their completed trip (once, per seat).
      case 'rate': {
        const rating = Math.min(5, Math.max(1, Math.round(Number(b.rating) || 0)))
        if (!rating) return NextResponse.json({ error: 'invalid rating' }, { status: 400 })
        const passenger = await db.passenger.findUnique({
          where: { rideId_riderId: { rideId: id, riderId: me.id } },
        })
        if (!passenger || ride.status !== 'done' || passenger.rating != null) {
          return NextResponse.json({ error: 'cannot rate this ride' }, { status: 403 })
        }
        await db.$transaction(async (tx) => {
          await tx.passenger.update({ where: { id: passenger.id }, data: { rating } })
          await tx.ride.update({ where: { id }, data: { rating } })
        })
        break
      }

      default:
        return NextResponse.json({ error: 'unknown action' }, { status: 400 })
    }

    await emitUpdate()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to update ride' }, { status: 500 })
  }
}
