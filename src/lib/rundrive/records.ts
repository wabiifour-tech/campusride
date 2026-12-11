// Student Transportation Accountability records.
//
// The accountability system does NOT duplicate any data: every record is
// DERIVED at read time from the existing booking chain
//
//   Student Account (User) → Booking (Passenger) → Journey (Ride)
//     → Assigned Driver (Driver + vehicle) → Payment (Payment)
//
// so a transaction/journey record can never drift from the operational
// data it audits. Matriculation numbers are always taken from the
// VERIFIED student account (User.matricNo) via the booking's riderId —
// drivers never type or edit them.
import { db } from '@/lib/db'
import { deptFromMatric } from './auth'
import { getPlatformSettings } from './settings'
import type { Driver, Passenger, Payment, Ride, User } from '@prisma/client'

// How long administrative access records are retained (data-retention
// control, §10). Pruned whenever the Owner & Developer Console is opened.
export const AUDIT_RETENTION_DAYS = 180

// ---- filters (§6 / §7) ----
export type JourneyFilters = {
  // Date range — anchored on the booking's creation time (when the journey
  // entered the system).
  from?: Date | null
  to?: Date | null
  // Exact normalized matriculation number (e.g. RUN/ACC/23/12345).
  matric?: string | null
  // Department code derived from the matriculation number (e.g. ACC).
  dept?: string | null
  // Driver: user id or (case-insensitive) full-name substring.
  driverId?: string | null
  driverName?: string | null
  riderId?: string | null
  // Destination: case-insensitive substring of the destination label.
  destination?: string | null
  vehicle?: string | null
  category?: 'shared' | 'charter' | null
  status?: string | null
}

// ---- one transported-student record (§2) ----
export type JourneyRecord = {
  // Payment/transaction reference (null when no payment was ever started).
  transactionRef: string | null
  journeyRef: string // Ride.id
  bookingRef: string // Passenger.id — every passenger keeps an individual booking
  studentId: string // authenticated user id — never the matric number
  studentName: string
  studentMatric: string | null // from the verified student account
  department: string | null // derived from the matriculation number
  driverId: string | null
  driverName: string
  vehicleType: string | null
  vehicleReg: string | null
  category: 'shared' | 'charter'
  pickup: string
  destination: string
  bookedAt: number
  departedAt: number | null
  completedAt: number | null
  fare: number // this individual passenger's fare
  paymentStatus: string // success | refunded | failed | pending | awaiting-payment
  paymentRef: string | null
  journeyStatus: string // raw lifecycle status
  journeyStatusLabel: string
  bookingStatus: string // this student's own seat/booking lifecycle (§3)
  rating: number | null
}

// §8 — the existing booking/journey lifecycle, never conflated: a
// successful payment is ONLY a payment; a journey is completed exclusively
// by the authorised driver-completion transition.
export function journeyStatusLabel(status: string): string {
  switch (status) {
    case 'open':
    case 'pending':
      return 'Requested'
    case 'accepted':
      return 'Accepted'
    case 'started':
      return 'In progress'
    case 'done':
      return 'Completed'
    case 'cancelled':
      return 'Cancelled'
    case 'declined':
      return 'Declined'
    case 'expired':
      return 'Expired'
    default:
      return status
  }
}

function paymentStatusFor(
  passenger: Passenger,
  payment: Payment | undefined
): string {
  if (passenger.status === 'confirmed') return payment ? payment.status : 'success'
  if (payment) return payment.status // refunded / failed on cancellations
  if (passenger.status === 'hold') return 'awaiting-payment'
  return 'not-paid'
}

