import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'

// PATCH /api/admin/drivers — approve, suspend, reinstate or DELETE a driver.
// ADMIN ONLY. This is the single place where driver approval changes.
export async function PATCH(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  // School administrators AND the platform owner (highest privileges);
  // riders/drivers/unauthorised users are rejected.
  if (!session.user.isAdmin && !session.user.isOwner) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const b = await req.json()
    const driverId = String(b.driverId ?? '')
    if (!driverId) return NextResponse.json({ error: 'driverId required' }, { status: 400 })
    const driver = await db.driver.findUnique({ where: { id: driverId } })
    if (!driver) return NextResponse.json({ error: 'driver not found' }, { status: 404 })

    // Delete a driver profile for good: the driver record, their offers and
    // the rides they took part in (as driver) go with it. The underlying
    // user account is kept — the person can still ride or re-register.
    if (b.delete === true) {
      await db.offer.deleteMany({ where: { driverId } })
      await db.ride.deleteMany({ where: { driverId } })
      await db.driver.delete({ where: { id: driverId } })
      await emitUpdate()
      return NextResponse.json({ ok: true, deleted: true })
    }

    const data: { approved?: boolean; suspended?: boolean; isOnline?: boolean } = {}
    if (typeof b.approved === 'boolean') {
      data.approved = b.approved
      if (!b.approved) data.isOnline = false // unapproved drivers go offline
    }
    if (typeof b.suspended === 'boolean') {
      data.suspended = b.suspended
      if (b.suspended) data.isOnline = false // suspended drivers go offline
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: 'nothing to change' }, { status: 400 })
    }
    await db.driver.update({ where: { id: driverId }, data })
    await emitUpdate()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to update driver' }, { status: 500 })
  }
}
