// E2E test for the Campus Location Directory replacement (task §1–§10).
//
// Boots a scratch server on port 13300 with a scratch database seeded in the
// LEGACY state (33 landmark rows, one historical ride + payment under legacy
// location names), then verifies:
//
//   A. migration: legacy rows archived (never deleted), new verified
//      directory active, unverified locations withheld from booking options
//   B. no duplicates / aliases instead of duplicate entries
//   C. historical rides, passengers and payments fully preserved
//   D. booking validation: destination/pickup must come from the active
//      verified directory (server-enforced)
//   E. alias booking: a legacy name resolves to the official entry
//   F. admin management API: RBAC, add, edit, aliases, verify, merge,
//      archive/activate, pickup/drop-off permissions
//   G. shared-ride matching + payment still work end-to-end on the new
//      directory coordinates
//
// Usage:
//   node scripts/test-directory.mjs          # after the setup below
// Setup (handled automatically): scratch DB at /tmp/rd-dir/test.db,
// server on http://127.0.0.1:13300.
import { execSync, spawn } from 'child_process'
import { mkdirSync, rmSync } from 'fs'

const BASE = 'http://127.0.0.1:13300'
const DB = '/tmp/rd-dir/test.db'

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
// 1. Build the scratch database in the LEGACY state.
// ---------------------------------------------------------------------------
rmSync('/tmp/rd-dir', { recursive: true, force: true })
mkdirSync('/tmp/rd-dir', { recursive: true })
execSync(`DATABASE_URL=file:${DB} npx prisma db push --skip-generate`, { stdio: 'pipe' })

const legacySeed = `
const { PrismaClient } = require('@prisma/client')
const db = new PrismaClient()
const legacy = ${JSON.stringify([
  ['Main Gate', 7.7525, 4.4355],
  ['Admin Block (Bursary, Registrar, DSSS, Academic Affairs, Cash Accounts)', 7.7532, 4.434],
  ['School Area', 7.7528, 4.437],
  ['Chapel', 7.7569, 4.4378],
  ['Library', 7.7575, 4.44],
  ['Medical Centre', 7.7535, 4.4365],
  ['3in1 Lecture Theatre', 7.7587, 4.4345],
  ['Engineering Faculty', 7.7584, 4.432],
  ['Faculty of Law', 7.7597, 4.4395],
  ['Faculty of Natural Science', 7.7581, 4.437],
  ['BMS', 7.7576, 4.4325],
  ['CRM', 7.7573, 4.4375],
  ['ICT Lab (Zenith)', 7.7579, 4.435],
  ['Tourism', 7.757, 4.4408],
  ['Male Hostel (Prophet Moses)', 7.7607, 4.4315],
  ['Male Hostel (Extension)', 7.7602, 4.4365],
  ['Engineering Hostel (Male)', 7.7602, 4.4334],
  ['Female Hostel (Queen Esther)', 7.7568, 4.4316],
  ['Female Hostel (Numbers)', 7.7571, 4.4343],
  ['Female Hostel (Engineering)', 7.7563, 4.4368],
  ['Guesthouse', 7.76, 4.441],
  ['Staff Quarters', 7.7606, 4.439],
  ['Sapetro', 7.7544, 4.438],
  ['2FK Cafeteria', 7.7548, 4.4355],
  ['FoodMart', 7.755, 4.4398],
  ['National Kitchen (NK)', 7.7554, 4.4372],
  ['Manna Palace', 7.7552, 4.4342],
  ['Double Portion (DP)', 7.7557, 4.4322],
  ['Container', 7.7551, 4.4325],
  ['Field (Main field)', 7.7593, 4.4325],
  ['Field (Unity field)', 7.7596, 4.4355],
  ['Event Centre', 7.759, 4.4385],
  ['Family Forum', 7.7538, 4.4405],
])}
const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-')
;(async () => {
  for (const [name, lat, lng] of legacy) {
    await db.landmark.create({ data: { id: slug(name), name, lat, lng } })
  }
  const u = await db.user.create({ data: { id: 'hist-rider', name: 'Hist Rider', pinHash: 'x:y' } })
  await db.user.create({ data: { id: 'hist-driver', name: 'Hist Driver', pinHash: 'x:y' } })
  await db.driver.create({ data: { id: 'hist-driver', vehicle: 'Keke', plate: 'OLD-001', approved: true } })
  const r = await db.ride.create({ data: { riderId: u.id, driverId: 'hist-driver', tripType: 'shared', capacity: 3, fromLabel: 'Library', toLabel: 'Male Hostel (Prophet Moses)', fromLat: 7.7575, fromLng: 4.44, toLat: 7.7607, toLng: 4.4315, fare: 400, price: 400, status: 'done', completedAt: new Date() } })
  const p = await db.passenger.create({ data: { rideId: r.id, riderId: u.id, fromLabel: 'Library', fromLat: 7.7575, fromLng: 4.44, toLabel: 'Male Hostel (Prophet Moses)', toLat: 7.7607, toLng: 4.4315, fare: 400, status: 'confirmed' } })
  await db.payment.create({ data: { reference: 'HIST-DIR-001', rideId: r.id, passengerId: p.id, userId: u.id, amount: 400, status: 'success', platformFee: 80, driverPayout: 320 } })
  console.log('legacy seed done:', legacy.length, 'landmarks + 1 historical ride/payment')
  await db.$disconnect()
})()
`
// The server process runs with its own CWD; seed via a temp script file.
import { writeFileSync } from 'fs'
writeFileSync('/tmp/rd-dir/seed.cjs', legacySeed)
execSync(`node /tmp/rd-dir/seed.cjs`, {
  stdio: 'pipe',
  env: { ...process.env, DATABASE_URL: `file:${DB}`, NODE_PATH: '/home/z/my-project/node_modules' },
})

