// E2E test for the shared-ride multi-rider fix (scenarios A–F from the spec).
// Runs against a freshly started server on TEST_BASE (default
// http://127.0.0.1:13300) with a scratch database.
//
//   node scripts/test-shared-ride-fix.mjs
import { readFileSync } from 'fs'

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:13300'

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

async function signup(name, opts = {}) {
  const r = await api('POST', '/api/auth/login', null, {
    name,
    pin: '1234',
    mode: 'signup',
    ...(opts.staffId ? { staffId: opts.staffId } : {}),
  })
  if (!r.json?.token) throw new Error(`signup failed for ${name}: ${JSON.stringify(r.json)}`)
  return r.json.token
}

async function state(token) {
  const r = await api('GET', '/api/state', token)
  if (r.status !== 200) throw new Error(`state failed: ${r.status} ${JSON.stringify(r.json)}`)
  return r.json
}

const heartbeat = (token) => api('PATCH', '/api/drivers', token, { heartbeat: true })

// Find my pending passenger row on a ride (from the rider's own state).
async function myPassenger(token, rideId) {
  const s = await state(token)
  const ride = s.rides.find((r) => r.id === rideId)
  return ride?.myPassenger || null
}

// Driver's view of a ride they drive (full passenger list).
async function driverRide(token, rideId) {
  const s = await state(token)
  return s.rides.find((r) => r.id === rideId) || null
}

