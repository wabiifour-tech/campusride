import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ownerGuard } from '@/lib/rundrive/owner'
import { deptFromMatric } from '@/lib/rundrive/auth'
import { driverIsEffectivelyOnline } from '@/lib/rundrive/auth'

export const dynamic = 'force-dynamic'

// GET /api/owner/people — platform-wide account oversight for the Rider
// Management (§6 nav), Driver Management (§7 nav) and Vehicle Management
// (§8 nav) console sections. Bank account numbers are MASKED before they
// leave the server; rider matriculation numbers are only shown inside the
// owner console (never in public rider/driver interfaces).
export async function GET() {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const [users, drivers, rides, passengers] = await Promise.all([
      db.user.findMany({ orderBy: { createdAt: 'desc' }, take: 2000 }),
      db.driver.findMany({ orderBy: { createdAt: 'desc' } }),
      db.ride.findMany({ select: { id: true, riderId: true, driverId: true, status: true } }),
      db.passenger.findMany({ select: { riderId: true, rideId: true, status: true } }),
    ])
    const driverIds = new Set(drivers.map((d) => d.id))
    const rideStatusById = new Map(rides.map((r) => [r.id, r.status]))

    // Rider accounts: non-driver, non-staff/owner users (shown separately).
    const riders = users
      .filter((u) => !driverIds.has(u.id))
      .map((u) => {
        const mine = passengers.filter((p) => p.riderId === u.id)
        const done = mine.filter(
          (p) => rideStatusById.get(p.rideId) === 'done' && p.status === 'confirmed'
        )
        return {
          id: u.id,
          name: u.name,
          matricNo: u.matricNo,
          department: deptFromMatric(u.matricNo),
          accountStatus: u.isAdmin ? 'school-administrator' : u.isOwner ? 'owner' : 'active',
          createdAt: u.createdAt.getTime(),
          bookings: mine.length,
          completedJourneys: done.length,
        }
      })

    const driversOut = drivers.map((d) => {
      const user = users.find((u) => u.id === d.id)
      const mine = rides.filter((r) => r.driverId === d.id)
      const done = mine.filter((r) => r.status === 'done')
      return {
        id: d.id,
        name: user?.name ?? 'Unknown driver',
        vehicle: d.vehicle,
        plate: d.plate,
        vehicleModel: d.vehicleModel,
        vehicleColour: d.vehicleColour,
        approved: d.approved,
        suspended: d.suspended,
        online: driverIsEffectivelyOnline(d),
        lastSeenAt: d.lastSeenAt?.getTime() ?? null,
        bankName: d.bankName,
        // MASKED — full account numbers never leave the server (§7).
        accountNumberMasked: d.accountNumber
          ? `•••• ${d.accountNumber.slice(-4)}`
          : null,
        accountName: d.accountName,
        createdAt: d.createdAt.getTime(),
        journeys: mine.length,
        completedJourneys: done.length,
      }
    })

    // Vehicle Management view: one row per registered vehicle, grouped by
    // the driver that operates it (a driver registers one vehicle today).
    const vehicles = driversOut.map((d) => ({
      driverId: d.id,
      driverName: d.name,
      vehicleType: d.vehicle,
      plate: d.plate,
      model: d.vehicleModel,
      colour: d.vehicleColour,
      approved: d.approved,
      suspended: d.suspended,
      journeys: d.journeys,
      completedJourneys: d.completedJourneys,
    }))

    return NextResponse.json({ riders, drivers: driversOut, vehicles })
  } catch {
    return NextResponse.json({ error: 'people failed' }, { status: 500 })
  }
}