// ---------------------------------------------------------------------------
// 2. Boot the scratch server.
// ---------------------------------------------------------------------------
const server = spawn('npx', ['next', 'dev', '-p', '13300'], {
  env: { ...process.env, DATABASE_URL: `file:${DB}`, RD_OWNER_CODE: 'test-owner-code' },
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
})
let log = ''
server.stdout.on('data', (d) => (log += d))
server.stderr.on('data', (d) => (log += d))

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + '/api/landmarks')
      if (r.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error('server did not start:\n' + log.slice(-3000))
}

async function main() {
  await waitReady()
  console.log('Server ready. Testing campus location directory…\n')

  // ---------- A. public directory + migration ----------
  console.log('A. Migration & public directory')
  let r = await api('GET', '/api/landmarks', null)
  check('A.1 public GET ok', r.status === 200)
  const pub = r.json.locations
  check('A.2 active locations returned', Array.isArray(pub) && pub.length > 40, `${pub.length}`)
  check('A.3 no archived entries public', pub.every((l) => !l.archived))
  check('A.4 no unverified entries public', pub.every((l) => l.verified))
  const legacyNames = ['Library', 'Main Library', 'Admin Block (Bursary, Registrar, DSSS, Academic Affairs, Cash Accounts)', 'School Area', 'Male Hostel (Prophet Moses)', 'BMS', 'CRM', 'Tourism', 'FoodMart', 'Container', 'Sapetro', 'Event Centre', 'Field (Main field)', 'Chapel', 'Medical Centre', 'Double Portion (DP)', 'National Kitchen (NK)', 'Manna Palace', 'Guesthouse', 'Engineering Faculty', 'ICT Lab (Zenith)', '2FK Cafeteria', 'Family Forum', 'Main Gate', '3in1 Lecture Theatre', 'Faculty of Humanities']
  const stillThere = pub.filter((l) => legacyNames.includes(l.name))
  check('A.5 legacy selectable names gone from active list', stillThere.length === 0, stillThere.map((l) => l.name).join(','))
  const lib = pub.find((l) => l.name === 'University Library')
  check('A.6 Library lives on as ONE official entry', !!lib)
  check('A.7 library carries aliases (Library, Main Library, Tekena Tamuno)', lib && ['Library', 'Main Library', 'Tekena Tamuno Library'].every((a) => lib.aliases.includes(a)), JSON.stringify(lib?.aliases))
  check('A.8 verified coordinates on campus (7.68, 4.457 area)', lib && Math.abs(lib.lat - 7.6814) < 0.002 && Math.abs(lib.lng - 4.458) < 0.002, `${lib?.lat},${lib?.lng}`)
  const byName = new Map()
  let dupNames = []
  for (const l of pub) {
    if (byName.has(l.name)) dupNames.push(l.name)
    byName.set(l.name, l.id)
  }
  check('A.9 no duplicate selectable names', dupNames.length === 0, dupNames.join(','))
  // same physical building must not appear as two entries: check that no
  // active entry's official name is another entry's alias
  const aliasClash = pub.filter((l) => pub.some((o) => o.id !== l.id && o.aliases.includes(l.name)))
  check('A.10 no active name appears as another entry\'s alias', aliasClash.length === 0, aliasClash.map((l) => l.name).join(','))
  check('A.11 categories present', new Set(pub.map((l) => l.category)).size >= 12)
  check('A.12 pickup & drop-off flags exposed', pub.every((l) => typeof l.pickupEligible === 'boolean' && typeof l.dropoffEligible === 'boolean'))

  // ---------- accounts ----------
  const adminR = await api('POST', '/api/auth/login', null, { name: 'DirAdmin', pin: '1234', mode: 'signup', role: 'staff', staffId: 'RUN/DRIVE/1234' })
  const admin = adminR.json.token
  const riderR = await api('POST', '/api/auth/login', null, { role: 'rider', mode: 'signup', name: 'Dir Rider', matricNo: 'RUN/DIR/23/30001', pin: '1234' })
  const rider = riderR.json.token
  const riderId = (await api('GET', '/api/state', rider)).json.me.id
  const drvR = await api('POST', '/api/auth/login', null, { name: 'Dir Driver', pin: '1234', mode: 'signup', role: 'driver' })
  const drv = drvR.json.token
  const drvId = (await api('GET', '/api/state', drv)).json.me.id
  await api('POST', '/api/drivers', drv, { vehicle: 'Bike', plate: 'DIR-001' })
  await api('PATCH', '/api/admin/drivers', admin, { driverId: drvId, approved: true })
  await api('PATCH', '/api/drivers', drv, { isOnline: true })

  // ---------- B. admin full view ----------
  console.log('\nB. Admin directory view & stats')
  r = await api('GET', '/api/landmarks', admin)
  check('B.1 admin GET includes stats', r.status === 200 && r.json.stats)
  const stats = r.json.stats
  const allLocs = r.json.locations
  console.log(`      stats: total=${stats.total} active=${stats.active} verified=${stats.verified} awaiting=${stats.awaitingVerification} archived=${stats.archived}`)
  check('B.2 archived legacy rows preserved (26 = 33 legacy − 7 id collisions)', stats.archived === 26, `${stats.archived}`)
  check('B.3 awaiting-verification locations listed', stats.awaitingVerification === 9, `${stats.awaitingVerification}`)
  check('B.4 verified count', stats.verified === 56, `${stats.verified}`)
  const archivedLib = allLocs.find((l) => l.name === 'Library' && l.archived)
  check('B.5 legacy Library row archived with superseded note', !!archivedLib && /University Library/.test(archivedLib.description))
  const schoolArea = allLocs.find((l) => l.name === 'School Area')
  check('B.6 ambiguous "School Area" archived as obsolete', !!schoolArea && schoolArea.archived)
  const law = allLocs.find((l) => l.id === 'faculty-of-law')
  check('B.7 legacy/directory id collision refreshed to verified OSM data', law && law.verified && Math.abs(law.lat - 7.68349) < 1e-6)

  // ---------- C. historical records preserved ----------
  console.log('\nC. Historical records')
  r = await api('GET', '/api/state', admin)
  const histRide = (r.json.transactions ?? []).find((x) => x.fromLabel === 'Library' && x.toLabel === 'Male Hostel (Prophet Moses)')
  check('C.1 historical ride with legacy labels still in admin transactions', !!histRide)
  check('C.2 historical passenger + fare visible', histRide && histRide.passengers.some((p) => p.paid && p.fare === 400))
  check('C.3 historical payment recorded', r.json.payments && r.json.payments.some((p) => p.reference === 'HIST-DIR-001'))

  // ---------- D. booking validation ----------
  console.log('\nD. Booking validation (server-enforced)')
  r = await api('POST', '/api/rides', rider, {
    fromLabel: 'Senate Building', toLabel: 'University Library',
    fromPos: { lat: 0, lng: 0 }, toPos: { lat: 0, lng: 0 }, fare: 400, tripType: 'shared',
  })
  check('D.1 valid directory booking accepted', r.status === 200 || r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)
  if (r.status === 200) {
    // ride stored with DIRECTORY coordinates, not the client's (0,0)
    const s = await api('GET', '/api/state', rider)
    const ride = s.json.rides.find((x) => x.status === 'open' || x.status === 'pending')
    check('D.2 directory coordinates used (client 0,0 ignored)', ride && Math.abs(ride.fromPos.lat - 7.680579) < 1e-4, JSON.stringify(ride?.fromPos))
    const c = await api('PATCH', '/api/rides', rider, { id: ride.id, action: 'cancel' })
    check('D.2b booking cancelled for next test', c.status === 200, `${c.status} ${JSON.stringify(c.json)}`)
  }
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Senate Building', toLabel: 'School Area', fromPos: null, toPos: null, fare: 400, tripType: 'shared' })
  check('D.3 archived/obsolete destination rejected', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Library', toLabel: 'Senate Building', fromPos: null, toPos: null, fare: 400, tripType: 'shared' })
  check('D.4 alias pickup "Library" resolves to University Library', r.status === 200 || r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)
  if (r.status === 200) {
    const s = await api('GET', '/api/state', rider)
    const ride = s.json.rides.find((x) => x.status === 'open' || x.status === 'pending')
    check('D.5 alias booking uses official directory coords', ride && Math.abs(ride.fromPos.lat - 7.681445) < 1e-3, JSON.stringify(ride?.fromPos))
    await api('PATCH', '/api/rides', rider, { id: ride.id, action: 'cancel' })
  }
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: 'Senate Building', fromPos: null, toPos: null, fare: 400, tripType: 'shared' })
  check('D.6 unverified location (Main Gate) rejected from booking', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Senate Building', toLabel: 'Random Place 123', fromPos: null, toPos: null, fare: 400, tripType: 'shared' })
  check('D.7 unknown destination rejected', r.status === 400, `${r.status}`)

  // ---------- E. admin management API ----------
  console.log('\nE. Admin management API')
  r = await api('POST', '/api/landmarks', rider, { action: 'archive', id: 'library' })
  check('E.1 rider cannot manage directory (403)', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/landmarks', null, { action: 'archive', id: 'library' })
  check('E.2 anonymous cannot manage directory (401)', r.status === 401, `${r.status}`)

  // E.3 add a new location without coordinates → awaiting verification
  r = await api('POST', '/api/landmarks', admin, { action: 'create', name: 'New Amphitheatre', category: 'lecture', description: 'Test addition' })
  check('E.3 add location without coords → unverified', r.status === 200 && r.json.location.verified === false, JSON.stringify(r.json))
  const ampId = r.json?.location?.id
  // it must NOT appear in the public booking list
  r = await api('GET', '/api/landmarks', null)
  check('E.4 new unverified location withheld from booking options', !r.json.locations.some((l) => l.id === ampId))

  // E.5 verify it with coordinates → becomes bookable
  r = await api('POST', '/api/landmarks', admin, { action: 'verify', id: ampId, lat: 7.6825, lng: 4.4578 })
  check('E.5 verify with coordinates succeeds', r.status === 200 && r.json.location.verified === true, JSON.stringify(r.json))
  r = await api('GET', '/api/landmarks', null)
  const amp = r.json.locations.find((l) => l.id === ampId)
  check('E.6 verified location now public/bookable', !!amp && amp.verified)

  // E.7 edit: rename + aliases
  r = await api('POST', '/api/landmarks', admin, { action: 'update', id: ampId, name: 'Amphitheatre (New)', aliases: ['Amphi', 'New Amphitheatre'], vehicleAccessible: true })
  check('E.7 rename + alias edit keeps id stable', r.status === 200 && r.json.location.name === 'Amphitheatre (New)' && r.json.location.id === ampId)
  check('E.8 legacy name preserved as searchable alias', r.json.location.aliases.includes('New Amphitheatre'))

  // E.9 pickup/drop-off permissions
  r = await api('POST', '/api/landmarks', admin, { action: 'update', id: ampId, dropoffEligible: false })
  check('E.9 drop-off permission can be disabled', r.status === 200 && r.json.location.dropoffEligible === false)
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Senate Building', toLabel: 'Amphitheatre (New)', fromPos: null, toPos: null, fare: 400, tripType: 'shared' })
  check('E.10 drop-off-disabled location rejected as destination', r.status === 400, `${r.status}`)
  await api('POST', '/api/landmarks', admin, { action: 'update', id: ampId, dropoffEligible: true })

  // E.11 merge duplicates
  r = await api('POST', '/api/landmarks', admin, { action: 'create', name: 'Uni Library', category: 'library', lat: 7.6815, lng: 4.458, verified: true })
  const dupId = r.json?.location?.id
  r = await api('GET', '/api/landmarks', null)
  check('E.11 duplicate entry initially selectable', r.json.locations.some((l) => l.id === dupId))
  r = await api('POST', '/api/landmarks', admin, { action: 'merge', sourceId: dupId, targetId: 'university-library' })
  check('E.12 merge succeeds', r.status === 200, JSON.stringify(r.json))
  r = await api('GET', '/api/landmarks', admin)
  const merged = r.json.locations.find((l) => l.id === 'university-library')
  check('E.13 merged name became alias of target', merged.aliases.includes('Uni Library'))
  check('E.14 source archived, not deleted', r.json.locations.some((l) => l.id === dupId && l.archived))
  r = await api('GET', '/api/landmarks', null)
  check('E.15 duplicate gone from booking options', !r.json.locations.some((l) => l.id === dupId))
  r = await api('POST', '/api/landmarks', admin, { action: 'merge', sourceId: 'university-library', targetId: 'university-library' })
  check('E.16 self-merge rejected', r.status === 400)

  // E.17 archive & reactivate
  r = await api('POST', '/api/landmarks', admin, { action: 'archive', id: ampId })
  check('E.17 archive succeeds', r.status === 200 && r.json.location.archived)
  r = await api('GET', '/api/landmarks', null)
  check('E.18 archived location out of booking options', !r.json.locations.some((l) => l.id === ampId))
  r = await api('POST', '/api/landmarks', admin, { action: 'activate', id: ampId })
  check('E.19 re-activate succeeds', r.status === 200 && !r.json.location.archived)

  // audit trail
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasources: { db: { url: `file:${DB}` } } })
  const audits = await db.auditLog.findMany({ where: { action: 'location-manage' } })
  check('E.20 every management action audit-logged', audits.length >= 9, `${audits.length}`)
  await db.$disconnect()

  // ---------- F. end-to-end ride on the new directory ----------
  console.log('\nF. End-to-end booking on the new directory')
  // Direct request to the chosen driver (bike: 1 shared seat → departs once
  // paid), between two centralised-directory locations.
  r = await api('POST', '/api/rides', rider, {
    fromLabel: 'Prophet Moses Hall', toLabel: 'University Library',
    fromPos: null, toPos: null, fare: 400, tripType: 'shared', targetedDriverId: drvId,
  })
  check('F.1 shared ride booked between two directory locations', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  let s = await api('GET', '/api/state', rider)
  let ride = s.json.rides.find((x) => ['open', 'pending'].includes(x.status))
  check('F.2 ride uses verified directory coordinates', ride && Math.abs(ride.fromPos.lat - 7.678632) < 1e-4 && Math.abs(ride.toPos.lat - 7.681445) < 1e-4, `${ride?.fromPos?.lat},${ride?.toPos?.lat}`)
  // driver accepts the direct request
  r = await api('PATCH', '/api/rides', drv, { id: ride.id, action: 'acceptDirect' })
  check('F.3 driver accepts', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  s = await api('GET', '/api/state', rider)
  ride = s.json.rides.find((x) => x.id === ride.id)
  check('F.4 seat held for payment', ride?.myPassenger?.status === 'hold')
  const seat = ride.myPassenger.id
  const init = await api('POST', '/api/payments/init', rider, { passengerId: seat })
  check('F.5 payment init on new-directory ride', init.status === 200, `${init.status}`)
  const sim = await api('POST', '/api/payments/simulate', rider, { reference: init.json.reference })
  check('F.6 payment succeeds', sim.status === 200)
  s = await api('GET', '/api/state', rider)
  ride = s.json.rides.find((x) => x.id === ride.id)
  check('F.7 seat confirmed after payment', ride?.myPassenger?.status === 'confirmed')
  // driver starts + completes
  r = await api('PATCH', '/api/rides', drv, { id: ride.id, action: 'start' })
  check('F.8 driver starts trip', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('PATCH', '/api/rides', drv, { id: ride.id, action: 'complete' })
  check('F.9 driver completes trip', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  s = await api('GET', '/api/state', admin)
  const tx = (s.json.transactions ?? []).find((x) => x.fromLabel === 'Prophet Moses Hall' && x.toLabel === 'University Library')
  check('F.10 completed transaction recorded with directory names', !!tx)

  // ---------- summary ----------
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failures.length) {
    console.log('Failures:\n - ' + failures.join('\n - '))
    process.exitCode = 1
  }
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    try {
      process.kill(-server.pid, 'SIGKILL')
    } catch {}
    setTimeout(() => process.exit(process.exitCode || 0), 1000)
  })
