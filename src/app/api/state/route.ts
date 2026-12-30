import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { slug } from '@/lib/rundrive/geo'
import { syncDirectory, activeDirectory } from '@/lib/rundrive/directory'
import { CATEGORIES } from '@/lib/rundrive/locations'
import { getSession, driverIsEffectivelyOnline, PENDING_TTL_MS } from '@/lib/rundrive/auth'
import { HOLD_TTL_MS } from '@/lib/rundrive/settle'
import type { Driver, Passenger, Ride, User } from '@prisma/client'
import type { DriverDTO, PassengerDTO, RideDTO, StateDTO, TripType } from '@/lib/rundrive/types'

export const dynamic = 'force-dynamic'

const ACTIVE_RIDE = ['open', 'pending', 'accepted', 'started']

function driverToDTO(d: Driver, opts: { fullAccount?: boolean } = {}): DriverDTO {
  return {
    id: d.id,
    vehicle: d.vehicle,
    plate: d.plate,
    vehicleModel: d.vehicleModel,
    vehicleColour: d.vehicleColour,
    bankName: d.bankName,
    accountMasked: d.accountNumber ? `••• ••• ${d.accountNumber.slice(-4)}` : null,
    accountNumber: opts.fullAccount ? d.accountNumber : null,
    accountName: d.accountName,
    approved: d.approved,
    suspended: d.suspended,
    isOnline: driverIsEffectivelyOnline(d),
    avail: 'offline', // filled in batch below (needs the active-trip map)
    rating: null, // filled in batch below
    completedRides: 0, // filled in batch below
  }
}

