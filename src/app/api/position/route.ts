import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'

// POST /api/position — live GPS push. Only accepted from a session user who
// is a participant (rider or assigned/targeted driver) of an ACTIVE ride.
// When the ride ends the server stops recording positions entirely.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const { rideId, lat, lng } = await req.json()
    if (typeof lat !== 'number' || typeof lng !== 'number' || !isFinite(lat) || !isFinite(lng)) {
      return NextResponse.json({ error: 'invalid coordinates' }, { status: 400 })
    }
    if (!rideId) return NextResponse.json({ error: 'rideId required' }, { status: 400 })

    const ride = await db.ride.findUnique({ where: { id: rideId } })
    if (!ride || !['pending', 'open', 'accepted', 'started'].includes(ride.status)) {
      return NextResponse.json({ ok: true, updated: false })
    }

    const uid = session.user.id
    if (ride.riderId === uid) {
      await db.ride.update({ where: { id: rideId }, data: { riderLat: lat, riderLng: lng } })
    } else if (ride.driverId === uid || ride.targetedDriverId === uid) {
      // Driver telemetry doubles as the online heartbeat.
      await db.ride.update({ where: { id: rideId }, data: { driverLat: lat, driverLng: lng } })
      await db.driver.update({ where: { id: uid }, data: { lastSeenAt: new Date(), lat, lng } })
    } else {
      // Not a participant: never record, never confirm.
      return NextResponse.json({ ok: true, updated: false })
    }
    await emitUpdate()
    return NextResponse.json({ ok: true, updated: true })
  } catch {
    return NextResponse.json({ error: 'failed to update position' }, { status: 500 })
  }
}
