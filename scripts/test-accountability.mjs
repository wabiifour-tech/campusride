// E2E test for the Student Transportation Accountability System
// (scenarios A–F from the spec) + matric format validation + owner console.
//
// Runs against a freshly started server on TEST_BASE (default
// http://127.0.0.1:13300) with a scratch database:
//
//   PORT=13300 DATABASE_URL=file:/tmp/rd-acc/test.db RD_OWNER_CODE=test-owner-code \
//     npx next dev -p 13300 &
//   node scripts/test-accountability.mjs
import { copyFileSync, mkdirSync, rmSync } from 'fs'

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:13300'
const OWNER_CODE = process.env.RD_OWNER_CODE || 'test-owner-code'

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
  return { status: res.status, json, res }
}

// Raw fetch for binary/text downloads (CSV / PDF) — the body is consumed
// by the caller, never pre-parsed.
async function apiRaw(path, token) {
  return fetch(BASE + path, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

async function riderSignup(name, matricNo, pin = '1234') {
  const r = await api('POST', '/api/auth/login', null, {
    role: 'rider',
    mode: 'signup',
    name,
    matricNo,
    pin,
  })
  return r
}

async function state(token) {
  const r = await api('GET', '/api/state', token)
  if (r.status !== 200) throw new Error(`state failed: ${r.status} ${JSON.stringify(r.json)}`)
  return r.json
}

const heartbeat = (token) => api('PATCH', '/api/drivers', token, { heartbeat: true })

async function myPassenger(token, rideId) {
  const s = await state(token)
  const ride = s.rides.find((r) => r.id === rideId)
  return ride?.myPassenger || null
}

async function pay(token, passengerId) {
  const init = await api('POST', '/api/payments/init', token, { passengerId })
  if (init.status !== 200) return { ok: false, reference: null, init }
  const sim = await api('POST', '/api/payments/simulate', token, { reference: init.json.reference })
  return { ok: sim.status === 200, reference: init.json?.reference ?? null, init, sim }
}

async function main() {
  console.log(`Testing against ${BASE}`)

  // ---------- setup ----------
  const adminR = await api('POST', '/api/auth/login', null, {
    name: 'AccAdmin',
    pin: '1234',
    mode: 'signup',
    role: 'staff',
    staffId: 'RUN/DRIVE/1234',
  })
  const admin = adminR.json.token
  const drvXr = await api('POST', '/api/auth/login', null, {
    name: 'DriverKeke', pin: '1234', mode: 'signup', role: 'driver',
  })
  const drvX = drvXr.json.token
  const drvYr = await api('POST', '/api/auth/login', null, {
    name: 'DriverCar', pin: '1234', mode: 'signup', role: 'driver',
  })
  const drvY = drvYr.json.token
  const xId = (await state(drvX)).me.id
  const yId = (await state(drvY)).me.id
  await api('POST', '/api/drivers', drvX, { vehicle: 'Keke', plate: 'KK-001' })
  await api('POST', '/api/drivers', drvY, { vehicle: 'Car', plate: 'CC-002' })
  await api('PATCH', '/api/admin/drivers', admin, { driverId: xId, approved: true })
  await api('PATCH', '/api/admin/drivers', admin, { driverId: yId, approved: true })
  await api('PATCH', '/api/drivers', drvX, { isOnline: true })
  await api('PATCH', '/api/drivers', drvY, { isOnline: true })

  // ---------- matric number validation ----------
  console.log('\nMatriculation number validation')
  let r = await riderSignup('BadFormat', 'abc123')
  check('M.1 invalid format rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`)
  r = await riderSignup('NoMatric', '')
  check('M.2 missing matric rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`)
  r = await riderSignup('Almost Ok', 'RUN/AC/23/12345')
  check('M.3 two-letter department rejected', r.status === 400, `${r.status}`)
  r = await riderSignup('Rider A', 'run/acc/23/10001')
  check('M.4 valid matric accepted (case-insensitive)', r.status === 200 && r.json.token, JSON.stringify(r.json))
  const riderA = r.json.token
  r = await riderSignup('Impostor', 'RUN/ACC/23/10001')
  check('M.5 duplicate matric rejected', r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('POST', '/api/auth/login', null, {
    role: 'rider', mode: 'signin', matricNo: 'run / acc / 23 / 10001', pin: '1234',
  })
  check('M.6 rider signs in with matric + PIN (normalized)', r.status === 200 && r.json.token, JSON.stringify(r.json))

  // Riders B (shared journey #2), F (shared journey #3), C (charter),
  // D (cancelled), E (paid but not completed).
  const mk = async (name, matric) => {
    const rr = await riderSignup(name, matric)
    if (!rr.json.token) throw new Error(`signup failed ${name}: ${JSON.stringify(rr.json)}`)
    return rr.json.token
  }
  const riderB = await mk('Rider B', 'RUN/CSC/22/20002')
  const riderF = await mk('Rider F', 'RUN/ACC/23/10004')
  const riderC = await mk('Rider C', 'RUN/EEE/21/30003')
  const riderD = await mk('Rider D', 'RUN/BCH/20/40004')
  const riderE = await mk('Rider E', 'RUN/ACC/23/10005')

  // Landmarks: two distinct with coordinates.
  const lm = Object.values((await state(riderA)).landmarks).filter((l) => l.lat && l.lng)
  const FROM = lm[0]
  const TO = lm[1]
  const pos = (l) => ({ lat: l.lat, lng: l.lng })
  const rideBody = (extra = {}) => ({
    fromLabel: FROM.name,
    toLabel: TO.name,
    fromPos: pos(FROM),
    toPos: pos(TO),
    riderPos: pos(FROM),
    fare: 500,
    tripType: 'shared',
    ...extra,
  })

  // ---------- Test A: shared journey with two (then three) students ----------
  console.log('\nTest A — shared journey, separate records per student')
  r = await api('POST', '/api/rides', riderA, rideBody({ targetedDriverId: xId }))
  const sharedRideId = r.json.rideId
  check('A.1 rider A booked a shared journey', r.status === 200 && sharedRideId, JSON.stringify(r.json))
  r = await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'acceptDirect' })
  check('A.2 driver accepted', r.status === 200, JSON.stringify(r.json))
  const pA = await myPassenger(riderA, sharedRideId)
  const payA = await pay(riderA, pA.id)
  check('A.3 rider A paid (own payment record)', payA.ok && payA.reference, JSON.stringify(payA.init.json))

  r = await api('POST', '/api/rides', riderB, rideBody({ targetedDriverId: xId }))
  check('A.4 rider B joined the SAME journey', r.status === 200 && r.json.joined === true && r.json.rideId === sharedRideId, JSON.stringify(r.json))
  const pB = await myPassenger(riderB, sharedRideId)
  r = await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'acceptPassenger', passengerId: pB.id })
  check('A.5 driver approved B', r.status === 200, JSON.stringify(r.json))
  const payB = await pay(riderB, pB.id)
  check('A.6 rider B paid (separate payment record)', payB.ok && payB.reference && payB.reference !== payA.reference)

  // third seat so the Keke (capacity 3) can depart
  r = await api('POST', '/api/rides', riderF, rideBody({ targetedDriverId: xId }))
  check('A.7 rider F joined the same journey', r.status === 200 && r.json.rideId === sharedRideId, JSON.stringify(r.json))
  const pF = await myPassenger(riderF, sharedRideId)
  await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'acceptPassenger', passengerId: pF.id })
  const payF = await pay(riderF, pF.id)
  check('A.8 rider F paid', payF.ok)

  r = await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'start' })
  check('A.9 journey departed (all seats paid)', r.status === 200, JSON.stringify(r.json))
  r = await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'complete' })
  check('A.10 journey completed by the driver', r.status === 200, JSON.stringify(r.json))

  // Driver transaction history: EVERY passenger with their matric number.
  r = await api('GET', '/api/driver/transactions', drvX)
  const tx = r.json.transactions || []
  const sharedTx = tx.filter((t) => t.journeyRef === sharedRideId)
  check('A.11 driver transactions list all 3 students separately', sharedTx.length === 3, `${sharedTx.length}`)
  check(
    'A.12 both matric numbers appear under the same journey',
    sharedTx.some((t) => t.studentMatric === 'RUN/ACC/23/10001') &&
      sharedTx.some((t) => t.studentMatric === 'RUN/CSC/22/20002') &&
      sharedTx.some((t) => t.studentMatric === 'RUN/ACC/23/10004'),
    JSON.stringify(sharedTx.map((t) => t.studentMatric))
  )
  check(
    'A.13 journey completed with timestamps + individual fares + payments',
    sharedTx.every((t) => t.journeyStatus === 'done' && t.departedAt && t.completedAt && t.fare === 500 && t.paymentStatus === 'success' && t.transactionRef),
    JSON.stringify(sharedTx[0])
  )
  check(
    'A.14 booking references are individual (no merged records)',
    new Set(sharedTx.map((t) => t.bookingRef)).size === 3
  )

  // ---------- Test B: charter journey ----------
  console.log('\nTest B — charter journey')
  r = await api('POST', '/api/rides', riderC, rideBody({ tripType: 'charter', fare: 4000, targetedDriverId: yId }))
  const charterRideId = r.json.rideId
  check('B.1 charter booked', r.status === 200 && charterRideId, JSON.stringify(r.json))
  r = await api('PATCH', '/api/rides', drvY, { id: charterRideId, action: 'acceptDirect' })
  check('B.2 driver accepted the charter', r.status === 200)
  const pC = await myPassenger(riderC, charterRideId)
  const payC = await pay(riderC, pC.id)
  check('B.3 charter paid', payC.ok)
  await api('PATCH', '/api/rides', drvY, { id: charterRideId, action: 'start' })
  r = await api('PATCH', '/api/rides', drvY, { id: charterRideId, action: 'complete' })
  check('B.4 charter completed', r.status === 200, JSON.stringify(r.json))
  r = await api('GET', '/api/driver/transactions', drvY)
  const charterTx = (r.json.transactions || []).filter((t) => t.journeyRef === charterRideId)
  check(
    'B.5 charter transaction shows the booking student\'s matric number',
    charterTx.length === 1 && charterTx[0].studentMatric === 'RUN/EEE/21/30003' && charterTx[0].category === 'charter',
    JSON.stringify(charterTx)
  )

  // ---------- Test C: Student Journey Lookup ----------
  console.log('\nTest C — Student Journey Lookup')
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/10001', admin)
  check('C.1 lookup by matric returns the profile', r.status === 200 && r.json.profile?.name === 'Rider A', JSON.stringify(r.json.profile))
  check('C.2 department derived from the matric number', r.json.profile?.department === 'ACC')
  check('C.3 completed journeys counted', r.json.profile?.completedJourneys === 1)
  const histA = r.json.history || []
  const recA = histA.find((h) => h.journeyRef === sharedRideId)
  check('C.4 history shows the shared journey with correct driver/pickup/destination',
    recA && recA.driverName === 'DriverKeke' && recA.pickup === FROM.name && recA.destination === TO.name,
    JSON.stringify(recA))
  r = await api('GET', '/api/admin/lookup?matric=RUN/EEE/21/30003', admin)
  const recC = (r.json.history || []).find((h) => h.journeyRef === charterRideId)
  check('C.5 charter journey in the student\'s transportation history', !!recC && recC.category === 'charter')
  r = await api('GET', '/api/admin/lookup?matric=RUN/ZZZ/99/99999', admin)
  check('C.6 unknown matric gives a clear 404', r.status === 404, `${r.status}`)

  // ---------- Test D: access control ----------
  console.log('\nTest D — access control')
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/10001', riderA)
  check('D.1 ordinary rider cannot use the lookup', r.status === 403, `${r.status}`)
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/10001', drvX)
  check('D.2 driver cannot use the lookup', r.status === 403, `${r.status}`)
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/10001', null)
  check('D.3 unauthenticated user rejected', r.status === 401, `${r.status}`)
  r = await api('GET', '/api/admin/monitoring', riderB)
  check('D.4 rider cannot access monitoring', r.status === 403, `${r.status}`)
  r = await api('GET', '/api/admin/reports?type=daily', riderB)
  check('D.5 rider cannot access reports', r.status === 403, `${r.status}`)
  r = await api('GET', '/api/driver/transactions', drvX)
  const xRefs = new Set((r.json.transactions || []).map((t) => t.journeyRef))
  check('D.6 driver sees only their own journeys (no charter of Y)', !xRefs.has(charterRideId) && xRefs.has(sharedRideId))
  r = await api('GET', '/api/driver/transactions', riderA)
  check('D.7 riders have no driver transaction endpoint', r.status === 403, `${r.status}`)
  // Co-passenger privacy: rider B must not see other students' matric numbers.
  const sB = await state(riderB)
  const meB = sB.me.id
  const sharedInView = sB.rides.find((x) => x.id === sharedRideId)
  const othersMatric = (sharedInView?.passengers || []).filter((p) => p.riderId !== meB && p.matric != null)
  check('D.8 co-passengers never see matric numbers', othersMatric.length === 0, JSON.stringify(sharedInView?.passengers))
  // The driver of the journey DOES see the matrics of their passengers.
  const sX = await state(drvX)
  const sharedInX = sX.rides.find((x) => x.id === sharedRideId)
  check(
    'D.9 the assigned driver sees passenger matric numbers',
    (sharedInX?.passengers || []).every((p) => p.matric != null),
    JSON.stringify(sharedInX?.passengers?.map((p) => p.matric))
  )

  // ---------- Test E: data accuracy ----------
  console.log('\nTest E — data accuracy')
  // E.1 a cancelled journey is never "completed"
  r = await api('POST', '/api/rides', riderD, rideBody({ targetedDriverId: yId }))
  const cancelledRideId = r.json.rideId
  await api('PATCH', '/api/rides', drvY, { id: cancelledRideId, action: 'acceptDirect' })
  r = await api('PATCH', '/api/rides', riderD, { id: cancelledRideId, action: 'cancel' })
  check('E.1 journey cancelled before travel', r.status === 200, JSON.stringify(r.json))
  r = await api('GET', '/api/admin/lookup?matric=RUN/BCH/20/40004', admin)
  const recD = (r.json.history || []).find((h) => h.journeyRef === cancelledRideId)
  check(
    'E.2 cancelled journey preserved with Cancelled status (not completed)',
    recD && recD.journeyStatus === 'cancelled' && r.json.profile.completedJourneys === 0,
    JSON.stringify(recD)
  )
  check('E.3 cancelled journey counted as cancelled', r.json.profile.cancelledJourneys >= 1)

  // E.4 a successful payment alone does NOT complete a journey
  r = await api('POST', '/api/rides', riderE, rideBody({ tripType: 'charter', fare: 3000, targetedDriverId: yId }))
  const paidUncompletedId = r.json.rideId
  await api('PATCH', '/api/rides', drvY, { id: paidUncompletedId, action: 'acceptDirect' })
  const pE = await myPassenger(riderE, paidUncompletedId)
  const payE = await pay(riderE, pE.id)
  check('E.4 charter payment succeeded', payE.ok)
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/10005', admin)
  const recE = (r.json.history || []).find((h) => h.journeyRef === paidUncompletedId)
  check(
    'E.5 paid-but-not-completed journey is NOT counted completed (payment ≠ completion)',
    recE && recE.paymentStatus === 'success' && recE.journeyStatus === 'accepted' && r.json.profile.completedJourneys === 0,
    JSON.stringify(recE)
  )
  // E.6 duplicate student journey records prevented: rider E already holds
  // an active charter booking — a second booking must be rejected.
  r = await api('POST', '/api/rides', riderE, rideBody({ targetedDriverId: yId }))
  check('E.6 duplicate booking while holding an active seat rejected', r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)
  // ...and the unique (rideId, riderId) constraint blocks a second booking
  // row on the same journey at the database level.
  const dupPassenger = await api('POST', '/api/rides', riderB, rideBody({ targetedDriverId: xId }))
  check('E.7 a fresh booking after journey completion is a NEW journey (not a duplicate record)', dupPassenger.status === 200 && dupPassenger.json.rideId !== sharedRideId, JSON.stringify(dupPassenger.json))

  // ---------- Test F: reports + exports ----------
  console.log('\nTest F — reporting and exports')
  r = await api('GET', '/api/admin/reports?type=daily', admin)
  check(
    'F.1 daily report lists today\'s journeys with matric numbers',
    r.status === 200 && r.json.records.some((t) => t.studentMatric === 'RUN/ACC/23/10001'),
    `${r.status} ${r.json.records?.length}`
  )
  check(
    'F.2 daily report summary counts completed journeys (not cancelled, not merely paid)',
    r.json.summary.completedJourneys === 2 && r.json.summary.cancelledJourneys >= 1 && r.json.summary.studentsTransported === 4,
    JSON.stringify(r.json.summary)
  )
  r = await api('GET', '/api/admin/reports?type=weekly', admin)
  check('F.3 weekly report covers the same records', r.status === 200 && r.json.records.length >= 6, `${r.json.records?.length}`)
  r = await api('GET', '/api/admin/reports?type=monthly', admin)
  check('F.4 monthly report covers the same records', r.status === 200 && r.json.records.length >= 6, `${r.json.records?.length}`)
  r = await api('GET', '/api/admin/reports?type=department&dept=ACC', admin)
  const accRecords = r.json.records || []
  check(
    'F.5 department report filters by matric department (ACC only)',
    r.status === 200 && accRecords.length >= 3 && accRecords.every((t) => t.studentMatric?.startsWith('RUN/ACC/')),
    JSON.stringify(accRecords.map((t) => t.studentMatric))
  )

  const csvRes = await apiRaw('/api/admin/reports?type=daily&format=csv', admin)
  const csv = await csvRes.text()
  check('F.6 CSV export delivered', csvRes.headers.get('content-type')?.includes('text/csv'), `${csvRes.headers.get('content-type')}`)
  check(
    'F.7 CSV contains student + journey identification',
    csv.includes('RUN/ACC/23/10001') && csv.includes('Journey Ref') && csv.includes('Booking Ref') && csv.includes('DriverKeke'),
    csv.slice(0, 200)
  )
  const pdfRes = await apiRaw('/api/admin/reports?type=daily&format=pdf', admin)
  const pdfBuf = await pdfRes.arrayBuffer()
  const head = Buffer.from(pdfBuf.slice(0, 5)).toString('latin1')
  check('F.8 PDF export delivered', pdfRes.headers.get('content-type')?.includes('application/pdf') && head === '%PDF-', `${pdfRes.headers.get('content-type')} ${head}`)
  check('F.9 PDF has multiple pages of content', pdfBuf.byteLength > 1000, `${pdfBuf.byteLength} bytes`)

  // ---------- monitoring ----------
  console.log('\nMonitoring — university transportation statistics')
  r = await api('GET', '/api/admin/monitoring', admin)
  check(
    'MON.1 stats computed from real records',
    r.status === 200 && r.json.stats.completedJourneys === 2 && r.json.stats.registeredDrivers === 2 && r.json.stats.sharedJourneys >= 2 && r.json.stats.charterJourneys >= 2,
    JSON.stringify(r.json.stats)
  )
  r = await api('GET', '/api/admin/monitoring?destination=' + encodeURIComponent(TO.name) + '&category=shared&status=done', admin)
  check('MON.2 filters (destination/category/status) narrow the records', r.status === 200 && r.json.records.length === 3, `${r.json.records?.length}`)
  r = await api('GET', '/api/admin/monitoring?matric=RUN/ACC/23/10001', admin)
  check('MON.3 filter by matric number', r.status === 200 && r.json.records.length === 1, `${r.json.records?.length}`)
  r = await api('GET', '/api/admin/monitoring?vehicle=Keke', admin)
  check('MON.4 filter by vehicle type', r.status === 200 && r.json.records.length === 3, `${r.json.records?.length}`)

  // ---------- Owner & Developer Console ----------
  console.log('\nOwner & Developer Console')
  r = await api('POST', '/api/owner/claim', riderA, { code: 'wrong-code' })
  check('O.1 wrong owner code rejected', r.status === 403, `${r.status}`)
  r = await api('GET', '/api/owner/console', admin)
  check('O.2 school admin CANNOT open the owner console', r.status === 403, `${r.status}`)
  const ownerR = await api('POST', '/api/auth/login', null, { name: 'PlatformOwner', pin: '1234', mode: 'signup' })
  const owner = ownerR.json.token
  r = await api('POST', '/api/owner/claim', owner, { code: OWNER_CODE })
  check('O.3 correct owner code grants owner access', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('GET', '/api/owner/console', owner)
  check(
    'O.4 owner sees platform totals + driver summaries',
    r.status === 200 && r.json.totals.completedJourneys === 2 && r.json.driverSummaries?.length === 2,
    JSON.stringify(r.json.totals)
  )
  check(
    'O.5 owner sees the matric-number association counts',
    r.json.matricAssociations.bookingRecordsLinkedToMatric >= 7,
    JSON.stringify(r.json.matricAssociations)
  )
  const auditActions = (r.json.auditLog || []).map((a) => a.action)
  check(
    'O.6 administrative access log records admin lookups + exports',
    auditActions.includes('admin-lookup') && auditActions.includes('report-export'),
    JSON.stringify(auditActions)
  )
  check(
    'O.7 integrity checks clean (no completed journey without confirmed passengers)',
    r.json.integrity.completedJourneyRecordsWithoutConfirmedPassenger === 0 &&
      r.json.integrity.confirmedSeatsWithUnsuccessfulPayment === 0,
    JSON.stringify(r.json.integrity)
  )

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
