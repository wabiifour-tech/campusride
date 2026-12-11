import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { resolveLocation } from '@/lib/rundrive/directory'
import { charterFare, sharedFare } from '@/lib/rundrive/fees'

// POST /api/rides/offers — an APPROVED driver makes an offer on an OPEN
// broadcast ride. Identity comes from the session; driverId from the body is
// ignored.
//
// THE PRICE IS ALWAYS COMPUTED SERVER-SIDE from the university-approved
// destination register — a price submitted by the browser is never trusted
// and never stored:
//   shared  — the fixed individual passenger fare for the ride's destination
//             (₦150 standard / ₦200 higher), identical for every driver;
//   charter — the approved whole-vehicle fare for THIS driver's vehicle type
//             (Keke ₦450/₦600 · Car ₦900/₦1,200 · Shuttle ₦1,200/₦1,800).
// Drivers cannot negotiate, increase or decrease fares.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  const myDriver = session.driver
  try {
    const { rideId } = await req.json()
    if (!rideId) return NextResponse.json({ error: 'rideId required' }, { status: 400 })

    if (!myDriver || !myDriver.approved || myDriver.suspended) {
      return NextResponse.json({ error: 'only approved drivers can make offers' }, { status: 403 })
    }

    const ride = await db.ride.findUnique({ where: { id: rideId } })
    if (!ride || ride.status !== 'open') {
      return NextResponse.json({ error: 'ride is not open' }, { status: 409 })
    }
    if (ride.riderId === session.user.id) {
      return NextResponse.json({ error: 'cannot offer on your own ride' }, { status: 409 })
    }
    if (ride.targetedDriverId) {
      return NextResponse.json({ error: 'this ride was sent to a specific driver' }, { status: 409 })
    }
    const busy = await db.ride.findFirst({
      where: { driverId: session.user.id, status: { in: ['accepted', 'started'] } },
    })
    if (busy) {
      return NextResponse.json({ error: 'you are already on a trip' }, { status: 409 })
    }

    // REGISTER PRICE for this driver + this ride's destination.
    const dest = await resolveLocation(ride.toLabel)
    if (!dest) {
      return NextResponse.json(
        { error: 'the destination is no longer in the active campus directory' },
        { status: 409 }
      )
    }
    let price: number
    if (ride.tripType === 'charter') {
      const cf = charterFare(myDriver.vehicle, dest.fareClass)
      if (cf == null) {
        return NextResponse.json(
          { error: 'charter is not available for your vehicle — the approved charter schedule covers Keke, Car and Shuttle' },
          { status: 403 }
        )
      }
      price = cf
    } else {
      price = sharedFare(dest.fareClass)
    }

    await db.offer.upsert({
      where: { rideId_driverId: { rideId, driverId: session.user.id } },
      create: { rideId, driverId: session.user.id, price },
      update: { price },
    })
    await emitUpdate()
    return NextResponse.json({ ok: true, price })
  } catch {
    return NextResponse.json({ error: 'failed to send offer' }, { status: 500 })
  }
}
