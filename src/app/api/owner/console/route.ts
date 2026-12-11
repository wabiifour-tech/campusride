import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import {
  buildJourneyRecords,
  monitoringStats,
  logAudit,
  pruneAuditLogs,
  AUDIT_RETENTION_DAYS,
  type JourneyRecord,
  type MonitoringStats,
} from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// GET /api/owner/console — the Owner & Developer Console (§9).
//
// OWNER ONLY (a role granted exclusively through the owner code — school
// administrators are deliberately excluded). Provides platform-wide
// oversight of the Student Transportation Accountability System:
// record volumes, driver transaction summaries, matric-number
// associations, integrity checks and the administrative access log.
// Each console view is itself audit-logged, and the audit log is pruned
// to the retention window on every open.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isOwner) {
    return NextResponse.json({ error: 'owner access required' }, { status: 403 })
  }
  try {
    const pruned = await pruneAuditLogs()
    const [records, drivers, riders, admins] = await Promise.all([
      buildJourneyRecords({}),
      db.driver.findMany(),
      db.user.findMany({ where: { matricNo: { not: null } }, select: { id: true, matricNo: true } }),
      db.user.findMany({ where: { isAdmin: true }, select: { id: true, name: true } }),
    ])
    const stats = await monitoringStats(records)
    const users = await db.user.findMany({ select: { id: true, name: true } })
    const nameById = new Map(users.map((u) => [u.id, u.name]))

    // ---- driver transaction summaries (owner oversight §9) ----
    const byDriver = new Map<
      string,
      { driverId: string; driverName: string; journeys: Set<string>; students: Set<string>; gross: number; payout: number }
    >()
    for (const r of records) {
      if (!r.driverId) continue
      let d = byDriver.get(r.driverId)
      if (!d) {
        d = { driverId: r.driverId, driverName: r.driverName, journeys: new Set(), students: new Set(), gross: 0, payout: 0 }
        byDriver.set(r.driverId, d)
      }
      d.journeys.add(r.journeyRef)
      if (r.journeyStatus === 'done' && r.bookingStatus === 'confirmed') {
        d.students.add(r.studentId)
        d.gross += r.fare
      }
    }
    const driverSummaries = [...byDriver.values()]
      .map((d) => ({
        driverId: d.driverId,
        driverName: d.driverName,
        journeys: d.journeys.size,
        studentsTransported: d.students.size,
        grossFares: d.gross,
      }))
      .sort((a, b) => b.journeys - a.journeys)

    // Payout totals come from settled payments (settlement ledger).
    const payments = await db.payment.findMany({ where: { status: 'success' } })
    const payoutTotal = payments.reduce((t, p) => t + p.driverPayout, 0)

    // ---- integrity checks: records that would be inconsistent ----
    const completedNoPassengers = records.filter(
      (r) => r.journeyStatus === 'done' && r.bookingStatus !== 'confirmed'
    )
    const confirmedUnpaid = records.filter(
      (r) => r.bookingStatus === 'confirmed' && r.paymentStatus !== 'success'
    )
    // Bookings whose journey row no longer exists (should be zero — rides
    // are only deleted together with their passengers).
    const orphanBookings = (
      (await db.$queryRawUnsafe(
        `SELECT COUNT(*) AS n FROM \"Passenger\" p LEFT JOIN \"Ride\" r ON p.\"rideId\" = r.\"id\" WHERE r.\"id\" IS NULL`
      )) as { n: number | bigint }[]
    )[0]?.n ?? 0

    // ---- administrative access log (§9 / §10) ----
    const audit = await db.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    await logAudit(session.user.id, 'owner-view', 'Owner & Developer Console opened')

    const payload = {
      totals: {
        riderAccounts: (await db.user.count()) - drivers.length,
        ridersWithMatric: riders.length,
        registeredDrivers: drivers.length,
        schoolAdministrators: admins.length,
        journeys: stats.completedJourneys + stats.activeJourneys + stats.cancelledJourneys,
        completedJourneys: stats.completedJourneys,
        activeJourneys: stats.activeJourneys,
        cancelledJourneys: stats.cancelledJourneys,
        sharedJourneys: stats.sharedJourneys,
        charterJourneys: stats.charterJourneys,
        bookingRecords: records.length,
        studentsTransported: stats.studentsTransported,
        grossFares: payments.reduce((t, p) => t + p.amount, 0),
        driverPayouts: payoutTotal,
        platformRevenue: payments.reduce((t, p) => t + p.platformFee, 0),
      },
      driverSummaries,
      matricAssociations: {
        riderAccountsWithMatric: riders.length,
        bookingRecordsLinkedToMatric: records.filter((r) => r.studentMatric).length,
        bookingRecordsWithoutMatric: records.filter((r) => !r.studentMatric).length,
      },
      integrity: {
        completedJourneyRecordsWithoutConfirmedPassenger: completedNoPassengers.length,
        confirmedSeatsWithUnsuccessfulPayment: confirmedUnpaid.length,
        orphanBookings: Number(orphanBookings),
      },
      recentRecords: records.slice(0, 20) as JourneyRecord[],
      auditLog: audit.map((a) => ({
        id: a.id,
        actorId: a.actorId,
        actorName: nameById.get(a.actorId) ?? 'Unknown account',
        action: a.action,
        detail: a.detail,
        at: a.createdAt.getTime(),
      })),
      retentionDays: AUDIT_RETENTION_DAYS,
      prunedNow: pruned,
      stats: stats as MonitoringStats,
    }
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ error: 'console failed' }, { status: 500 })
  }
}
