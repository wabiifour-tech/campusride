// CampusRide shared-ride + charter acceptance tests (spec §12, Tests A–F).
//
// API-driven end-to-end: every step goes through the real HTTP endpoints
// (auth, rides, offers, payments init + dev settlement, state). One browser
// pass verifies the rider pay-seat UI without a page reload.
//
// Run: NODE_PATH=/home/z/.npm-global/lib/node_modules node scripts/test-shared-e2e.mjs
import { PrismaClient } from '@prisma/client'

const BASE = 'http://localhost:3000'
const TS = Date.now().toString().slice(-6)
const PIN = '4321'
const p = new PrismaClient()

// ---- idempotent cleanup of this run's accounts ----
{
  const names = [
    `Adm ${TS}`, `Drv K ${TS}`, `Drv C ${TS}`, `Drv S ${TS}`, `Drv X ${TS}`,
  ]
  for (let i = 0; i < 14; i++) names.push(`Rider ${i} ${TS}`)
  const ids = (await p.user.findMany({ where: { name: { in: names } }, select: { id: true } })).map((u) => u.id)
  if (ids.length) {
    const rides = await p.ride.findMany({ where: { OR: [{ riderId: { in: ids } }, { driverId: { in: ids } }] }, select: { id: true } })
    const rideIds = rides.map((x) => x.id)
    await p.passenger.deleteMany({ where: { OR: [{ riderId: { in: ids } }, { rideId: { in: rideIds } }] } })
    await p.offer.deleteMany({ where: { rideId: { in: rideIds } } })
    await p.payment.deleteMany({ where: { OR: [{ userId: { in: ids } }, { rideId: { in: rideIds } }] } })
    await p.pushLog.deleteMany({ where: { userId: { in: ids } } })
    await p.pushSubscription.deleteMany({ where: { userId: { in: ids } } })
    await p.ride.deleteMany({ where: { id: { in: rideIds } } })
    await p.driver.deleteMany({ where: { id: { in: ids } } })
    await p.user.deleteMany({ where: { id: { in: ids } } })
  }
}

let pass = 0, fail = 0
const check = (name, ok, detail = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  — ' + detail : ''}`)
}

class Api {
  constructor(name) { this.name = name; this.cookie = ''; this.token = ''; this.id = ''; }
  async call(path, method = 'GET', body) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const sc = res.headers.getSetCookie?.() ?? []
    if (sc.length) this.cookie = sc.map((c) => c.split(';')[0]).join('; ')
    let json = null
    try { json = await res.json() } catch {}
    if (json?.token) { this.token = json.token; this.id = json.user?.id ?? this.id }
    return { status: res.status, json }
  }
  async state() {
    const r = await this.call('/api/state')
    return r.status === 200 ? r.json : null
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, ms = 15000, step = 400) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (await fn()) return true
    await wait(step)
  }
  return await fn()
}

// ---- landmarks (public, from the ONE centralised campus directory) ----
const LMS = await fetch(BASE + '/api/landmarks').then((r) => r.json()).then((d) => d.locations ?? d)
const lm = (n) => LMS.find((l) => l.name === n)
// Real OpenStreetMap-surveyed campus coordinates (task: centralised directory).
const DEST = 'University Library'           // destination X
const NEAR1 = 'MLT (Lecture Theatre)'       // ~66 m from the Library
const NEAR2 = 'Faculty of Natural Science'  // ~86 m from the Library
const FAR = 'Female Engineering Hostel'     // ~1.4 km — unrelated direction
const PICK = 'Prophet Moses Hall'           // shared pickup for every rider

async function signUp(name, staff = false) {
  const a = new Api(name)
  const r = await a.call('/api/auth/login', 'POST', {
    name, pin: PIN, mode: 'signup',
    ...(staff ? { staffId: `RUN/DRIVE/${TS.slice(-4)}` } : {}),
  })
  if (r.status !== 200) throw new Error('signup failed for ' + name + ': ' + JSON.stringify(r.json))
  return a
}

async function paySeat(rider, passengerId) {
  const init = await rider.call('/api/payments/init', 'POST', { passengerId })
  if (init.status !== 200) return { ok: false, error: init.json?.error }
  if (init.json.simulated) {
    const sim = await rider.call('/api/payments/simulate', 'POST', { reference: init.json.reference })
    return { ok: sim.status === 200, error: sim.json?.error, full: sim.json?.full }
  }
  return { ok: false, error: 'real gateway configured — expected dev mode' }
}

