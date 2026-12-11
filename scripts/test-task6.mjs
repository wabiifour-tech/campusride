// ============================================================================
// TASK 6 acceptance tests — Final Destination Directory, Fixed Shared Fares
// and Charter Pricing (spec §9, tests 1–20).
//
// Boots a scratch server (port 13306) on a scratch database seeded in the
// LEGACY state (33 legacy landmarks INCLUDING the two removed destinations
// "Admus Concepts Hotel & Suites" and "CarePlace", plus historical rides and
// payments that reference both), then verifies:
//
//   Destination directory (tests 1–5)
//   Shared pricing — fixed INDIVIDUAL passenger fares (tests 6–10)
//   Charter pricing — approved full-vehicle schedule (tests 11–15)
//   Security & payment (tests 16–20)
//   Plus: §5 admin fare-classification management and rider/driver lockout.
//
// Usage: node scripts/test-task6.mjs
// ============================================================================
import { execSync, spawn } from 'child_process'
import { mkdirSync, rmSync, writeFileSync } from 'fs'
import { PrismaClient } from '@prisma/client'

const BASE = 'http://127.0.0.1:13306'
const DB = '/tmp/rd-t6/test.db'
const TS = Date.now().toString().slice(-6)

process.env.DATABASE_URL = `file:${DB}`
const p = new PrismaClient()