export async function GET() {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  }
  const me = session.user
  const myDriver = session.driver
  const isApprovedDriver = !!myDriver && myDriver.approved && !myDriver.suspended

  // Keep the ONE centralised campus directory in sync (idempotent,
  // version-guarded — replaces the legacy 33-entry landmark list on first
  // run; ride/payment/account records are never touched).
  await syncDirectory()

  // Sweep expired Choose-Your-Driver requests (trusted server-side expiry).
  await db.ride.updateMany({
    where: { status: 'pending', createdAt: { lt: new Date(Date.now() - PENDING_TTL_MS) } },
    data: { status: 'expired' },
  })

  const [allRides, allDrivers, landmarks, users] = await Promise.all([
    db.ride.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
    db.driver.findMany(),
    activeDirectory(), // ONE centralised directory: active register destinations
    db.user.findMany(),
  ])

  // Landmark lookup by label (official name or alias) — used to attach the
  // approved destination fare classification to each ride DTO.
  const landmarkByLabel = new Map<string, (typeof landmarks)[number]>()
  const normLabel = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
  for (const l of landmarks) {
    landmarkByLabel.set(normLabel(l.name), l)
    for (const a of JSON.parse(l.aliases || '[]') as string[]) {
      if (!landmarkByLabel.has(normLabel(a))) landmarkByLabel.set(normLabel(a), l)
    }
  }

  // ---- seat lifecycle sweeps (server-side, trusted) ----
  // Reserved-but-unpaid seats expire after the payment window; any pending
  // or held seat on a trip that is no longer active is released.
  const activeRideIds = allRides
    .filter((r) => ACTIVE_RIDE.includes(r.status))
    .map((r) => r.id)
  await db.passenger.updateMany({
    where: { status: 'hold', createdAt: { lt: new Date(Date.now() - HOLD_TTL_MS) } },
    data: { status: 'expired' },
  })
  await db.passenger.updateMany({
    where: {
      status: { in: ['pending', 'hold'] },
      ...(activeRideIds.length ? { rideId: { notIn: activeRideIds } } : {}),
    },
    data: { status: 'cancelled' },
  })

  const allPassengers = await db.passenger.findMany({
    where: { rideId: { in: allRides.map((r) => r.id) } },
  })
  const passengersByRide = new Map<string, Passenger[]>()
  for (const p of allPassengers) {
    const list = passengersByRide.get(p.rideId) || []
    list.push(p)
    passengersByRide.set(p.rideId, list)
  }
  // Student accounts by id — the authoritative source of matric numbers,
  // only ever revealed to the journey's driver or an administrator.
  const userById = new Map<string, User>(users.map((u) => [u.id, u as User]))

  // Accepted trips with no live seats left (every passenger expired or
  // cancelled) are dead: cancel them — in the database and in this snapshot —
  // so the driver is released back into the available pool instead of
  // staying bound to a ghost journey.
  const deadRideIds = allRides
    .filter(
      (r) =>
        r.status === 'accepted' &&
        !(passengersByRide.get(r.id) || []).some((p) =>
          ['pending', 'hold', 'confirmed'].includes(p.status)
        )
    )
    .map((r) => r.id)
  if (deadRideIds.length) {
    await db.ride.updateMany({
      where: { id: { in: deadRideIds }, status: 'accepted' },
      data: { status: 'cancelled' },
    })
    for (const r of allRides) {
      if (deadRideIds.includes(r.id)) r.status = 'cancelled'
    }
  }

  // Driver statistics (rating average + completed rides) computed server-side;
  // clients can never write these.
  const stats = new Map<string, { rating: number | null; completedRides: number }>()
  for (const d of allDrivers) {
    const done = allRides.filter((r) => r.driverId === d.id && r.status === 'done')
    const rated = done.filter((r) => r.rating != null)
    stats.set(d.id, {
      rating: rated.length ? rated.reduce((t, r) => t + (r.rating || 0), 0) / rated.length : null,
      completedRides: done.length,
    })
  }

  // ---- ride visibility (least privilege) ----
  // The viewer sees: their own rides; rides they are driving or have a seat
  // on; open broadcast rides (approved drivers only); pending requests
  // targeted at them.
  const visibleRides = allRides.filter((r) => {
    if (r.riderId === me.id) return true
    if (r.driverId === me.id) return true
    if (passengersByRide.get(r.id)?.some((p) => p.riderId === me.id)) return true
    if (r.status === 'open') return isApprovedDriver
    if (r.status === 'pending') return isApprovedDriver && r.targetedDriverId === me.id
    return false
  })

  // ---- per-ride position privacy ----
  // Precise GPS (riderPos/driverPos) is shared ONLY between the rider and
  // the assigned/targeted driver while a ride is active. Non-participants
  // get labels only; open broadcast rides expose from/to to approved drivers
  // so they can decide, never the rider's live position.
  const rideToDTO = (r: Ride): RideDTO => {
    const isRider = r.riderId === me.id
    const isDriver = r.driverId === me.id
    const isTargeted = r.targetedDriverId === me.id
    const ridePassengers = passengersByRide.get(r.id) || []
    const mine = ridePassengers.find((p) => p.riderId === me.id) || null
    const isMyRide =
      isRider || isDriver || isTargeted || !!mine
    const sharePrecise = isMyRide && ACTIVE_RIDE.includes(r.status)
    const shareRoute = isMyRide || (isApprovedDriver && r.status === 'open')
    // Matriculation numbers of passengers: ONLY the assigned driver (their
    // own journeys) and administrators ever see them (§10).
    const shareMatric = isDriver || !!me.isAdmin
    const toPassengerDTO = (p: Passenger): PassengerDTO => ({
      id: p.id,
      riderId: p.riderId,
      status: p.status as PassengerDTO['status'],
      fromLabel: p.fromLabel,
      toLabel: p.toLabel,
      fare: p.fare,
      paid: p.status === 'confirmed',
      rating: p.rating,
      at: p.createdAt.getTime(),
      matric: shareMatric ? userById.get(p.riderId)?.matricNo ?? null : undefined,
    })
    // Seat occupancy: only confirmed (paid) seats count towards FULL.
    const seats = {
      confirmed: ridePassengers.filter((p) => p.status === 'confirmed').length,
      hold: ridePassengers.filter((p) => p.status === 'hold').length,
      pending: ridePassengers.filter((p) => p.status === 'pending').length,
      capacity: r.capacity,
    }
    // The driver sees every seat request (they must approve joins);
    // co-passengers see only live seats, never other people's requests.
    // Administrators see all passengers on COMPLETED journeys (transaction
    // audit — with matric numbers, see shareMatric above).
    const visiblePassengers = isDriver
      ? ridePassengers
      : me.isAdmin && r.status === 'done'
        ? ridePassengers
        : isMyRide
          ? ridePassengers.filter((p) => p.status !== 'cancelled' && p.status !== 'expired')
          : []
    return {
      id: r.id,
      riderId: r.riderId,
      driverId: r.driverId,
      targetedDriverId: r.targetedDriverId,
      tripType: (r.tripType as TripType) || 'shared',
      capacity: r.capacity,
      destFareClass:
        (landmarkByLabel.get(normLabel(r.toLabel))?.fareClass as 'standard' | 'higher') ?? null,
      seats,
      passengers: visiblePassengers.map(toPassengerDTO),
      myPassenger: mine ? toPassengerDTO(mine) : null,
      fromLabel: r.fromLabel,
      toLabel: r.toLabel,
      fromPos: shareRoute && r.fromLat != null && r.fromLng != null ? { lat: r.fromLat, lng: r.fromLng } : null,
      toPos: shareRoute && r.toLat != null && r.toLng != null ? { lat: r.toLat, lng: r.toLng } : null,
      riderPos: sharePrecise && r.riderLat != null && r.riderLng != null ? { lat: r.riderLat, lng: r.riderLng } : null,
      driverPos: sharePrecise && r.driverLat != null && r.driverLng != null ? { lat: r.driverLat, lng: r.driverLng } : null,
      fare: r.fare,
      price: r.price,
      status: r.status as RideDTO['status'],
      rating: r.rating,
      at: r.createdAt.getTime(),
      startedAt: r.startedAt ? r.startedAt.getTime() : null,
      completedAt: r.completedAt ? r.completedAt.getTime() : null,
      expiresAt:
        r.status === 'pending' ? r.createdAt.getTime() + PENDING_TTL_MS : null,
    }
  }

  // Offers for the rider's own open rides only (drivers see none).
  const openIds = visibleRides.filter((r) => r.status === 'open' && r.riderId === me.id).map((r) => r.id)
  const offers = openIds.length
    ? await db.offer.findMany({ where: { rideId: { in: openIds } }, orderBy: { createdAt: 'asc' } })
    : []
  const offersByRide = offers.reduce<Record<string, StateDTO['offers'][string]>>((acc, o) => {
    ;(acc[o.rideId] ||= []).push({
      id: o.id,
      rideId: o.rideId,
      driverId: o.driverId,
      price: o.price,
      at: o.createdAt.getTime(),
    })
    return acc
  }, {})

  // ---- driver visibility ----
  // The full account number is only revealed to riders holding a seat
  // (or the initiator) on an accepted / started / completed ride with that
  // driver.
  const trustedDriverIds = new Set(
    allRides
      .filter(
        (r) =>
          ['accepted', 'started', 'done'].includes(r.status) &&
          r.driverId &&
          (r.riderId === me.id ||
            passengersByRide.get(r.id)?.some((p) => p.riderId === me.id))
      )
      .map((r) => r.driverId!)
  )
  // Which driver profiles does this viewer need at all?
  const neededDriverIds = new Set<string>([
    ...trustedDriverIds, // payout info on my accepted rides
    ...visibleRides.filter((r) => r.status === 'open' && isApprovedDriver).map((r) => r.driverId ?? ''),
    ...offers.map((o) => o.driverId),
  ])
  if (myDriver) neededDriverIds.add(myDriver.id)
  if (me.isAdmin) allDrivers.forEach((d) => neededDriverIds.add(d.id))

  // ---- driver availability states ----
  // A driver's ACTIVE trip decides what they can receive next:
  //   shared accepted + free seats → 'shared-open' (joinable: stays in the
  //                               Choose-Your-Driver list so other riders
  //                               travelling the same way can join)
  //   shared accepted + all seats reserved/paid → 'full' (hidden; ready to
  //                               depart)
  //   charter accepted → 'charter' (whole vehicle reserved; hidden)
  //   started → 'travelling' (hidden)
  // Free drivers accept brand-new independent trips; drivers on an active
  // shared trip only receive join requests routed through the matcher.
  const activeTripByDriver = new Map<string, Ride>()
  for (const r of allRides) {
    if (
      (r.status === 'accepted' || r.status === 'started') &&
      r.driverId &&
      !activeTripByDriver.has(r.driverId)
    ) {
      activeTripByDriver.set(r.driverId, r)
    }
  }
  const driverAvail = (d: Driver): DriverDTO['avail'] => {
    if (!driverIsEffectivelyOnline(d)) return 'offline'
    const t = activeTripByDriver.get(d.id)
    if (!t) return 'available'
    if (t.status === 'started') return 'travelling'
    if (t.tripType === 'charter') return 'charter'
    // Seats already spoken for: held (reserved, awaiting payment) seats
    // occupy the vehicle exactly like confirmed ones. Pending join requests
    // do NOT reserve a seat — the driver may still decline them.
    const occupied = (passengersByRide.get(t.id) || []).filter(
      (p) => p.status === 'confirmed' || p.status === 'hold'
    ).length
    return occupied >= t.capacity ? 'full' : 'shared-open'
  }

  // Journey details for joinable shared trips (avail === 'shared-open'), so
  // riders can see where the vehicle is heading and how many seats remain.
  // Route/pickup compatibility is still re-validated server-side when the
  // rider actually asks to join (see /api/rides tryJoinTrip).
  const driverJourney = (d: Driver): DriverDTO['journey'] => {
    if (driverAvail(d) !== 'shared-open') return null
    const t = activeTripByDriver.get(d.id)!
    const occupied = (passengersByRide.get(t.id) || []).filter(
      (p) => p.status === 'confirmed' || p.status === 'hold'
    ).length
    return {
      rideId: t.id,
      fromLabel: t.fromLabel,
      toLabel: t.toLabel,
      toPos:
        t.toLat != null && t.toLng != null ? { lat: t.toLat, lng: t.toLng } : null,
      price: t.price ?? t.fare,
      seatsLeft: Math.max(0, t.capacity - occupied),
      capacity: t.capacity,
    }
  }

  const drivers: Record<string, DriverDTO> = {}
  for (const d of allDrivers) {
    if (!neededDriverIds.has(d.id)) continue
    const dto = driverToDTO(d, { fullAccount: trustedDriverIds.has(d.id) || (me.isAdmin ?? false) })
    const st = stats.get(d.id)
    dto.rating = st?.rating ?? null
    dto.completedRides = st?.completedRides ?? 0
    dto.avail = driverAvail(d)
    drivers[d.id] = dto
  }

  // Choose Your Driver browsing list: approved, not suspended, effectively
  // online, and either free ('available') or driving a shared trip that can
  // still take passengers ('shared-open'). Busy drivers — travelling,
  // chartered, or a full shared trip — stay hidden. No GPS coordinates, no
  // bank details, no contact info.
  const availableDrivers: DriverDTO[] = allDrivers
    .filter((d) => {
      const a = driverAvail(d)
      return a === 'available' || a === 'shared-open'
    })
    .map((d) => {
      const dto = driverToDTO(d)
      const st = stats.get(d.id)
      dto.rating = st?.rating ?? null
      dto.completedRides = st?.completedRides ?? 0
      dto.avail = driverAvail(d)
      dto.journey = driverJourney(d)
      // The browsing list never needs payout details.
      dto.bankName = null
      dto.accountMasked = null
      dto.accountNumber = null
      dto.accountName = null
      return dto
    })
    .sort((a, b) => (a.avail === b.avail ? 0 : a.avail === 'available' ? -1 : 1)) // free drivers first

  // Admin sees every driver plus a payment audit trail.
  const allDriversMap: Record<string, DriverDTO> | undefined = me.isAdmin
    ? Object.fromEntries(
        allDrivers.map((d) => {
          const dto = driverToDTO(d, { fullAccount: true })
          const st = stats.get(d.id)
          dto.rating = st?.rating ?? null
          dto.completedRides = st?.completedRides ?? 0
          dto.avail = driverAvail(d)
          return [d.id, dto]
        })
      )
    : undefined
  const payments = me.isAdmin
    ? (
        await db.payment.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
      ).map((p) => ({
        id: p.id,
        reference: p.reference,
        rideId: p.rideId,
        amount: p.amount,
        status: p.status,
        platformFee: p.platformFee,
        processingFee: p.processingFee,
        driverPayout: p.driverPayout,
        at: p.createdAt.getTime(),
      }))
    : undefined

  // Admin-only transaction audit: every completed ride between a rider and
  // a driver, newest first. Positions are never shared here (done rides keep
  // riderPos/driverPos null in rideToDTO); labels, price and rating only.
  const transactions = me.isAdmin
    ? allRides.filter((r) => r.status === 'done' && r.driverId).map(rideToDTO)
    : undefined

  // Names: only people this viewer actually interacts with — themselves,
  // counterparties and co-passengers on their rides, riders on open rides
  // they can serve, and drivers in the browsing list.
  const nameIds = new Set<string>([me.id])
  for (const r of visibleRides) {
    if (r.riderId === me.id && r.driverId) nameIds.add(r.driverId)
    if (r.driverId === me.id || r.targetedDriverId === me.id) nameIds.add(r.riderId)
    if (isApprovedDriver && r.status === 'open') nameIds.add(r.riderId)
    // co-passengers on trips I hold a seat on / drive
    if (r.driverId === me.id || passengersByRide.get(r.id)?.some((p) => p.riderId === me.id)) {
      for (const p of passengersByRide.get(r.id) || []) nameIds.add(p.riderId)
    }
  }
  availableDrivers.forEach((d) => nameIds.add(d.id))
  const names: Record<string, string> = {}
  for (const u of users as User[]) {
    if (nameIds.has(u.id) || me.isAdmin) names[u.id] = u.name
  }

  // Driver settlement ledger: what this driver has actually earned through
  // the platform (gross fares, and payout after platform + processing fees).
  let myEarnings: { gross: number; payout: number } | undefined
  if (myDriver) {
    const myRideIds = allRides.filter((r) => r.driverId === me.id).map((r) => r.id)
    const pays = myRideIds.length
      ? await db.payment.findMany({
          where: { rideId: { in: myRideIds }, status: 'success' },
        })
      : []
    myEarnings = {
      gross: pays.reduce((t, p) => t + p.amount, 0),
      payout: pays.reduce((t, p) => t + p.driverPayout, 0),
    }
  }

  const state: StateDTO = {
    me: {
      id: me.id,
      name: me.name,
      isAdmin: me.isAdmin,
      isOwner: me.isOwner,
      hasMatric: !!me.matricNo,
      contact: me.contact,
      driver: myDriver
        ? {
            registered: true,
            approved: myDriver.approved,
            suspended: myDriver.suspended,
            isOnline: driverIsEffectivelyOnline(myDriver),
          }
        : { registered: false, approved: false, suspended: false, isOnline: false },
    },
    serverTime: Date.now(),
    rides: visibleRides.map(rideToDTO),
    offers: offersByRide,
    drivers,
    availableDrivers,
    allDrivers: allDriversMap,
    landmarks: Object.fromEntries(
      landmarks.map((l) => [
        l.id,
        {
          id: l.id,
          name: l.name,
          lat: l.lat,
          lng: l.lng,
          aliases: JSON.parse(l.aliases || '[]') as string[],
          category: l.category,
          categoryLabel: CATEGORIES.find((c) => c.key === l.category)?.label ?? 'Other campus facilities',
          description: l.description,
          pickupEligible: l.pickupEligible,
          dropoffEligible: l.dropoffEligible,
          vehicleAccessible: l.vehicleAccessible,
          verified: l.verified,
          fareClass: l.fareClass === 'higher' ? 'higher' : 'standard',
        },
      ])
    ),
    names,
    payments,
    transactions,
    myEarnings,
    adminStats: me.isAdmin
      ? {
          users: users.length,
          drivers: allDrivers.length,
          pending: allDrivers.filter((d) => !d.approved).length,
          rides: allRides.length,
          platformRevenue: (
            await db.payment.aggregate({
              where: { status: 'success' },
              _sum: { platformFee: true },
            })
          )._sum.platformFee ?? 0,
        }
      : undefined,
  }

  return NextResponse.json(state)
}