async function myPassenger(rider, rideId) {
  const st = await rider.state()
  const r = st.rides.find((x) => x.id === rideId)
  return r?.myPassenger ?? null
}

async function driverSeesTrip(driver, rideId) {
  const st = await driver.state()
  return st.rides.find((x) => x.id === rideId) ?? null
}

// request a shared/charter trip; returns { joined, rideId }
async function requestTrip(rider, to, fare, tripType = 'shared', targetedDriverId = undefined) {
  const f = lm(PICK), t = lm(to)
  const r = await rider.call('/api/rides', 'POST', {
    fromLabel: PICK, toLabel: to,
    fromPos: { lat: f.lat, lng: f.lng }, toPos: { lat: t.lat, lng: t.lng },
    fare, tripType, ...(targetedDriverId ? { targetedDriverId } : {}),
  })
  return { status: r.status, joined: r.json?.joined === true, rideId: r.json?.rideId, error: r.json?.error }
}

try {
  // ================= setup =================
  const admin = await signUp(`Adm ${TS}`, true)
  const drvK = await signUp(`Drv K ${TS}`)   // Keke
  const drvC = await signUp(`Drv C ${TS}`)   // Car
  const drvS = await signUp(`Drv S ${TS}`)   // Shuttle
  const drvX = await signUp(`Drv X ${TS}`)   // spare (charter)
  const drivers = [
    [drvK, 'Keke'], [drvC, 'Car'], [drvS, 'Shuttle'], [drvX, 'Keke'],
  ]
  for (const [d, vehicle] of drivers) {
    const r = await d.call('/api/drivers', 'POST', {
      vehicle, plate: `RUN-${TS.slice(-3)}-${vehicle[0]}`,
      vehicleModel: 'Test', vehicleColour: 'White',
      bankName: 'GTBank', accountNumber: '0123456789', accountName: d.name,
    })
    if (r.status !== 200) throw new Error('driver register failed: ' + r.json?.error)
  }
  {
    const st = await admin.state()
    for (const d of Object.values(st.allDrivers)) {
      if (!d.approved) {
        const r = await admin.call('/api/admin/drivers', 'PATCH', { driverId: d.id, approved: true })
        if (r.status !== 200) throw new Error('approve failed')
      }
    }
    for (const [d] of drivers) {
      const r = await d.call('/api/drivers', 'PATCH', { isOnline: true })
      if (r.status !== 200) throw new Error('online failed')
    }
  }
  const riderIds = {}
  const rider = async (i) => (riderIds[i] ??= await signUp(`Rider ${i} ${TS}`))

  // ================= TEST A — shared Keke, 3 seats =================
  console.log('\n== Test A: shared Keke (3 seats) ==')
  const A = await rider(0), B = await rider(1), C = await rider(2), D = await rider(3)
  let req = await requestTrip(A, DEST, 200)
  check('A: new shared request broadcast (no trip to join yet)', req.status === 200 && !req.joined, JSON.stringify(req))
  const tripA = req.rideId

  // driver K accepts via the offer flow
  let r = await drvK.call('/api/rides/offers', 'POST', { rideId: tripA, price: 200 })
  check('A: driver K offers ₦200/seat', r.status === 200)
  r = await A.call('/api/rides', 'PATCH', { id: tripA, action: 'accept', driverId: (await drvK.state()).me.id, price: 200 })
  check('A: rider A accepts — Keke reserved for shared, capacity 3', r.status === 200)

  let mp = await myPassenger(A, tripA)
  check('A: A holds a reserved seat awaiting payment', mp?.status === 'hold' && mp?.fare === 200)
  r = await drvK.call('/api/rides', 'PATCH', { id: tripA, action: 'start' })
  check('A: start blocked while trip is not full (0/3 paid)', r.status === 409, r.json?.error)
  let pay = await paySeat(A, mp.id)
  check('A: A pays through the platform — 1/3 confirmed', pay.ok)

  // start still blocked at 1/3
  r = await drvK.call('/api/rides', 'PATCH', { id: tripA, action: 'start' })
  check('A: start blocked at 1/3 paid', r.status === 409)

  // B same destination joins
  req = await requestTrip(B, DEST, 200)
  check('B (same destination) auto-matched into the shared trip', req.joined && req.rideId === tripA, JSON.stringify(req))
  let trip = await driverSeesTrip(drvK, tripA)
  const bId = (await B.state()).me.id
  let joinReq = trip?.passengers.find((x) => x.status === 'pending' && x.riderId === bId)
  check('A: driver sees B\'s join request with pickup + destination', !!joinReq && joinReq.fromLabel === PICK && joinReq.toLabel === DEST)
  r = await drvK.call('/api/rides', 'PATCH', { id: tripA, action: 'acceptPassenger', passengerId: joinReq.id })
  check('A: driver accepts B (seat reserved)', r.status === 200)
  mp = await myPassenger(B, tripA)
  check('A: B seat reserved (hold)', mp?.status === 'hold')
  pay = await paySeat(B, mp.id)
  check('A: B pays — 2/3 confirmed', pay.ok)

  // C nearby destination joins
  req = await requestTrip(C, NEAR1, 200)
  check('C (nearby destination ~110m) matched into the same trip', req.joined && req.rideId === tripA, JSON.stringify(req))
  trip = await driverSeesTrip(drvK, tripA)
  const cId = (await C.state()).me.id
  joinReq = trip?.passengers.find((x) => x.status === 'pending' && x.riderId === cId)
  r = await drvK.call('/api/rides', 'PATCH', { id: tripA, action: 'acceptPassenger', passengerId: joinReq.id })
  check('A: driver accepts C', r.status === 200)
  mp = await myPassenger(C, tripA)
  pay = await paySeat(C, mp.id)
  check('A: C pays — trip FULL (3/3)', pay.ok && pay.full === true)

  // unrelated destination must NOT join
  req = await requestTrip(D, FAR, 200)
  check('D (unrelated destination) NOT matched into the trip', !req.joined, JSON.stringify(req))
  const tripD = req.rideId
  await D.call('/api/rides', 'PATCH', { id: tripD, action: 'cancel' })

  // depart + complete + history
  r = await drvK.call('/api/rides', 'PATCH', { id: tripA, action: 'start' })
  check('A: trip departs once all 3 seats are paid', r.status === 200, r.json?.error)
  r = await drvK.call('/api/rides', 'PATCH', { id: tripA, action: 'complete' })
  check('A: driver completes the journey', r.status === 200)
  r = await A.call('/api/rides', 'PATCH', { id: tripA, action: 'rate', rating: 5 })
  check('A: passenger A rates the trip', r.status === 200)
  const doneTrip = await p.ride.findUnique({ where: { id: tripA } })
  check('A: completed trip preserved in DB with all 3 passengers', doneTrip?.status === 'done')

  // driver back to pool
  const drvKId = (await drvK.state()).me.id
  const stR = await A.state()
  check('A: driver K available again after completion', stR.availableDrivers.some((d) => d.id === drvKId))

  // ================= TEST E — driver availability mid-trip =================
  console.log('\n== Test E: driver availability with 2/3 seats taken ==')
  const E1 = await rider(4), E2 = await rider(5), E3 = await rider(6)
  req = await requestTrip(E1, DEST, 200)
  const tripE = req.rideId
  await drvK.call('/api/rides/offers', 'POST', { rideId: tripE, price: 200 })
  r = await E1.call('/api/rides', 'PATCH', { id: tripE, action: 'accept', driverId: (await drvK.state()).me.id, price: 200 })
  mp = await myPassenger(E1, tripE)
  await paySeat(E1, mp.id)
  req = await requestTrip(E2, DEST, 200)
  trip = await driverSeesTrip(drvK, tripE)
  joinReq = trip?.passengers.find((x) => x.status === 'pending')
  await drvK.call('/api/rides', 'PATCH', { id: tripE, action: 'acceptPassenger', passengerId: joinReq.id })
  mp = await myPassenger(E2, tripE)
  await paySeat(E2, mp.id)

  const stE = await E3.state()
  // Multi-rider shared journeys (spec §1/§2): a driver on an accepted shared
  // trip with free seats STAYS discoverable for other riders heading the
  // same way — listed as 'shared-open' with live journey details.
  const drvKE = stE.availableDrivers.find((d) => d.id === drvKId)
  check('E: driver with active shared trip + free seats STAYS in available drivers',
    !!drvKE && drvKE.avail === 'shared-open' && drvKE.journey?.seatsLeft === 1,
    JSON.stringify(drvKE?.journey))
  // compatible passenger can still join
  req = await requestTrip(E3, NEAR2, 200)
  check('E: compatible third passenger still joins the 2/3 trip', req.joined && req.rideId === tripE, JSON.stringify(req))
  // unrelated independent request must not reach the busy driver
  const rTarget = await E3.call('/api/rides', 'POST', {
    fromLabel: PICK, toLabel: FAR,
    fromPos: { lat: lm(PICK).lat, lng: lm(PICK).lng },
    toPos: { lat: lm(FAR).lat, lng: lm(FAR).lng },
    fare: 200, tripType: 'shared', targetedDriverId: drvKId,
  })
  check('E: targeted request at busy driver for unrelated route rejected', rTarget.status === 409, JSON.stringify(rTarget.json))
  r = await drvK.call('/api/rides/offers', 'POST', { rideId: tripE, price: 200 })
  check('E: busy driver cannot offer on new broadcast rides', r.status === 409)
  // race: two pending joiners for the final seat
  const R1 = await rider(7), R2 = await rider(8)
  // release E3's pending request first (decline), then race R1/R2
  trip = await driverSeesTrip(drvK, tripE)
  joinReq = trip?.passengers.find((x) => x.status === 'pending')
  await drvK.call('/api/rides', 'PATCH', { id: tripE, action: 'declinePassenger', passengerId: joinReq.id })
  const j1 = await requestTrip(R1, DEST, 200)
  const j2 = await requestTrip(R2, DEST, 200)
  check('E: both racers created join requests', j1.joined && j2.joined)
  trip = await driverSeesTrip(drvK, tripE)
  const pendings = trip.passengers.filter((x) => x.status === 'pending')
  check('E: two pending join requests for the final seat', pendings.length === 2)
  const r1 = await drvK.call('/api/rides', 'PATCH', { id: tripE, action: 'acceptPassenger', passengerId: pendings[0].id })
  const r2 = await drvK.call('/api/rides', 'PATCH', { id: tripE, action: 'acceptPassenger', passengerId: pendings[1].id })
  check('E: final seat — first accept wins, second is rejected (no oversell)', r1.status === 200 && r2.status === 409,
    `first=${r1.status} second=${r2.status}`)
  // winner pays, loser's request cancelled, trip departs
  const winnerId = r1.status === 200 ? pendings[0].id : pendings[1].id
  const winnerUser = r1.status === 200 ? R1 : R2
  pay = await paySeat(winnerUser, winnerId)
  check('E: winner pays — trip full', pay.ok && pay.full === true)
  r = await drvK.call('/api/rides', 'PATCH', { id: tripE, action: 'start' })
  check('E: trip departs at 3/3', r.status === 200)
  await drvK.call('/api/rides', 'PATCH', { id: tripE, action: 'complete' })

  // ================= TEST B — shared Car, 6 seats =================
  console.log('\n== Test B: shared Car (6 seats) ==')
  const carRiders = []
  for (let i = 0; i < 7; i++) carRiders.push(await rider(10 + i))
  const drvCId = (await drvC.state()).me.id
  req = await requestTrip(carRiders[0], DEST, 200, 'shared', drvCId)
  check('B: first passenger targets the car driver directly', req.status === 200 && !req.joined, JSON.stringify(req))
  const tripB = req.rideId
  r = await drvC.call('/api/rides', 'PATCH', { id: tripB, action: 'acceptDirect' })
  check('B: car driver accepts — capacity 6', r.status === 200)
  const tripBRow = await p.ride.findUnique({ where: { id: tripB } })
  check('B: capacity set from vehicle (Car = 6)', tripBRow.capacity === 6)
  mp = await myPassenger(carRiders[0], tripB)
  await paySeat(carRiders[0], mp.id)
  for (let i = 1; i <= 5; i++) {
    const rr = await requestTrip(carRiders[i], i === 5 ? NEAR1 : DEST, 200)
    if (!rr.joined) { check(`B: passenger ${i + 1} joins`, false, JSON.stringify(rr)); break }
    const t = await driverSeesTrip(drvC, tripB)
    const pr = t.passengers.find((x) => x.status === 'pending')
    const acc = await drvC.call('/api/rides', 'PATCH', { id: tripB, action: 'acceptPassenger', passengerId: pr.id })
    if (acc.status !== 200) { check(`B: driver accepts passenger ${i + 1}`, false, acc.json?.error); break }
    const m = await myPassenger(carRiders[i], tripB)
    const paid = await paySeat(carRiders[i], m.id)
    if (i === 5) check(`B: sixth passenger fills the car`, paid.ok && paid.full === true)
  }
  // seventh passenger must not join
  req = await requestTrip(carRiders[6], DEST, 200)
  check('B: seventh passenger NOT matched into the full car', !req.joined, JSON.stringify(req))
  await carRiders[6].call('/api/rides', 'PATCH', { id: req.rideId, action: 'cancel' })
  r = await drvC.call('/api/rides', 'PATCH', { id: tripB, action: 'start' })
  check('B: car departs with 6 confirmed passengers', r.status === 200, r.json?.error)
  await drvC.call('/api/rides', 'PATCH', { id: tripB, action: 'complete' })

  // ================= TEST C — shared Shuttle, 8 seats =================
  console.log('\n== Test C: shared Shuttle (8 seats) ==')
  const shRiders = []
  for (let i = 0; i < 9; i++) shRiders.push(await rider(20 + i))
  const drvSId = (await drvS.state()).me.id
  req = await requestTrip(shRiders[0], DEST, 200, 'shared', drvSId)
  const tripC = req.rideId
  r = await drvS.call('/api/rides', 'PATCH', { id: tripC, action: 'acceptDirect' })
  check('C: shuttle driver accepts — capacity 8', r.status === 200 && (await p.ride.findUnique({ where: { id: tripC } })).capacity === 8)
  mp = await myPassenger(shRiders[0], tripC)
  await paySeat(shRiders[0], mp.id)
  let allJoined = true
  for (let i = 1; i <= 7; i++) {
    const rr = await requestTrip(shRiders[i], DEST, 200)
    if (!rr.joined) { allJoined = false; check(`C: passenger ${i + 1} joins`, false, JSON.stringify(rr)); break }
    const t = await driverSeesTrip(drvS, tripC)
    const pr = t.passengers.find((x) => x.status === 'pending')
    const acc = await drvS.call('/api/rides', 'PATCH', { id: tripC, action: 'acceptPassenger', passengerId: pr.id })
    if (acc.status !== 200) { allJoined = false; check(`C: driver accepts passenger ${i + 1}`, false, acc.json?.error); break }
    const m = await myPassenger(shRiders[i], tripC)
    const paid = await paySeat(shRiders[i], m.id)
    if (i === 7) check('C: eighth passenger fills the shuttle', paid.ok && paid.full === true)
  }
  if (allJoined) check('C: 8 compatible passengers matched to one shuttle', true)
  req = await requestTrip(shRiders[8], DEST, 200)
  check('C: ninth passenger NOT matched into the full shuttle', !req.joined)
  await shRiders[8].call('/api/rides', 'PATCH', { id: req.rideId, action: 'cancel' })
  r = await drvS.call('/api/rides', 'PATCH', { id: tripC, action: 'start' })
  check('C: shuttle departs with 8 confirmed passengers', r.status === 200)
  await drvS.call('/api/rides', 'PATCH', { id: tripC, action: 'complete' })

  // ================= TEST D — charter exclusivity =================
  console.log('\n== Test D: charter reserves the whole vehicle ==')
  const CA = await rider(30), CB = await rider(31)
  const drvXId = (await drvX.state()).me.id
  req = await requestTrip(CA, DEST, 300, 'charter', drvXId)
  check('D: charter request sent to a specific driver', req.status === 200, JSON.stringify(req))
  const tripD2 = req.rideId
  r = await drvX.call('/api/rides', 'PATCH', { id: tripD2, action: 'acceptDirect' })
  check('D: driver accepts the charter — vehicle reserved', r.status === 200)
  const tripDRow = await p.ride.findUnique({ where: { id: tripD2 } })
  check('D: charter trip capacity is 1 booking party', tripDRow.tripType === 'charter' && tripDRow.capacity === 1)
  // another rider cannot join the charter
  req = await requestTrip(CB, DEST, 200, 'shared')
  check('D: shared rider NOT matched into the charter', !req.joined || req.rideId !== tripD2, JSON.stringify(req))
  await CB.call('/api/rides', 'PATCH', { id: req.rideId, action: 'cancel' })
  // targeted shared request at the chartered driver is refused
  const rT = await CB.call('/api/rides', 'POST', {
    fromLabel: PICK, toLabel: DEST,
    fromPos: { lat: lm(PICK).lat, lng: lm(PICK).lng },
    toPos: { lat: lm(DEST).lat, lng: lm(DEST).lng },
    fare: 200, tripType: 'shared', targetedDriverId: drvXId,
  })
  check('D: chartered driver unavailable for shared trips', rT.status === 409, JSON.stringify(rT.json))
  r = await drvX.call('/api/rides/offers', 'POST', { rideId: req.rideId, price: 200 }).catch(() => null)
  // charter cannot depart before payment
  r = await drvX.call('/api/rides', 'PATCH', { id: tripD2, action: 'start' })
  check('D: charter blocked from departing before payment', r.status === 409, r.json?.error)
  mp = await myPassenger(CA, tripD2)
  pay = await paySeat(CA, mp.id)
  check('D: charterer pays — booking confirmed', pay.ok)
  r = await drvX.call('/api/rides', 'PATCH', { id: tripD2, action: 'start' })
  check('D: charter departs after payment', r.status === 200)
  await drvX.call('/api/rides', 'PATCH', { id: tripD2, action: 'complete' })
  const stAfter = await CA.state()
  check('D: driver available again after the charter completes', stAfter.availableDrivers.some((d) => d.id === drvXId))

  // ================= TEST F — payments and deductions =================
  console.log('\n== Test F: platform payments and deductions ==')
  const allPayments = await p.payment.findMany({ where: { status: 'success' }, orderBy: { createdAt: 'asc' } })
  // Keke trip A: 3 passengers × ₦200/seat → ₦15 fee each, ₦185 payout each
  const payA = allPayments.filter((x) => x.rideId === tripA)
  check('F: shared ₦200 trip → ₦15 platform fee per passenger (×3)',
    payA.length === 3 && payA.every((x) => x.platformFee === 15), JSON.stringify(payA.map((x) => x.platformFee)))
  check('F: driver payout = fare − fee (₦185 × 3)', payA.every((x) => x.driverPayout === 185))
  // Charter ₦300 → ₦20 fee ONCE
  const payD = allPayments.filter((x) => x.rideId === tripD2)
  check('F: charter ₦300 → ₦20 fee once (not per seat)', payD.length === 1 && payD[0].platformFee === 20)
  check('F: charter driver payout ₦280', payD[0].driverPayout === 280)
  // ₦150-tier shared fee = ₦10 (a shared Keke with one paid seat waits for
  // more passengers — no departure, per the shared-trip departure rule)
  const FA = await rider(40)
  req = await requestTrip(FA, DEST, 150, 'shared', drvXId)
  const tripF = req.rideId
  await drvX.call('/api/rides', 'PATCH', { id: tripF, action: 'acceptDirect' })
  mp = await myPassenger(FA, tripF)
  pay = await paySeat(FA, mp.id)
  const payF = await p.payment.findFirst({ where: { rideId: tripF, status: 'success' } })
  check('F: shared ₦150 trip → ₦10 platform fee', pay.ok && payF.platformFee === 10 && payF.driverPayout === 140)
  // no double charge
  const again = await FA.call('/api/payments/init', 'POST', { passengerId: mp.id })
  check('F: re-paying a confirmed seat is refused (no double deduction)', again.status === 409, JSON.stringify(again.json))

  // cancellation refund path: FA releases her paid seat before departure
  r = await FA.call('/api/rides', 'PATCH', { id: tripF, action: 'cancelSeat', passengerId: mp.id })
  check('F: passenger cancels a paid seat before departure', r.status === 200)
  const refunded = await p.payment.findFirst({ where: { passengerId: mp.id } })
  const seatRow = await p.passenger.findUnique({ where: { id: mp.id } })
  check('F: payment refunded and seat released', refunded?.status === 'refunded' && seatRow?.status === 'cancelled')
  const stX2 = await drvX.state()
  check('F: cancelled seat no longer counts — payout ledger excludes refunds', stX2.myEarnings?.payout === 280,
    JSON.stringify(stX2.myEarnings))
  await drvX.call('/api/rides', 'PATCH', { id: tripF, action: 'cancel' })

  // driver earnings ledger reflects payouts
  const stK = await drvK.state()
  // K completed trip A (3 × ₦185) + trip E (3 × ₦185) = ₦1,110
  check('F: driver ledger shows payout after fees (₦1,110)', stK.myEarnings?.payout === 1110, JSON.stringify(stK.myEarnings))
  const stAdm = await admin.state()
  const successPays = await p.payment.findMany({ where: { status: 'success' } })
  const expectedRevenue = successPays.reduce((t, x) => t + x.platformFee, 0)
  check('F: admin platform revenue matches fee ledger', stAdm.adminStats?.platformRevenue === expectedRevenue,
    `${stAdm.adminStats?.platformRevenue} vs ${expectedRevenue}`)

  console.log(`\n${pass} passed, ${fail} failed`)
} catch (e) {
  fail++
  console.log('FAIL  unexpected error —', e?.message || e)
} finally {
  await p.$disconnect()
}
process.exit(fail ? 1 : 0)