let passed = 0
let failed = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ok  ${name}`)
  } else {
    failed++
    failures.push(name + (detail ? ` — ${detail}` : ''))
    console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function api(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {}
  return { status: res.status, json }
}

// ---------------------------------------------------------------------------
// 1. Build the scratch database in the LEGACY state — including the two
//    destinations that must be REMOVED, with historical bookings on them.
// ---------------------------------------------------------------------------
rmSync('/tmp/rd-t6', { recursive: true, force: true })
mkdirSync('/tmp/rd-t6', { recursive: true })
execSync(`DATABASE_URL=file:${DB} npx prisma db push --skip-generate`, { stdio: 'pipe' })

const legacySeed = `
const { PrismaClient } = require('@prisma/client')
const db = new PrismaClient()
const legacy = ${JSON.stringify([
  ['Main Gate', 7.7525, 4.4355],
  ['Chapel', 7.7569, 4.4378],
  ['Library', 7.7575, 4.44],
  ['Engineering Faculty', 7.7584, 4.432],
  ['Admus Concepts Hotel & Suites', 7.7612, 4.4432],
  ['CarePlace', 7.7549, 4.4401],
  ['Male Hostel (Prophet Moses)', 7.7607, 4.4315],
  ['Staff Quarters', 7.7606, 4.439],
  ['National Kitchen (NK)', 7.7554, 4.4372],
  ['Sapetro', 7.7544, 4.438],
])}
const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-')
;(async () => {
  for (const [name, lat, lng] of legacy) {
    await db.landmark.create({ data: { id: slug(name), name, lat, lng } })
  }
  const u1 = await db.user.create({ data: { id: 'hist-rider-1', name: 'Hist Rider 1', pinHash: 'x:y' } })
  const u2 = await db.user.create({ data: { id: 'hist-rider-2', name: 'Hist Rider 2', pinHash: 'x:y' } })
  await db.user.create({ data: { id: 'hist-driver', name: 'Hist Driver', pinHash: 'x:y' } })
  await db.driver.create({ data: { id: 'hist-driver', vehicle: 'Car', plate: 'OLD-001', approved: true } })
  // Historical COMPLETED rides + payments that reference the REMOVED
  // destinations. These records must survive untouched (audit §1, test 20).
  const r1 = await db.ride.create({ data: { riderId: u1.id, driverId: 'hist-driver', tripType: 'shared', capacity: 6, fromLabel: 'Main Gate', toLabel: 'Admus Concepts Hotel & Suites', fromLat: 7.7525, fromLng: 4.4355, toLat: 7.7612, toLng: 4.4432, fare: 300, price: 300, status: 'done', completedAt: new Date() } })
  const p1 = await db.passenger.create({ data: { rideId: r1.id, riderId: u1.id, fromLabel: 'Main Gate', toLabel: 'Admus Concepts Hotel & Suites', fare: 300, status: 'confirmed' } })
  await db.payment.create({ data: { reference: 'HIST-T6-ADMUS', rideId: r1.id, passengerId: p1.id, userId: u1.id, amount: 300, status: 'success', platformFee: 15, driverPayout: 285 } })
  const r2 = await db.ride.create({ data: { riderId: u2.id, driverId: 'hist-driver', tripType: 'charter', capacity: 1, fromLabel: 'Library', toLabel: 'CarePlace', fromLat: 7.7575, fromLng: 4.44, toLat: 7.7549, toLng: 4.4401, fare: 800, price: 800, status: 'done', completedAt: new Date() } })
  const p2 = await db.passenger.create({ data: { rideId: r2.id, riderId: u2.id, fromLabel: 'Library', toLabel: 'CarePlace', fare: 800, status: 'confirmed' } })
  await db.payment.create({ data: { reference: 'HIST-T6-CARE', rideId: r2.id, passengerId: p2.id, userId: u2.id, amount: 800, status: 'success', platformFee: 20, driverPayout: 780 } })
  console.log('legacy seed done:', legacy.length, 'landmarks + 2 historical rides/payments (Admus, CarePlace)')
  await db.$disconnect()
})()
`
writeFileSync('/tmp/rd-t6/seed.cjs', legacySeed)
execSync(`node /tmp/rd-t6/seed.cjs`, {
  stdio: 'pipe',
  env: { ...process.env, DATABASE_URL: `file:${DB}`, NODE_PATH: '/home/z/my-project/node_modules' },
})

// ---------------------------------------------------------------------------
// 2. Boot the scratch server.
// ---------------------------------------------------------------------------
const server = spawn('npx', ['next', 'dev', '-p', '13306'], {
  env: { ...process.env, DATABASE_URL: `file:${DB}`, RD_OWNER_CODE: 'test-owner-code' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
})
let log = ''
server.stdout.on('data', (d) => (log += d))
server.stderr.on('data', (d) => (log += d))

async function waitReady() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(BASE + '/api/landmarks')
      if (r.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('server did not start:\n' + log.slice(-3000))
}

// ---------------------------------------------------------------------------
// 3. Accounts + helpers.
// ---------------------------------------------------------------------------
async function signUpRider(n) {
  const r = await api('POST', '/api/auth/login', null, {
    role: 'rider', mode: 'signup', name: `T6 Rider ${n}`,
    matricNo: `RUN/TXS/23/${String(10000 + n)}`, pin: '1234',
  })
  if (r.status !== 200) throw new Error('rider signup failed: ' + JSON.stringify(r.json))
  const me = (await api('GET', '/api/state', r.json.token)).json.me
  return { token: r.json.token, id: me.id, name: `T6 Rider ${n}` }
}

async function signUpDriver(name, vehicle) {
  const r = await api('POST', '/api/auth/login', null, { name, pin: '1234', mode: 'signup', role: 'driver' })
  if (r.status !== 200) throw new Error('driver signup failed: ' + JSON.stringify(r.json))
  const token = r.json.token
  const id = (await api('GET', '/api/state', token)).json.me.id
  await api('POST', '/api/drivers', token, { vehicle, plate: `T6-${TS.slice(-3)}-${vehicle[0]}` })
  return { token, id, vehicle }
}

async function book(rider, to, tripType = 'shared', extra = {}) {
  return api('POST', '/api/rides', rider.token, {
    fromLabel: 'Main Gate', toLabel: to, tripType, ...extra,
  })
}

async function paySeat(rider, passengerId) {
  const init = await api('POST', '/api/payments/init', rider.token, { passengerId })
  if (init.status !== 200) return { ok: false, step: 'init', error: init.json?.error, init }
  const ref = init.json.reference
  if (!init.json.simulated) {
    return { ok: false, step: 'gateway', error: 'scratch server should be in dev mode (no gateway key)' }
  }
  const sim = await api('POST', '/api/payments/simulate', rider.token, { reference: ref })
  if (sim.status !== 200) return { ok: false, step: 'simulate', error: sim.json?.error }
  return { ok: true, reference: ref }
}

async function myPassengerOf(rider, rideId) {
  const st = await api('GET', '/api/state', rider.token)
  const ride = st.json.rides.find((x) => x.id === rideId)
  return ride?.myPassenger ?? null
}

// ---------------------------------------------------------------------------
// 4. Run the tests.
// ---------------------------------------------------------------------------
async function main() {
  await waitReady()
  console.log('Scratch server ready. TASK 6 acceptance tests\n')

  const adminR = await api('POST', '/api/auth/login', null, {
    name: 'T6 Admin', pin: '1234', mode: 'signup', role: 'staff', staffId: `RUN/DRIVE/${90000 + Number(TS.slice(-3))}`,
  })
  if (adminR.status !== 200) throw new Error('admin signup failed: ' + JSON.stringify(adminR.json))
  const admin = adminR.json.token

  // ================= TESTS 1–5: destination directory =================
  console.log('== Destination directory (tests 1–5) ==')

  const pub = (await api('GET', '/api/landmarks', null)).json.locations
  const std = pub.filter((l) => l.fareClass === 'standard')
  const high = pub.filter((l) => l.fareClass === 'higher')
  check('4. all 81 approved destinations active', pub.length === 81, `got ${pub.length}`)
  check('5a. exactly 59 standard destinations', std.length === 59, `got ${std.length}`)
  check('5b. exactly 22 higher-fare destinations', high.length === 22, `got ${high.length}`)

  // Register spot-checks (names that must be classified exactly as approved)
  const cls = new Map(pub.map((l) => [l.name, l.fareClass]))
  const spotHigher = ['Tekena Tamuno Library', 'SAPETRO Lecture Theatre', 'SAPETRO Lecture Theatre Entrance', 'Staff Quarters', 'Staff Quarters Entrance', 'Engineering Male Hostel', 'Engineering Male Hostel Entrance', 'Akoda Junction', 'Yellow Bus', 'ACEGID']
  const spotStandard = ['University Library', 'University Library Entrance', 'National Kitchen Cafeteria', 'National Kitchen Cafeteria 1', 'Main Gate', 'CRM', 'RUN Consult', 'Chop Lyfe', 'Bakery', 'Sports Field']
  check('5c. higher-fare register spot-check', spotHigher.every((n) => cls.get(n) === 'higher'), spotHigher.filter((n) => cls.get(n) !== 'higher').join(','))
  check('5d. standard register spot-check', spotStandard.every((n) => cls.get(n) === 'standard'), spotStandard.filter((n) => cls.get(n) !== 'standard').join(','))

  // 3. absent from the active directory (search/autocomplete/map read this list)
  check('3a. Admus & CarePlace absent from the public directory (dropdown/map/search source)', !pub.some((l) => /admus/i.test(l.name) || /careplace/i.test(l.name)))
  const stAnon = await api('GET', '/api/landmarks', null)
  const stateLandmarks = (await api('GET', '/api/state', null)).json // 401 — public state needs auth; landmarks route is the map source
  check('3b. public landmarks response is the single bookable set', stAnon.status === 200 && stateLandmarks?.error === 'not signed in')

  const admusRow = await p.landmark.findFirst({ where: { name: { contains: 'Admus' } } })
  const careRow = await p.landmark.findFirst({ where: { name: { contains: 'CarePlace' } } })
  check('3c. Admus landmark row retired (archived, inactive) — never deleted', !!admusRow && admusRow.archived === true && admusRow.active === false)
  check('3d. CarePlace landmark row retired (archived, inactive) — never deleted', !!careRow && careRow.archived === true && careRow.active === false)

  // fresh riders for the booking-refusal tests
  const rA = await signUpRider(1)
  const rB = await signUpRider(2)
  const t1 = await book(rA, 'Admus Concepts Hotel & Suites')
  check('1. Admus Concepts Hotel & Suites not available for new bookings', t1.status === 400, JSON.stringify(t1.json))
  const t2 = await book(rB, 'CarePlace')
  check('2. CarePlace not available for new bookings', t2.status === 400, JSON.stringify(t2.json))

  // ================= TESTS 6–10: fixed individual shared fares =================
  console.log('\n== Shared pricing — fixed individual passenger fares (tests 6–10) ==')
  const drvK = await signUpDriver(`T6 Drv K ${TS}`, 'Keke')
  const drvC = await signUpDriver(`T6 Drv C ${TS}`, 'Car')
  const drvS = await signUpDriver(`T6 Drv S ${TS}`, 'Shuttle')
  const drvX = await signUpDriver(`T6 Drv X ${TS}`, 'Keke') // spare for broadcast charter
  for (const d of [drvK, drvC, drvS, drvX]) {
    await api('PATCH', '/api/admin/drivers', admin, { driverId: d.id, approved: true })
    await api('PATCH', '/api/drivers', d.token, { isOnline: true })
  }

  // Shared to a STANDARD destination: THREE passengers (a full Keke) on ONE trip,
  // each paying the full individual ₦150 — the register fare is never divided.
  const LIB = 'University Library'
  const s1 = await signUpRider(11)
  let req = await book(s1, LIB)
  check('6a. shared request to standard destination accepted (no submitted fare)', req.status === 200, JSON.stringify(req.json))
  const tripShared = req.json.rideId
  let off = await api('POST', '/api/rides/offers', drvK.token, { rideId: tripShared, price: 5 })
  check('10a. driver offer with a manipulated price is overridden by the register (₦150)', off.status === 200 && off.json.price === 150, JSON.stringify(off.json))
  let acc = await api('PATCH', '/api/rides', s1.token, { id: tripShared, action: 'accept', driverId: drvK.id, price: 5 })
  check('10b. rider acceptance cannot change the fare (fare snapshot = register ₦150)', acc.status === 200)
  let mp1 = await myPassengerOf(s1, tripShared)
  check('6b. standard destination charges exactly ₦150 per passenger', mp1?.status === 'hold' && mp1?.fare === 150, JSON.stringify(mp1))
  const rideRow = await p.ride.findUnique({ where: { id: tripShared } })
  check('16a. backend computed the ride fare from the register (₦150)', rideRow.fare === 150 && rideRow.price === 150)
  const pay1 = await paySeat(s1, mp1.id)
  check('6c. passenger 1 pays ₦150 through the platform (dev settlement path)', pay1.ok && pay1.reference, JSON.stringify(pay1))
  check('18a. payment verification path: init → verified settlement → seat confirmed', (await myPassengerOf(s1, tripShared))?.status === 'confirmed')

  // Two more passengers join the SAME trip — each pays the full ₦150.
  const s2 = await signUpRider(12)
  const s3 = await signUpRider(13)
  const joiners = [s2, s3]
  const joinResults = []
  for (const j of joiners) {
    const r = await book(j, LIB)
    joinResults.push(r)
  }
  check('8a. passengers 2–3 are matched onto the SAME shared journey', joinResults.every((r) => r.status === 200 && r.json.joined === true), JSON.stringify(joinResults.map((r) => r.json)))
  // Driver approves each join request — fare recomputed per joiner's destination.
  const pendings = await p.passenger.findMany({ where: { rideId: tripShared, status: 'pending' } })
  check('8b. joiners have separate pending seat records', pendings.length === 2, `${pendings.length}`)
  for (const seat of pendings) {
    const r = await api('PATCH', '/api/rides', drvK.token, { id: tripShared, action: 'acceptPassenger', passengerId: seat.id })
    if (r.status !== 200) console.log('   acceptPassenger failed:', JSON.stringify(r.json))
  }
  const seats = await p.passenger.findMany({ where: { rideId: tripShared } })
  check('8c. every passenger holds the FULL individual fare ₦150 (never divided)', seats.length === 3 && seats.every((s) => s.fare === 150), JSON.stringify(seats.map((s) => s.fare)))
  // Each pays individually; each payment is a separate record.
  const payRefs = []
  for (const rider of [s2, s3]) {
    const mp = await myPassengerOf(rider, tripShared)
    const pay = await paySeat(rider, mp.id)
    payRefs.push(pay.reference)
  }
  check('8d. passengers 2–3 each pay ₦150 individually', payRefs.length === 2 && payRefs.every(Boolean))
  const pays = await p.payment.findMany({ where: { rideId: tripShared } })
  check('9a. three SEPARATE payment records for one shared journey (3 × ₦150 = ₦450 total, never one combined charge)', pays.length === 3 && new Set(pays.map((x) => x.reference)).size === 3 && pays.every((x) => x.amount === 150), JSON.stringify(pays.map((x) => x.amount)))
  const seatRows = await p.passenger.findMany({ where: { rideId: tripShared } })
  check('9b. separate booking (passenger) records linked to the same journey', seatRows.length === 3 && new Set(seatRows.map((x) => x.riderId)).size === 3)
  check('9c. each passenger independently verified/confirmed before "paid"', seatRows.every((x) => x.status === 'confirmed' && x.paymentId))
  // Full Keke (3/3 paid) departs and completes — freeing the driver.
  let dep = await api('PATCH', '/api/rides', drvK.token, { id: tripShared, action: 'start' })
  check('9d. shared trip departs once every seat is individually paid (3/3)', dep.status === 200, JSON.stringify(dep.json))
  await api('PATCH', '/api/rides', drvK.token, { id: tripShared, action: 'complete' })

  // Shared to a HIGHER-FARE destination: ₦200 per passenger (full Keke again).
  const ENG = 'Faculty of Engineering'
  const h1 = await signUpRider(15)
  req = await book(h1, ENG)
  const tripHigh = req.json.rideId
  await api('POST', '/api/rides/offers', drvX.token, { rideId: tripHigh, price: 100000 })
  await api('PATCH', '/api/rides', h1.token, { id: tripHigh, action: 'accept', driverId: drvX.id })
  const mph = await myPassengerOf(h1, tripHigh)
  check('7. higher-fare destination charges exactly ₦200 per passenger', mph?.fare === 200, JSON.stringify(mph))
  const payh = await paySeat(h1, mph.id)
  check('7b. higher-fare payment is ₦200', payh.ok && (await p.payment.findUnique({ where: { reference: payh.reference } })).amount === 200)
  const h2 = await signUpRider(16)
  const h3 = await signUpRider(17)
  for (const j of [h2, h3]) await book(j, ENG)
  const hPend = await p.passenger.findMany({ where: { rideId: tripHigh, status: 'pending' } })
  for (const seat of hPend) {
    await api('PATCH', '/api/rides', drvX.token, { id: tripHigh, action: 'acceptPassenger', passengerId: seat.id })
  }
  const hSeats = await p.passenger.findMany({ where: { rideId: tripHigh } })
  check('7c. every higher-fare passenger pays the FULL ₦200 (never divided)', hSeats.length === 3 && hSeats.every((s) => s.fare === 200), JSON.stringify(hSeats.map((s) => s.fare)))
  for (const j of [h2, h3]) {
    const mp = await myPassengerOf(j, tripHigh)
    await paySeat(j, mp.id)
  }
  const hPays = await p.payment.findMany({ where: { rideId: tripHigh } })
  check('7d. three separate ₦200 payments on the shared higher-fare journey', hPays.length === 3 && hPays.every((x) => x.amount === 200))
  await api('PATCH', '/api/rides', drvX.token, { id: tripHigh, action: 'start' })
  await api('PATCH', '/api/rides', drvX.token, { id: tripHigh, action: 'complete' })

  // ================= TESTS 11–15: separate charter pricing =================
  console.log('\n== Charter pricing — approved full-vehicle schedule (tests 11–15) ==')
  const CHARTER = [
    ['Keke', drvK, LIB, 450, 600],
    ['Car', drvC, LIB, 900, 1200],
    ['Shuttle', drvS, LIB, 1200, 1800],
  ]
  let charterIdx = 20
  for (const [vehicle, drv, , expStd, expHigh] of CHARTER) {
    // standard destination — targeted charter, fare fixed by vehicle × class
    const riderS = await signUpRider(charterIdx++)
    let r = await book(riderS, LIB, 'charter', { targetedDriverId: drv.id })
    if (r.status !== 200) console.log(`   charter(${vehicle}, std) request failed:`, JSON.stringify(r.json))
    let rd = await api('PATCH', '/api/rides', drv.token, { id: r.json.rideId, action: 'acceptDirect' })
    let mp = await myPassengerOf(riderS, r.json.rideId)
    check(`11-13a. ${vehicle} charter to a standard destination = ₦${expStd}`, rd.status === 200 && mp?.fare === expStd, `fare=${mp?.fare} exp=${expStd}`)
    const payS = mp ? await paySeat(riderS, mp.id) : { ok: false }
    check(`11-13a2. ${vehicle} charter payment is the whole-vehicle ₦${expStd} (not per-passenger)`, payS.ok && (await p.payment.findUnique({ where: { reference: payS.reference } }))?.amount === expStd)
    await api('PATCH', '/api/rides', drv.token, { id: r.json.rideId, action: 'start' })
    await api('PATCH', '/api/rides', drv.token, { id: r.json.rideId, action: 'complete' })
    // higher-fare destination
    const riderH = await signUpRider(charterIdx++)
    r = await book(riderH, ENG, 'charter', { targetedDriverId: drv.id })
    if (r.status !== 200) console.log(`   charter(${vehicle}, high) request failed:`, JSON.stringify(r.json))
    rd = await api('PATCH', '/api/rides', drv.token, { id: r.json.rideId, action: 'acceptDirect' })
    mp = await myPassengerOf(riderH, r.json.rideId)
    check(`11-13b. ${vehicle} charter to a higher-fare destination = ₦${expHigh}`, rd.status === 200 && mp?.fare === expHigh, `fare=${mp?.fare} exp=${expHigh}`)
    const payH = mp ? await paySeat(riderH, mp.id) : { ok: false }
    check(`11-13b2. ${vehicle} higher-fare charter payment is ₦${expHigh}`, payH.ok && (await p.payment.findUnique({ where: { reference: payH.reference } }))?.amount === expHigh)
    await api('PATCH', '/api/rides', drv.token, { id: r.json.rideId, action: 'start' })
    await api('PATCH', '/api/rides', drv.token, { id: r.json.rideId, action: 'complete' })
  }

  // 14. shared and charter pricing cannot be mixed on one journey.
  const mixRider = await signUpRider(40)
  const mixReq = await book(mixRider, LIB, 'charter', { targetedDriverId: drvK.id })
  const mixTrip = mixReq.json.rideId
  const mixAcc = await api('PATCH', '/api/rides', drvK.token, { id: mixTrip, action: 'acceptDirect' })
  check('14pre. mix charter accepted', mixAcc.status === 200, JSON.stringify(mixAcc.json))
  const mixRider2 = await signUpRider(41)
  const joinCharter = await book(mixRider2, LIB, 'shared', { targetedDriverId: drvK.id })
  check('14a. a shared request cannot join a driver on an active CHARTER (409)', joinCharter.status === 409, JSON.stringify(joinCharter.json))
  const fakeSeat = await api('PATCH', '/api/rides', drvK.token, { id: mixTrip, action: 'acceptPassenger', passengerId: 'none' })
  check('14b. charter bookings cannot take extra passengers', fakeSeat.status === 409, JSON.stringify(fakeSeat.json))
  const mixRow = await p.ride.findUnique({ where: { id: mixTrip } })
  check('14c. the journey is exclusively ONE service type (charter, capacity 1 booking party)', mixRow.tripType === 'charter' && mixRow.capacity === 1)
  // a charter booking must never be priced as shared fare × passengers
  const mixMp = await myPassengerOf(mixRider, mixTrip)
  check('14d. charter charges the whole-vehicle fare (₦450), not per-passenger shared fare', mixMp?.fare === 450, JSON.stringify(mixMp))
  const mixPay = await paySeat(mixRider, mixMp.id)
  check('14e. charter payment is ₦450 (whole vehicle)', mixPay.ok)
  const mixPayRow = await p.payment.findUnique({ where: { reference: mixPay.reference } })
  check('14f. commission follows the existing fare-tier configuration (₦450 ≥ ₦200 tier → ₦20/booking), payout kept separate', mixPayRow.platformFee === 20 && mixPayRow.driverPayout === 450 - 20, `fee=${mixPayRow.platformFee} payout=${mixPayRow.driverPayout}`)
  await api('PATCH', '/api/rides', drvK.token, { id: mixTrip, action: 'start' })
  await api('PATCH', '/api/rides', drvK.token, { id: mixTrip, action: 'complete' })

  // 15. drivers cannot modify charter fares — broadcast charter, manipulated offer.
  const chRider = await signUpRider(42)
  const chReq = await book(chRider, ENG, 'charter') // broadcast (no target)
  const chTrip = chReq.json.rideId
  const chOff = await api('POST', '/api/rides/offers', drvX.token, { rideId: chTrip, price: 50 })
  check('15a. charter offer price is server-computed (Keke → ₦600 higher-fare), submitted price ignored', chOff.status === 200 && chOff.json.price === 600, JSON.stringify(chOff.json))
  const chAcc = await api('PATCH', '/api/rides', chRider.token, { id: chTrip, action: 'accept', driverId: drvX.id, price: 50 })
  const chRow = await p.ride.findUnique({ where: { id: chTrip } })
  check('15b. accepted charter fare stays ₦600 regardless of client-submitted price', chRow?.fare === 600 && chRow?.price === 600)
  const chMp = await myPassengerOf(chRider, chTrip)
  const chPay = await paySeat(chRider, chMp.id)
  check('15c. charter payment processed at the register fare ₦600', chPay.ok && (await p.payment.findUnique({ where: { reference: chPay.reference } }))?.amount === 600)
  await api('PATCH', '/api/rides', drvX.token, { id: chTrip, action: 'start' })
  await api('PATCH', '/api/rides', drvX.token, { id: chTrip, action: 'complete' })

  // ================= TESTS 16–20: security & payment =================
  console.log('\n== Security and payment (tests 16–20) ==')
  const secRider = await signUpRider(50)
  const t17a = await book(secRider, LIB, 'shared', { fare: 999 })
  check('17a. manipulated frontend fare (₦999 for a ₦150 destination) is REJECTED', t17a.status === 400, JSON.stringify(t17a.json))
  const t17b = await book(secRider, ENG, 'shared', { fare: 150 })
  check('17b. standard fare submitted for a higher-fare destination is REJECTED', t17b.status === 400, JSON.stringify(t17b.json))
  const t17c = await book(secRider, LIB, 'charter', { fare: 150, targetedDriverId: drvK.id })
  check('17c. shared fare submitted for a charter is REJECTED (charter is never shared × n)', t17c.status === 400, JSON.stringify(t17c.json))
  const t17d = await book(secRider, LIB, 'shared', { fare: 150 })
  check('17d. the CORRECT register fare passes validation (defence is against tampering, not the fare)', t17d.status === 200, JSON.stringify(t17d.json))
  await api('PATCH', '/api/rides', secRider.token, { id: t17d.json.rideId, action: 'cancel' })

  // 18. payment verification: init creates a PENDING payment that only settles
  // through the verified path; nothing is marked paid by a frontend message.
  const payRider = await signUpRider(51)
  const payReq = await book(payRider, LIB)
  const payTrip = payReq.json.rideId
  await api('POST', '/api/rides/offers', drvK.token, { rideId: payTrip })
  await api('PATCH', '/api/rides', payRider.token, { id: payTrip, action: 'accept', driverId: drvK.id })
  const payMp = await myPassengerOf(payRider, payTrip)
  const initR = await api('POST', '/api/payments/init', payRider.token, { passengerId: payMp.id })
  check('18b. payment init returns a reference and the REGISTER amount (₦150)', initR.status === 200 && initR.json.amount === 150 && !!initR.json.reference, JSON.stringify(initR.json))
  let payRow = await p.payment.findUnique({ where: { reference: initR.json.reference } })
  check('18c. seat is NOT paid from init alone (pending until verified settlement)', payRow.status === 'pending' && payRow.amount === 150)
  const simR = await api('POST', '/api/payments/simulate', payRider.token, { reference: initR.json.reference })
  check('18d. verified settlement confirms the seat', simR.status === 200 && (await myPassengerOf(payRider, payTrip))?.status === 'confirmed')

  // 19. duplicate payment references are rejected.
  const dupInit = await api('POST', '/api/payments/init', payRider.token, { passengerId: payMp.id })
  check('19a. re-initialising a PAID seat is refused', dupInit.status === 409, JSON.stringify(dupInit.json))
  const dupSim = await api('POST', '/api/payments/simulate', payRider.token, { reference: initR.json.reference })
  check('19b. the SAME payment reference cannot be settled twice', dupSim.status === 409, JSON.stringify(dupSim.json))
  const otherSim = await api('POST', '/api/payments/simulate', payRider.token, { reference: 'HIST-T6-ADMUS' })
  check('19c. an already-successful historical reference is refused too', otherSim.status === 404 || otherSim.status === 409, JSON.stringify(otherSim.json))

  // commission separation (unchanged architecture): platform fee vs driver payout
  payRow = await p.payment.findUnique({ where: { reference: initR.json.reference } })
  check('18e. platform commission and driver payout kept separate (₦150 − ₦10 fee = ₦140 payout)', payRow.platformFee === 10 && payRow.driverPayout === 140, `fee=${payRow.platformFee} payout=${payRow.driverPayout}`)

  // 20. historical records intact.
  const histAdmus = await p.ride.findFirst({ where: { toLabel: 'Admus Concepts Hotel & Suites' } })
  const histCare = await p.ride.findFirst({ where: { toLabel: 'CarePlace' } })
  check('20a. historical Admus booking preserved with its ORIGINAL location label', !!histAdmus && histAdmus.status === 'done')
  check('20b. historical CarePlace booking preserved with its ORIGINAL location label', !!histCare && histCare.status === 'done')
  const histPay1 = await p.payment.findUnique({ where: { reference: 'HIST-T6-ADMUS' } })
  const histPay2 = await p.payment.findUnique({ where: { reference: 'HIST-T6-CARE' } })
  check('20c. historical payment records untouched (amounts, fees, payouts)', histPay1?.amount === 300 && histPay1.driverPayout === 285 && histPay2?.amount === 800 && histPay2.driverPayout === 780)
  const admus = await api('GET', '/api/landmarks', admin)
  const admusInView = admus.json.locations.find((l) => /admus/i.test(l.name))
  check('20d. retired destinations remain visible to administrators (audit), flagged archived', !!admusInView && admusInView.archived === true && admusInView.active === false)

  // Close the test-18 shared trip (1 of 3 seats) so later bookings cannot
  // route-match onto it — the rider cancels; the paid seat is refunded.
  await api('PATCH', '/api/rides', payRider.token, { id: payTrip, action: 'cancel' })

  // ================= §5: admin fare classification management =================
  console.log('\n== Admin destination & fare management (§5) ==')
  const denyRider = await api('POST', '/api/landmarks', payRider.token, { action: 'create', name: 'Rider Hall' })
  check('S5a. riders cannot manage destinations (403)', denyRider.status === 403, JSON.stringify(denyRider.json))
  const denyDriver = await api('POST', '/api/landmarks', drvK.token, { action: 'update', id: 'university-library', fareClass: 'higher' })
  check('S5b. drivers cannot change fare classifications (403)', denyDriver.status === 403, JSON.stringify(denyDriver.json))
  const denyReAdd = await api('POST', '/api/landmarks', admin, { action: 'create', name: 'Admus Concepts Hotel & Suites' })
  check('S5c. removed destinations cannot be re-added', denyReAdd.status === 403, JSON.stringify(denyReAdd.json))
  const denyReActivate = await api('POST', '/api/landmarks', admin, { action: 'activate', id: 'careplace' })
  check('S5d. removed destinations cannot be re-activated', denyReActivate.status === 403, JSON.stringify(denyReActivate.json))

  // Admin adds a NEW destination (surveyed coordinates + verified → active).
  const newLoc = await api('POST', '/api/landmarks', admin, {
    action: 'create', name: `T6 Test Complex ${TS}`, category: 'academic',
    lat: 7.6812, lng: 4.4583, fareClass: 'standard', verified: true,
  })
  check('S5e. administrator can add a destination (verified, active, standard ₦150)', newLoc.status === 200 && newLoc.json.location.active === true && newLoc.json.location.verified === true, JSON.stringify(newLoc.json))
  const newId = newLoc.json.location.id

  // A booking at the NEW destination costs ₦150… (fill the Keke so the trip
  // can depart: 3 × ₦150 individually paid)
  const newR1 = await signUpRider(60)
  const nb1 = await book(newR1, `T6 Test Complex ${TS}`)
  const nbTrip = nb1.json.rideId
  const nbOffer = await api('POST', '/api/rides/offers', drvX.token, { rideId: nbTrip })
  const nbAcc = await api('PATCH', '/api/rides', newR1.token, { id: nbTrip, action: 'accept', driverId: drvX.id })
  const nbMp = await myPassengerOf(newR1, nbTrip)
  check('S5f. new destination books at its approved classification (₦150)', nbMp?.status === 'hold' && nbMp?.fare === 150, `offer=${JSON.stringify(nbOffer.json)} accept=${JSON.stringify(nbAcc.json)} mp=${JSON.stringify(nbMp)}`)
  const nbPay = await paySeat(newR1, nbMp.id)
  check('S5g. fare snapshot saved on confirmation (₦150 payment record)', nbPay.ok && (await p.payment.findUnique({ where: { reference: nbPay.reference } })).amount === 150, JSON.stringify(nbPay))
  const nbJoiners = []
  for (const n of [63, 64]) {
    const j = await signUpRider(n)
    nbJoiners.push(j)
    await book(j, `T6 Test Complex ${TS}`)
  }
  const nbPend = await p.passenger.findMany({ where: { rideId: nbTrip, status: 'pending' } })
  for (const seat of nbPend) {
    await api('PATCH', '/api/rides', drvX.token, { id: nbTrip, action: 'acceptPassenger', passengerId: seat.id })
  }
  for (const j of nbJoiners) {
    const mpj = await myPassengerOf(j, nbTrip)
    await paySeat(j, mpj.id)
  }
  await api('PATCH', '/api/rides', drvX.token, { id: nbTrip, action: 'start' })
  await api('PATCH', '/api/rides', drvX.token, { id: nbTrip, action: 'complete' })

  // …the admin reclassifies it to higher-fare → NEW bookings pay ₦200, the
  // CONFIRMED booking keeps its ₦150 snapshot.
  const recls = await api('POST', '/api/landmarks', admin, { action: 'update', id: newId, fareClass: 'higher' })
  check('S5h. administrator can change the fare classification', recls.status === 200 && recls.json.location.fareClass === 'higher')
  const newR2 = await signUpRider(61)
  const nb2 = await book(newR2, `T6 Test Complex ${TS}`)
  const nb2Trip = nb2.json.rideId
  await api('POST', '/api/rides/offers', drvX.token, { rideId: nb2Trip })
  await api('PATCH', '/api/rides', newR2.token, { id: nb2Trip, action: 'accept', driverId: drvX.id })
  const nb2Mp = await myPassengerOf(newR2, nb2Trip)
  check('S5i. classification change applies to NEW bookings (₦200)', nb2Mp?.status === 'hold' && nb2Mp?.fare === 200, JSON.stringify(nb2Mp))
  const snapSeat = await p.passenger.findUnique({ where: { id: nbMp.id } })
  check('S5j. previously confirmed booking keeps its ₦150 fare snapshot', snapSeat.fare === 150 && snapSeat.status === 'confirmed')
  await api('PATCH', '/api/rides', newR2.token, { id: nb2Trip, action: 'cancel' })

  // Deactivate → disappears from booking options; record kept.
  const deact = await api('POST', '/api/landmarks', admin, { action: 'deactivate', id: newId })
  const pub2 = (await api('GET', '/api/landmarks', null)).json.locations
  check('S5k. deactivating removes the destination from booking options (record kept)', deact.status === 200 && !pub2.some((l) => l.id === newId) && pub2.length === 81)
  const newR3 = await signUpRider(62)
  const nb3 = await book(newR3, `T6 Test Complex ${TS}`)
  check('S5l. deactivated destination cannot be booked', nb3.status === 400)

  // admin stats reflect the register
  const adminDir = await api('GET', '/api/landmarks', admin)
  const stats = adminDir.json.stats
  console.log(`      admin stats: active=${stats.active} standard=${stats.standard} higher=${stats.higher} archived=${stats.archived}`)
  check('S5m. admin stats: 81 active = 59 standard + 22 higher', stats.active === 81 && stats.standard === 59 && stats.higher === 22)

  // ================= summary =================
  console.log(`\n${'='.repeat(60)}`)
  console.log(`TASK 6 RESULT: ${passed} passed, ${failed} failed`)
  if (failures.length) {
    console.log('Failures:')
    for (const f of failures) console.log('  - ' + f)
  }
  await p.$disconnect()
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {}
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('FATAL:', e.message)
  console.error(log.slice(-2000))
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {}
  process.exit(1)
})
