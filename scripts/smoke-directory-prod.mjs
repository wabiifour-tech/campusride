// Production smoke test for the campus location directory replacement.
// Verifies on the LIVE deployment:
//   S1  public directory: active + verified only, no legacy names
//   S2  admin view: full directory + stats (retained/verified/awaiting/archived)
//   S3  rider booking with a directory location succeeds; coords from directory
//   S4  archived legacy destination rejected server-side
//   S5  unverified location (Main Gate) rejected
//   S6  alias ("Library") resolves to University Library
//   S7  RBAC: rider/anonymous cannot manage the directory
//   S8  admin add → verify → appears public; cleanup (archive)
//   S9  end-to-end booking + payment on the live directory
const BASE = process.env.SMOKE_BASE || 'https://rundrive-vx7h.zai-ai.site'

let passed = 0, failed = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ok  ${name}`) }
  else { failed++; failures.push(name); console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`) }
}
async function api(method, path, token, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}
const TS = String(Date.now()).slice(-8)

async function main() {
  console.log('Production directory smoke test against', BASE)

  // S1 — public directory
  let r = await api('GET', '/api/landmarks', null)
  check('S1.1 public GET 200', r.status === 200)
  const pub = r.json.locations
  check('S1.2 56 active verified locations', pub.length === 56, `${pub.length}`)
  check('S1.3 all verified & active', pub.every((l) => l.verified && !l.archived))
  const legacy = ['Library', 'School Area', 'Main Gate', 'BMS', 'CRM', '2FK Cafeteria', 'Admin Block (Bursary, Registrar, DSSS, Academic Affairs, Cash Accounts)', 'Male Hostel (Prophet Moses)', 'Event Centre', 'FoodMart']
  check('S1.4 no legacy selectable names', !pub.some((l) => legacy.includes(l.name)))
  check('S1.5 categories + aliases present', pub.every((l) => l.category && Array.isArray(l.aliases)))
  const dup = pub.filter((l, i) => pub.findIndex((o) => o.name === l.name) !== i)
  check('S1.6 no duplicate entries', dup.length === 0)

  // accounts
  const adm = await api('POST', '/api/auth/login', null, { name: `SmokeAdm ${TS}`, pin: '1234', mode: 'signup', role: 'staff', staffId: 'RUN/DRIVE/1234' })
  const admin = adm.json.token
  const rid = await api('POST', '/api/auth/login', null, { role: 'rider', mode: 'signup', name: `SmokeRider ${TS}`, matricNo: `RUN/SMK/23/${TS.slice(-5)}`, pin: '1234' })
  const rider = rid.json.token
  check('S0 admin + rider accounts created', !!admin && !!rider)

  // S2 — admin view
  r = await api('GET', '/api/landmarks', admin)
  check('S2.1 admin GET with stats', r.status === 200 && r.json.stats)
  const st = r.json.stats
  console.log(`      stats: total=${st.total} active=${st.active} verified=${st.verified} awaiting=${st.awaitingVerification} archived=${st.archived}`)
  check('S2.2 26 archived legacy records preserved', st.archived === 26, `${st.archived}`)
  check('S2.3 9 awaiting verification', st.awaitingVerification === 9, `${st.awaitingVerification}`)
  check('S2.4 56 verified active', st.verified === 56, `${st.verified}`)

  // S3 — booking with directory locations
  r = await api('POST', '/api/rides', rider, {
    fromLabel: 'Senate Building', toLabel: 'University Library',
    fromPos: { lat: 0, lng: 0 }, toPos: { lat: 0, lng: 0 }, fare: 400, tripType: 'shared',
  })
  check('S3.1 directory booking accepted', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  let s = await api('GET', '/api/state', rider)
  let ride = s.json.rides.find((x) => ['open', 'pending'].includes(x.status))
  check('S3.2 directory coordinates enforced (client 0,0 ignored)', ride && Math.abs(ride.fromPos.lat - 7.680579) < 1e-4, JSON.stringify(ride?.fromPos))
  await api('PATCH', '/api/rides', rider, { id: ride.id, action: 'cancel' })

  // S4 — archived destination rejected
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Senate Building', toLabel: 'School Area', fare: 400, tripType: 'shared' })
  check('S4.1 archived/obsolete destination rejected', r.status === 400, `${r.status}`)

  // S5 — unverified rejected
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: 'Senate Building', fare: 400, tripType: 'shared' })
  check('S5.1 unverified pickup (Main Gate) rejected', r.status === 400, `${r.status}`)

  // S6 — alias resolution
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Library', toLabel: 'Chapel of Power', fare: 400, tripType: 'shared' })
  check('S6.1 alias "Library" books as University Library', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  if (r.status === 200) {
    s = await api('GET', '/api/state', rider)
    ride = s.json.rides.find((x) => ['open', 'pending'].includes(x.status))
    check('S6.2 alias booking uses official coordinates', ride && Math.abs(ride.fromPos.lat - 7.681445) < 1e-3, `${ride?.fromPos?.lat}`)
    await api('PATCH', '/api/rides', rider, { id: ride.id, action: 'cancel' })
  }

  // S7 — RBAC
  r = await api('POST', '/api/landmarks', rider, { action: 'archive', id: 'library' })
  check('S7.1 rider blocked (403)', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/landmarks', null, { action: 'archive', id: 'library' })
  check('S7.2 anonymous blocked (401)', r.status === 401, `${r.status}`)

  // S8 — add → verify → public → archive (cleanup)
  r = await api('POST', '/api/landmarks', admin, { action: 'create', name: `Smoke Location ${TS}`, category: 'other' })
  check('S8.1 admin adds location (unverified)', r.status === 200 && r.json.location.verified === false)
  const smokeId = r.json.location.id
  r = await api('GET', '/api/landmarks', null)
  check('S8.2 unverified addition withheld from booking', !r.json.locations.some((l) => l.id === smokeId))
  r = await api('POST', '/api/landmarks', admin, { action: 'verify', id: smokeId, lat: 7.6805, lng: 4.4575 })
  check('S8.3 admin verifies with coordinates', r.status === 200 && r.json.location.verified === true)
  r = await api('GET', '/api/landmarks', null)
  check('S8.4 verified addition now public', r.json.locations.some((l) => l.id === smokeId))
  r = await api('POST', '/api/landmarks', admin, { action: 'archive', id: smokeId })
  check('S8.5 cleanup: archive smoke location', r.status === 200)

  // S9 — end-to-end booking + payment on the live directory
  const drv = await api('POST', '/api/auth/login', null, { name: `SmokeDrv ${TS}`, pin: '1234', mode: 'signup', role: 'driver' })
  const driver = drv.json.token
  const drvId = (await api('GET', '/api/state', driver)).json.me.id
  await api('POST', '/api/drivers', driver, { vehicle: 'Bike', plate: `SMK-${TS.slice(-4)}` })
  await api('PATCH', '/api/admin/drivers', admin, { driverId: drvId, approved: true })
  await api('PATCH', '/api/drivers', driver, { isOnline: true })
  r = await api('POST', '/api/rides', rider, { fromLabel: 'Queen Esther Hall', toLabel: 'Bursary & Registry', fare: 400, tripType: 'shared', targetedDriverId: drvId })
  check('S9.1 direct booking between directory locations', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  s = await api('GET', '/api/state', rider)
  ride = s.json.rides.find((x) => x.status === 'pending')
  r = await api('PATCH', '/api/rides', driver, { id: ride.id, action: 'acceptDirect' })
  check('S9.2 driver accepts', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  s = await api('GET', '/api/state', rider)
  ride = s.json.rides.find((x) => x.id === ride.id)
  const seat = ride?.myPassenger
  check('S9.3 seat held for payment', seat?.status === 'hold', seat?.status)
  const init = await api('POST', '/api/payments/init', rider, { passengerId: seat.id })
  const sim = await api('POST', '/api/payments/simulate', rider, { reference: init.json.reference })
  check('S9.4 payment succeeds on live directory booking', sim.status === 200, `${sim.status} ${JSON.stringify(sim.json)}`)
  s = await api('GET', '/api/state', rider)
  ride = s.json.rides.find((x) => x.id === ride.id)
  check('S9.5 seat confirmed', ride?.myPassenger?.status === 'confirmed')
  r = await api('PATCH', '/api/rides', driver, { id: ride.id, action: 'start' })
  check('S9.6 trip departs (all seats paid)', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('PATCH', '/api/rides', driver, { id: ride.id, action: 'complete' })
  check('S9.7 trip completed', r.status === 200, `${r.status}`)
  s = await api('GET', '/api/state', admin)
  const tx = (s.json.transactions ?? []).find((x) => x.fromLabel === 'Queen Esther Hall' && x.toLabel === 'Bursary & Registry')
  check('S9.8 completed transaction recorded with directory names', !!tx)

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failures.length) { console.log('Failures:\n - ' + failures.join('\n - ')); process.exitCode = 1 }
}

main().catch((e) => { console.error(e); process.exitCode = 1 })
