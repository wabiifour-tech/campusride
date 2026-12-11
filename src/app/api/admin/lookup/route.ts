import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession, normalizeMatric, deptFromMatric } from '@/lib/rundrive/auth'
import { buildJourneyRecords, logAudit, type JourneyRecord } from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// GET /api/admin/lookup?matric=RUN/ACC/23/12345 — STUDENT JOURNEY LOOKUP (§5).
//
// ADMIN ONLY (backend-enforced — the frontend role toggle is never
// permission). Looks the student up by their normalized matriculation
// number and returns their transportation profile plus the full
// chronological journey history derived from their booking records. Every
// search is written to the administrative audit log (§10).
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  // School administrators AND the platform owner (highest privileges);
  // riders/drivers/unauthorised users are rejected.
  if (!session.user.isAdmin && !session.user.isOwner) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const url = new URL(req.url)
    const matric = normalizeMatric(url.searchParams.get('matric'))
    if (!matric) {
      return NextResponse.json({ error: 'Enter a matriculation number' }, { status: 400 })
    }
    const student = await db.user.findUnique({ where: { matricNo: matric } })
    if (!student) {
      await logAudit(session.user.id, 'admin-lookup', `${matric} — not found`)
      return NextResponse.json(
        { error: `No registered student with matriculation number ${matric}` },
        { status: 404 }
      )
    }

    // The student's full transportation history — their own bookings on
    // every journey they ever joined (shared seat or charter booking).
    const history = await buildJourneyRecords({ riderId: student.id })

    const completedJourneys = new Set(
      history.filter((r) => r.journeyStatus === 'done' && r.bookingStatus === 'confirmed').map((r) => r.journeyRef)
    )
    const cancelledJourneys = new Set(
      history
        .filter(
          (r) =>
            ['cancelled', 'declined', 'expired'].includes(r.journeyStatus) ||
            (['cancelled', 'expired'].includes(r.bookingStatus) && r.journeyStatus !== 'done')
        )
        .map((r) => r.journeyRef)
    )
    const lastRecord = history.find(
      (r) => r.journeyStatus === 'done' && r.bookingStatus === 'confirmed'
    )

    await logAudit(
      session.user.id,
      'admin-lookup',
      `${matric} — ${history.length} record(s)`
    )

    const profile = {
      studentId: student.id,
      name: student.name,
      matricNo: student.matricNo,
      department: deptFromMatric(student.matricNo),
      accountStatus: 'Active', // rider accounts carry no suspension mechanism
      registeredAt: student.createdAt.getTime(),
      completedJourneys: completedJourneys.size,
      cancelledJourneys: cancelledJourneys.size,
      mostRecentJourney: lastRecord
        ? {
            journeyRef: lastRecord.journeyRef,
            driverName: lastRecord.driverName,
            pickup: lastRecord.pickup,
            destination: lastRecord.destination,
            completedAt: lastRecord.completedAt,
            category: lastRecord.category,
          }
        : null,
    }
    const payload: { profile: typeof profile; history: JourneyRecord[] } = {
      profile,
      history,
    }
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ error: 'lookup failed' }, { status: 500 })
  }
}