// Build the filtered, enriched list of student-transport records. All
// joins happen server-side; callers only ever receive rows they are
// authorised to see (their own journeys as a driver, everything as an
// administrator/owner).
export async function buildJourneyRecords(f: JourneyFilters): Promise<JourneyRecord[]> {
  const rides = await db.ride.findMany({
    where: {
      ...(f.from || f.to
        ? {
            createdAt: {
              ...(f.from ? { gte: f.from } : {}),
              ...(f.to ? { lt: f.to } : {}),
            },
          }
        : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.category ? { tripType: f.category } : {}),
      ...(f.driverId ? { driverId: f.driverId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 2000,
  })
  if (!rides.length) return []

  const rideIds = rides.map((r) => r.id)
  let passengers = await db.passenger.findMany({ where: { rideId: { in: rideIds } } })
  if (f.riderId) passengers = passengers.filter((p) => p.riderId === f.riderId)

  // Driver + vehicle details for the assigned drivers.
  const driverIds = [...new Set(rides.map((r) => r.driverId).filter(Boolean))] as string[]
  const drivers = driverIds.length
    ? await db.driver.findMany({ where: { id: { in: driverIds } } })
    : []
  const driverById = new Map<string, Driver>(drivers.map((d) => [d.id, d]))

  // Student accounts — the authoritative source of names + matric numbers.
  const riderIds = [...new Set(passengers.map((p) => p.riderId))]
  const users = riderIds.length
    ? await db.user.findMany({ where: { id: { in: riderIds } } })
    : []
  const userById = new Map<string, User>(users.map((u) => [u.id, u]))

  // Driver full names come from their User account.
  const driverUserIds = drivers.map((d) => d.id)
  const driverUsers = driverUserIds.length
    ? await db.user.findMany({ where: { id: { in: driverUserIds } } })
    : []
  const driverUserById = new Map<string, User>(driverUsers.map((u) => [u.id, u]))

  // Payment records per booking (latest wins — a seat has at most one
  // pending and one settled payment lifecycle).
  const payments = await db.payment.findMany({
    where: { passengerId: { in: passengers.map((p) => p.id) } },
    orderBy: { createdAt: 'desc' },
  })
  const paymentByPassenger = new Map<string, Payment>()
  for (const pay of payments) {
    if (pay.passengerId && !paymentByPassenger.has(pay.passengerId)) {
      paymentByPassenger.set(pay.passengerId, pay)
    }
  }

  const rideById = new Map<string, Ride>(rides.map((r) => [r.id, r]))
  const out: JourneyRecord[] = []
  for (const p of passengers) {
    const ride = rideById.get(p.rideId)
    if (!ride) continue
    const student = userById.get(p.riderId)
    const driver = ride.driverId ? driverById.get(ride.driverId) : undefined
    const driverName = ride.driverId
      ? driverUserById.get(ride.driverId)?.name ?? 'Driver'
      : 'Unassigned'
    const payment = paymentByPassenger.get(p.id)
    const matric = student?.matricNo ?? null
    const dept = deptFromMatric(matric)

    // ---- passenger-level filters ----
    if (f.matric && matric !== f.matric) continue
    if (f.dept && dept !== f.dept.toUpperCase()) continue
    if (f.driverName && !driverName.toLowerCase().includes(f.driverName.toLowerCase())) continue
    if (f.destination && !ride.toLabel.toLowerCase().includes(f.destination.toLowerCase())) continue
    if (f.vehicle && (!driver || driver.vehicle !== f.vehicle)) continue

    out.push({
      transactionRef: payment?.reference ?? null,
      journeyRef: ride.id,
      bookingRef: p.id,
      studentId: p.riderId,
      studentName: student?.name ?? 'Unknown student',
      studentMatric: matric,
      department: dept,
      driverId: ride.driverId,
      driverName,
      vehicleType: driver?.vehicle ?? null,
      vehicleReg: driver?.plate ?? null,
      category: (ride.tripType as 'shared' | 'charter') || 'shared',
      pickup: p.fromLabel,
      destination: p.toLabel,
      bookedAt: ride.createdAt.getTime(),
      departedAt: ride.startedAt ? ride.startedAt.getTime() : null,
      completedAt: ride.completedAt ? ride.completedAt.getTime() : null,
      fare: p.fare,
      paymentStatus: paymentStatusFor(p, payment),
      paymentRef: payment?.reference ?? null,
      journeyStatus: ride.status,
      journeyStatusLabel: journeyStatusLabel(ride.status),
      bookingStatus: p.status,
      rating: p.rating ?? null,
    })
  }
  // newest journey first
  return out.sort((a, b) => b.bookedAt - a.bookedAt)
}

// ---- monitoring aggregates (§6) — computed from the SAME filtered rows ----
export type MonitoringStats = {
  studentsTransported: number // distinct students with paid seats on completed journeys
  completedJourneys: number
  activeJourneys: number // accepted (collecting) + started (in progress)
  cancelledJourneys: number
  registeredDrivers: number
  journeysByVehicle: { vehicle: string; journeys: number }[]
  popularPickups: { label: string; count: number }[]
  popularDestinations: { label: string; count: number }[]
  sharedJourneys: number
  charterJourneys: number
  sharedPassengers: number
  charterPassengers: number
}

export async function monitoringStats(records: JourneyRecord[]): Promise<MonitoringStats> {
  const journeyRefs = new Set(records.map((r) => r.journeyRef))
  // Journey-level view (one row per journey, not per passenger).
  const journeys = await db.ride.findMany({
    where: { id: { in: [...journeyRefs] } },
  })
  const driverIds = [...new Set(journeys.map((r) => r.driverId).filter(Boolean))] as string[]
  const drivers = driverIds.length
    ? await db.driver.findMany({ where: { id: { in: driverIds } } })
    : []
  const vehicleByDriver = new Map(drivers.map((d) => [d.id, d.vehicle]))
  const totalDrivers = await db.driver.count()
  const completed = records.filter((r) => r.journeyStatus === 'done')
  // Students actually transported: a paid (confirmed) seat on a journey the
  // driver completed. A refunded/cancelled booking never counts.
  const transportedStudents = new Set(
    completed
      .filter((r) => r.bookingStatus === 'confirmed')
      .map((r) => r.studentId)
  )
  const statusByRef = new Map(journeys.map((r) => [r.id, r.status]))
  void statusByRef

  const countBy = <T>(items: T[], key: (t: T) => string) => {
    const m = new Map<string, number>()
    for (const it of items) {
      const k = key(it)
      m.set(k, (m.get(k) ?? 0) + 1)
    }
    return [...m.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
  }

  const vehicleCount = new Map<string, number>()
  for (const j of journeys) {
    const v = j.driverId ? vehicleByDriver.get(j.driverId) ?? 'Unknown' : 'Unknown'
    vehicleCount.set(v, (vehicleCount.get(v) ?? 0) + 1)
  }
  const active = journeys.filter((r) => ['accepted', 'started'].includes(r.status)).length
  const cancelled = journeys.filter((r) => ['cancelled', 'declined', 'expired'].includes(r.status)).length
  const shared = journeys.filter((r) => r.tripType === 'shared')
  const charter = journeys.filter((r) => r.tripType === 'charter')
  return {
    studentsTransported: transportedStudents.size,
    completedJourneys: completed.length
      ? new Set(completed.map((r) => r.journeyRef)).size
      : 0,
    activeJourneys: active,
    cancelledJourneys: cancelled,
    registeredDrivers: totalDrivers,
    journeysByVehicle: [...vehicleCount.entries()]
      .map(([vehicle, journeys]) => ({ vehicle, journeys }))
      .sort((a, b) => b.journeys - a.journeys),
    popularPickups: countBy(records, (r) => r.pickup).slice(0, 8),
    popularDestinations: countBy(records, (r) => r.destination).slice(0, 8),
    sharedJourneys: shared.length,
    charterJourneys: charter.length,
    sharedPassengers: records.filter((r) => r.category === 'shared').length,
    charterPassengers: records.filter((r) => r.category === 'charter').length,
  }
}

// Parse the shared monitoring/report filter parameters (§6 / §7) from a
// URL query string. All values optional; everything is re-validated here
// (never trusted from the client).
export function filtersFromSearchParams(sp: URLSearchParams): JourneyFilters {
  const date = (k: string): Date | null => {
    const v = sp.get(k)
    if (!v) return null
    const d = new Date(v)
    return Number.isFinite(d.getTime()) ? d : null
  }
  const str = (k: string): string | null => {
    const v = (sp.get(k) || '').trim()
    return v ? v.slice(0, 120) : null
  }
  const category = str('category')
  return {
    from: date('from'),
    to: date('to'),
    matric: str('matric') ? (str('matric') as string).replace(/\s+/g, '').toUpperCase() : null,
    dept: str('dept'),
    driverId: str('driverId'),
    driverName: str('driverName'),
    destination: str('destination'),
    vehicle: str('vehicle'),
    category: category === 'shared' || category === 'charter' ? category : null,
    status: str('status'),
  }
}

// ---- audit trail (§9 / §10) ----
// Every administrative search, report generation/export and owner console
// view is recorded. Readable ONLY through the Owner & Developer Console.
export async function logAudit(actorId: string, action: string, detail = ''): Promise<void> {
  try {
    await db.auditLog.create({ data: { actorId, action, detail: detail.slice(0, 300) } })
  } catch {
    /* auditing must never break the request itself */
  }
}

// Data-retention control: audit entries older than the retention window
// are deleted (called from the Owner & Developer Console). The window is
// configurable through System Settings (default AUDIT_RETENTION_DAYS).
export async function pruneAuditLogs(): Promise<number> {
  const { auditRetentionDays } = await getPlatformSettings()
  const cutoff = new Date(Date.now() - auditRetentionDays * 24 * 60 * 60 * 1000)
  const res = await db.auditLog.deleteMany({ where: { createdAt: { lt: cutoff } } })
  return res.count
}
