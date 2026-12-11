import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import { buildJourneyRecords, type JourneyRecord } from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// GET /api/driver/transactions — the signed-in driver's own transaction
// history: one record per registered student transported on each of their
// journeys (every passenger's matriculation number shown separately).
//
// Access control (§10): drivers only ever receive records for journeys
// ASSIGNED TO THEM (driverId = session user). They cannot query another
// driver's journeys, unassigned bookings or student profiles.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.driver) {
    return NextResponse.json({ error: 'drivers only' }, { status: 403 })
  }
  try {
    const records = await buildJourneyRecords({ driverId: session.user.id })
    const payload: {
      transactions: JourneyRecord[]
      earnings: { gross: number; payout: number }
    } = {
      transactions: records,
      earnings: await driverEarnings(session.user.id),
    }
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ error: 'failed to load transactions' }, { status: 500 })
  }
}

async function driverEarnings(driverId: string) {
  const rides = await db.ride.findMany({
    where: { driverId },
    select: { id: true },
  })
  const pays = rides.length
    ? await db.payment.findMany({
        where: { rideId: { in: rides.map((r) => r.id) }, status: 'success' },
      })
    : []
  return {
    gross: pays.reduce((t, p) => t + p.amount, 0),
    payout: pays.reduce((t, p) => t + p.driverPayout, 0),
  }
}