async function main() {
  console.log(`Testing against ${BASE}`)

  // ---------- setup: admin, drivers, riders ----------
  const admin = await signup('TestAdmin', { staffId: 'RUN/DRIVE/1234' })
  const dx = await signup('DriverX')
  const dy = await signup('DriverY')
  const riders = {}
  for (const n of ['RiderA', 'RiderB', 'RiderC', 'RiderD', 'RiderE', 'RiderF2', 'RiderG', 'RiderH', 'RiderI'])
    riders[n] = await signup(n)

  // Register drivers: X = Car (capacity 6), Y = Keke (capacity 3).
  await api('POST', '/api/drivers', dx, { vehicle: 'Car', plate: 'X-001' })
  await api('POST', '/api/drivers', dy, { vehicle: 'Keke', plate: 'Y-002' })
  // Approve + bring online.
  await api('PATCH', '/api/admin/drivers', admin, { driverId: (await state(dx)).me.id, approved: true })
  await api('PATCH', '/api/admin/drivers', admin, { driverId: (await state(dy)).me.id, approved: true })
  const driverXId = (await state(dx)).me.id
  const driverYId = (await state(dy)).me.id
  await api('PATCH', '/api/drivers', dx, { isOnline: true })
  await api('PATCH', '/api/drivers', dy, { isOnline: true })

  // Landmarks: pick two distinct ones with coordinates.
  const lm = Object.values((await state(riders.RiderA)).landmarks).filter((l) => l.lat && l.lng)
  const FROM = lm[0]
  const TO = lm[1]
  console.log(`Route: ${FROM.name} -> ${TO.name}`)
  const pos = (l) => ({ lat: l.lat, lng: l.lng })
  const rideBody = (rider, extra = {}) => ({
    fromLabel: FROM.name,
    toLabel: TO.name,
    fromPos: pos(FROM),
    toPos: pos(TO),
    riderPos: pos(FROM),
    fare: 500,
    tripType: 'shared',
    ...extra,
  })

  // ---------- Scenario A: Rider A selects Driver X; Rider B still finds X ----------
  console.log('\nScenario A — shared driver visibility')
  let r = await api('POST', '/api/rides', riders.RiderA, rideBody(null, { targetedDriverId: driverXId }))
  check('A.1 rider A request accepted', r.status === 200 && r.json.rideId, JSON.stringify(r.json))
  const rideId = r.json.rideId
  r = await api('PATCH', '/api/rides', dx, { id: rideId, action: 'acceptDirect' })
  check('A.2 driver X accepted', r.status === 200, JSON.stringify(r.json))
  await heartbeat(dx)

  let sB = await state(riders.RiderB)
  const xInList = sB.availableDrivers.find((d) => d.id === driverXId)
  check('A.3 driver X still in rider B search results', !!xInList)
  check(
    'A.4 X listed as shared-open with journey to destination',
    xInList?.avail === 'shared-open' && xInList?.journey?.toLabel === TO.name,
    JSON.stringify(xInList?.journey)
  )
  check(
    'A.5 seatsLeft = 5 (Car capacity 6 minus 1 held)',
    xInList?.journey?.seatsLeft === 5,
    `got ${xInList?.journey?.seatsLeft}`
  )

  // ---------- Scenario B: A and B on the same journey ----------
  console.log('\nScenario B — two riders, one journey')
  r = await api('POST', '/api/rides', riders.RiderB, rideBody(null, { targetedDriverId: driverXId }))
  check('B.1 rider B joined the same journey', r.status === 200 && r.json.joined === true && r.json.rideId === rideId, JSON.stringify(r.json))
  let pB = await myPassenger(riders.RiderB, rideId)
  check('B.2 rider B has a pending seat request', pB?.status === 'pending')
  r = await api('PATCH', '/api/rides', dx, { id: rideId, action: 'acceptPassenger', passengerId: pB.id })
  check('B.3 driver approved B onto the trip', r.status === 200 && r.json.seats === 2, JSON.stringify(r.json))
  pB = await myPassenger(riders.RiderB, rideId)
  check('B.4 B seat reserved (hold)', pB?.status === 'hold')
  const pA = await myPassenger(riders.RiderA, rideId)
  check('B.5 A and B linked to the SAME journey', pA && pB && (await state(riders.RiderA)).rides.some((x) => x.id === rideId && x.passengers.some((q) => q.riderId === pB.riderId)))

  // Duplicate booking guard: B tries to request again.
  r = await api('POST', '/api/rides', riders.RiderB, rideBody(null, { targetedDriverId: driverXId }))
  check('B.6 duplicate booking rejected', r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)

  // ---------- Payments: individual records (§7) ----------
  console.log('\nPayments — individual booking + payment records')
  r = await api('POST', '/api/payments/init', riders.RiderB, { passengerId: pB.id })
  check('P.1 B payment initialised', r.status === 200 && r.json.reference, JSON.stringify(r.json))
  const refB = r.json?.reference
  r = await api('POST', '/api/payments/simulate', riders.RiderB, { reference: refB })
  check('P.2 B payment settled', r.status === 200 && r.json.ok, JSON.stringify(r.json))
  pB = await myPassenger(riders.RiderB, rideId)
  check('P.3 B seat confirmed after payment', pB?.status === 'confirmed')
  r = await api('POST', '/api/payments/init', riders.RiderA, { passengerId: pA.id })
  const refA = r.json?.reference
  await api('POST', '/api/payments/simulate', riders.RiderA, { reference: refA })
  const pA2 = await myPassenger(riders.RiderA, rideId)
  check('P.4 A paid independently (confirmed)', pA2?.status === 'confirmed')
  check('P.5 separate payment references per rider', refA && refB && refA !== refB)
  // A paying again must not double-charge or disturb B.
  r = await api('POST', '/api/payments/init', riders.RiderA, { passengerId: pA.id })
  check('P.6 re-payment of a confirmed seat rejected', r.status === 409, `${r.status}`)

  // ---------- Scenario C: full vehicle disappears from searches ----------
  console.log('\nScenario C — vehicle reaches capacity')
  const fillers = ['RiderC', 'RiderD', 'RiderE', 'RiderF2'] // 4 more seats -> 6/6 (2 confirmed + 4 more)
  const seatIds = {}
  for (const n of fillers) {
    r = await api('POST', '/api/rides', riders[n], rideBody(null, { targetedDriverId: driverXId }))
    if (r.status === 200) {
      const p = await myPassenger(riders[n], rideId)
      seatIds[n] = p?.id
      await api('PATCH', '/api/rides', dx, { id: rideId, action: 'acceptPassenger', passengerId: p.id })
    }
  }
  await heartbeat(dx)
  sB = await state(riders.RiderB)
  const xAfterFill = sB.availableDrivers.find((d) => d.id === driverXId)
  check('C.1 driver X hidden once all 6 seats reserved', !xAfterFill, JSON.stringify(xAfterFill))

  // ---------- Scenario D: cancellation releases the seat ----------
  console.log('\nScenario D — cancellation frees a seat')
  r = await api('PATCH', '/api/rides', riders.RiderF2, { id: rideId, action: 'cancelSeat', passengerId: seatIds.RiderF2 })
  check('D.1 rider cancelled their seat', r.status === 200, JSON.stringify(r.json))
  await heartbeat(dx)
  sB = await state(riders.RiderB)
  const xAfterCancel = sB.availableDrivers.find((d) => d.id === driverXId)
  check('D.2 driver X visible again after cancellation', !!xAfterCancel)
  check('D.3 released seat counted (seatsLeft 1)', xAfterCancel?.journey?.seatsLeft === 1, `got ${xAfterCancel?.journey?.seatsLeft}`)

  // Security: rider B cannot cancel rider C's seat.
  const pC = await myPassenger(riders.RiderC, rideId)
  r = await api('PATCH', '/api/rides', riders.RiderB, { id: rideId, action: 'cancelSeat', passengerId: pC.id })
  check('D.4 cannot cancel another rider\'s seat', r.status === 403, `${r.status}`)

  // ---------- Scenario E: charter reserves the vehicle ----------
  console.log('\nScenario E — charter exclusivity')
  r = await api('POST', '/api/rides', riders.RiderH, {
    fromLabel: FROM.name, toLabel: TO.name, fromPos: pos(FROM), toPos: pos(TO),
    fare: 4000, tripType: 'charter', targetedDriverId: driverYId,
  })
  check('E.1 charter request to driver Y created', r.status === 200 && r.json.rideId)
  const charterRideId = r.json.rideId
  r = await api('PATCH', '/api/rides', dy, { id: charterRideId, action: 'acceptDirect' })
  check('E.2 driver Y accepted the charter', r.status === 200, JSON.stringify(r.json))
  await heartbeat(dy)
  sB = await state(riders.RiderB)
  const yAfterCharter = sB.availableDrivers.find((d) => d.id === driverYId)
  check('E.3 chartered driver Y hidden from shared searches', !yAfterCharter)
  r = await api('POST', '/api/rides', riders.RiderI, rideBody(null, { targetedDriverId: driverYId }))
  check('E.4 shared booking on chartered vehicle rejected', r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)
  // A shared-open driver (X) cannot be chartered mid-trip either.
  r = await api('POST', '/api/rides', riders.RiderH, {
    fromLabel: FROM.name, toLabel: TO.name, fromPos: pos(FROM), toPos: pos(TO),
    fare: 9000, tripType: 'charter', targetedDriverId: driverXId,
  })
  check('E.5 charter on shared-open driver rejected', r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)

  // ---------- Scenario F: race for the final seat ----------
  console.log('\nScenario F — atomic final-seat reservation')
  // X currently has 5 of 6 seats reserved (A, B, C, D, E) — one seat left.
  // Two riders request to join simultaneously; the driver approves both
  // concurrently. Exactly one approval may succeed.
  const racers = ['RiderG', 'RiderI'] // I is free again (its Y request was rejected)
  const racerPassengerIds = []
  for (const n of racers) {
    const rr = await api('POST', '/api/rides', riders[n], rideBody(null, { targetedDriverId: driverXId }))
    check(`F.1 ${n} join request created`, rr.status === 200 && rr.json.joined === true, JSON.stringify(rr.json))
    const p = await myPassenger(riders[n], rideId)
    racerPassengerIds.push({ n, id: p?.id })
  }
  await heartbeat(dx)
  const results = await Promise.all(
    racerPassengerIds.map(({ id }) =>
      api('PATCH', '/api/rides', dx, { id: rideId, action: 'acceptPassenger', passengerId: id })
    )
  )
  const okCount = results.filter((x) => x.status === 200).length
  const rejected = results.filter((x) => x.status === 409)
  check('F.2 exactly ONE of the two approvals succeeded', okCount === 1, JSON.stringify(results.map((x) => x.status)))
  check('F.3 the loser got a clear 409 (trip full)', rejected.length === 1 && /full/i.test(rejected[0].json?.error || ''), JSON.stringify(rejected[0]?.json))
  const drv = await driverRide(dx, rideId)
  const occupied = drv?.passengers.filter((p) => p.status === 'hold' || p.status === 'confirmed').length
  check('F.4 occupied seats never exceed capacity (6)', occupied === 6, `occupied=${occupied}`)

  // ---------- summary ----------
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed) {
    console.log('Failures:')
    failures.forEach((f) => console.log('  - ' + f))
    process.exit(1)
  }
}

main().catch((e) => {
  console.error('test crashed:', e)
  process.exit(1)
})
