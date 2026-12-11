// TASK 6 production smoke test — run against the LIVE deployment.
// Verifies on https://rundrive-vx7h.zai-ai.site:
//   P1  public register: 81 active = 59 standard + 22 higher; no Admus/CarePlace
//   P2  Admus & CarePlace bookings rejected server-side
//   P3  fixed shared fare enforced (₦150 standard) end-to-end: request →
//       offer (server price) → accept → pay → confirmed
//   P4  higher-fare destination: ₦200 per passenger
//   P5  charter fare schedule (Keke ₦450 / ₦600) end-to-end
//   P6  manipulated fares rejected; duplicate payment reference rejected
//   P7  rider/driver cannot manage the fare register
// Uses: SMOKE_BASE (default https://rundrive-vx7h.zai-ai.site)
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
  console.log(`Task 6 production smoke test against ${BASE}`)

  // ---------- P1: public register ----------
  const pub = (await api('GET', '/api/landmarks')).json.locations
  check('P1.1 exactly 81 active destinations', pub.length === 81, `${pub.length}`)
  check('P1.2 exactly 59 standard (₦150)', pub.filter((l) => l.fareClass === 'standard').length === 59)
  check('P1.3 exactly 22 higher-fare (₦200)', pub.filter((l) => l.fareClass === 'higher').length === 22)
  check('P1.4 Admus & CarePlace absent from the public register', !pub.some((l) => /admus|careplace/i.test(l.name)))
  const cls = new Map(pub.map((l) => [l.name, l.fareClass]))
  check('P1.5 register spot-checks (Library std, Engineering high, Tekena Tamuno Library high)',
    cls.get('University Library') === 'standard' && cls.get('Faculty of Engineering') === 'higher' && cls.get('Tekena Tamuno Library') === 'higher')

  // ---------- accounts ----------
  const adminR = await api('POST', '/api/auth/login', null, { name: `T6S Admin ${TS}`, pin: '1234', mode: 'signup', role: 'staff', staffId: `RUN/DRIVE/${80000 + Number(TS.slice(-4))}` })
  const admin = adminR.json.token
  const riderR = await api('POST', '/api/auth/login', null, { role: 'rider', mode: 'signup', name: `T6S Rider ${TS}`, matricNo: `RUN/TXS/23/${TS.slice(-5)}`, pin: '1234' })
  const rider = riderR.json.token
  const rider2R = await api('POST', '/api/auth/login', null, { role: 'rider', mode: 'signup', name: `T6S Rider2 ${TS}`, matricNo: `RUN/TXS/23/9${TS.slice(-4)}`, pin: '1234' })
  const rider2 = rider2R.json.token
  const drvR = await api('POST', '/api/auth/login', null, { name: `T6S Driver ${TS}`, pin: '1234', mode: 'signup', role: 'driver' })
  const drv = drvR.json.token
  check('P0 admin + rider + rider2 + driver accounts created', !!admin && !!rider && !!rider2 && !!drv)
  const drvId = (await api('GET', '/api/state', drv)).json.me.id
  await api('POST', '/api/drivers', drv, { vehicle: 'Keke', plate: `T6S-${TS.slice(-4)}` })
  await api('PATCH', '/api/admin/drivers', admin, { driverId: drvId, approved: true })
  await api('PATCH', '/api/drivers', drv, { isOnline: true })

  // ---------- P2: removed destinations refused ----------
  const LIB = 'University Library'
  const ENG = 'Faculty of Engineering'
  const admusR = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: 'Admus Concepts Hotel & Suites' })
  check('P2.1 Admus booking rejected (400, not in directory)', admusR.status === 400, JSON.stringify(admusR.json))
  const careR = await api('POST', '/api/rides', rider2, { fromLabel: 'Main Gate', toLabel: 'CarePlace' })
  check('P2.2 CarePlace booking rejected (400, not in directory)', careR.status === 400, JSON.stringify(careR.json))

  // ---------- P3: fixed shared fare ₦150 end-to-end ----------
  const book = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: LIB, tripType: 'shared' })
  check('P3.1 shared request to a standard destination accepted (NO fare sent)', book.status === 200, JSON.stringify(book.json))
  const trip = book.json.rideId
  const offer = await api('POST', '/api/rides/offers', drv, { rideId: trip, price: 5 })
  check('P3.2 driver offer price is server-computed ₦150 (submitted price ignored)', offer.status === 200 && offer.json.price === 150, JSON.stringify(offer.json))
  const acc = await api('PATCH', '/api/rides', rider, { id: trip, action: 'accept', driverId: drvId, price: 5 })
  check('P3.3 acceptance keeps the register fare', acc.status === 200, JSON.stringify(acc.json))
  let st = (await api('GET', '/api/state', rider)).json
  const mp = st.rides.find((x) => x.id === trip)?.myPassenger
  check('P3.4 seat reserved at exactly ₦150', mp?.status === 'hold' && mp?.fare === 150, JSON.stringify(mp))
  const init = await api('POST', '/api/payments/init', rider, { passengerId: mp.id })
  check('P3.5 payment init at the register amount ₦150', init.status === 200 && init.json.amount === 150, JSON.stringify(init.json))
  const sim = await api('POST', '/api/payments/simulate', rider, { reference: init.json.reference })
  check('P3.6 verified settlement confirms the seat', sim.status === 200)
  st = (await api('GET', '/api/state', rider)).json
  check('P3.7 seat confirmed after payment verification', st.rides.find((x) => x.id === trip)?.myPassenger?.status === 'confirmed')

  // ---------- P6: duplicate payment reference rejected ----------
  const dup = await api('POST', '/api/payments/simulate', rider, { reference: init.json.reference })
  check('P6.1 the same payment reference cannot be settled twice (409)', dup.status === 409, JSON.stringify(dup.json))
  // clean up the trip so the rider slot frees
  await api('PATCH', '/api/rides', rider, { id: trip, action: 'cancel' })

  // ---------- P4: higher-fare ₦200 ----------
  const bookH = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: ENG, tripType: 'shared' })
  const tripH = bookH.json.rideId
  await api('POST', '/api/rides/offers', drv, { rideId: tripH })
  await api('PATCH', '/api/rides', rider, { id: tripH, action: 'accept', driverId: drvId })
  st = (await api('GET', '/api/state', rider)).json
  const mpH = st.rides.find((x) => x.id === tripH)?.myPassenger
  check('P4.1 higher-fare destination charges ₦200 per passenger', mpH?.fare === 200, JSON.stringify(mpH))
  await api('PATCH', '/api/rides', rider, { id: tripH, action: 'cancel' })

  // ---------- P5: charter fare schedule (Keke) ----------
  const bookC = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: LIB, tripType: 'charter', targetedDriverId: drvId })
  const tripC = bookC.json.rideId
  const accC = await api('PATCH', '/api/rides', drv, { id: tripC, action: 'acceptDirect' })
  st = (await api('GET', '/api/state', rider)).json
  const mpC = st.rides.find((x) => x.id === tripC)?.myPassenger
  check('P5.1 Keke charter to a standard destination = ₦450 (whole vehicle)', accC.status === 200 && mpC?.fare === 450, JSON.stringify(mpC))
  await api('PATCH', '/api/rides', rider, { id: tripC, action: 'cancel' })
  const bookC2 = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: ENG, tripType: 'charter', targetedDriverId: drvId })
  const tripC2 = bookC2.json.rideId
  await api('PATCH', '/api/rides', drv, { id: tripC2, action: 'acceptDirect' })
  st = (await api('GET', '/api/state', rider)).json
  const mpC2 = st.rides.find((x) => x.id === tripC2)?.myPassenger
  check('P5.2 Keke charter to a higher-fare destination = ₦600', mpC2?.fare === 600, JSON.stringify(mpC2))
  await api('PATCH', '/api/rides', rider, { id: tripC2, action: 'cancel' })

  // ---------- P6b: manipulated fares rejected ----------
  const m1 = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: LIB, tripType: 'shared', fare: 999 })
  check('P6.2 manipulated shared fare (₦999) rejected', m1.status === 400, JSON.stringify(m1.json))
  const m2 = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: ENG, tripType: 'shared', fare: 150 })
  check('P6.3 wrong class fare (₦150 for higher destination) rejected', m2.status === 400, JSON.stringify(m2.json))
  const m3 = await api('POST', '/api/rides', rider, { fromLabel: 'Main Gate', toLabel: LIB, tripType: 'charter', fare: 150, targetedDriverId: drvId })
  check('P6.4 shared fare submitted for a charter rejected', m3.status === 400, JSON.stringify(m3.json))

  // ---------- P7: register management RBAC ----------
  const deny1 = await api('POST', '/api/landmarks', rider, { action: 'update', id: 'university-library', fareClass: 'higher' })
  check('P7.1 riders cannot change fare classifications (403)', deny1.status === 403)
  const deny2 = await api('POST', '/api/landmarks', drv, { action: 'create', name: 'Driver Hall' })
  check('P7.2 drivers cannot manage destinations (403)', deny2.status === 403)

  console.log(`\n${'='.repeat(60)}`)
  console.log(`TASK 6 PRODUCTION SMOKE: ${passed} passed, ${failed} failed`)
  if (failures.length) for (const f of failures) console.log('  - ' + f)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((e) => { console.error('FATAL', e); process.exit(1) })
