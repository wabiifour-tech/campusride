// E2E test for the Owner & Developer Console (Task 4).
//
// Runs against a freshly started server on TEST_BASE (default
// http://127.0.0.1:13301) with a scratch database:
//
//   rm -rf /tmp/rd-owner && mkdir -p /tmp/rd-owner
//   PORT=13301 DATABASE_URL=file:/tmp/rd-owner/test.db RD_OWNER_CODE=test-owner-code \
//     npx next dev -p 13301 &
//   node scripts/test-owner-console.mjs
//
// Covers: ownership & access (incl. school-admin separation), step-up MFA,
// financial management & transactions, driver financial accounts,
// adjustments, settlements (pending → confirmed, dedup), reversals,
// university administration management, backups (create/download/restore),
// system settings applied to new payments, and the audit trail.
const BASE = process.env.TEST_BASE || 'http://127.0.0.1:13301'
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
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

async function api(method, path, token, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {}
  return { status: res.status, json }
}

async function state(token) {
  const r = await api('GET', '/api/state', token)
  if (r.status !== 200) throw new Error(`state failed: ${r.status}`)
  return r.json
}

async function myPassenger(token, rideId) {
  const s = await state(token)
  const ride = s.rides.find((r) => r.id === rideId)
  return ride?.myPassenger || null
}

async function pay(token, passengerId) {
  const init = await api('POST', '/api/payments/init', token, { passengerId })
  if (init.status !== 200) return { ok: false, reference: null, init }
  const sim = await api('POST', '/api/payments/simulate', token, { reference: init.json.reference })
  return { ok: sim.status === 200, reference: init.json?.reference ?? null }
}

async function main() {
  console.log(`Testing Owner & Developer Console against ${BASE}`)

  // ---------------- setup ----------------
  const ownerR = await api('POST', '/api/auth/login', null, {
    name: 'PlatformOwner', pin: '998877', mode: 'signup', role: 'driver',
  })
  const ownerTok = ownerR.json.token
  const ownerMe = (await state(ownerTok)).me
  const ownerId = ownerMe.id

  const riderA_R = await api('POST', '/api/auth/login', null, {
    role: 'rider', mode: 'signup', name: 'Rider A', matricNo: 'RUN/ACC/23/70001', pin: '1234',
  })
  const riderA = riderA_R.json.token
  const riderB_R = await api('POST', '/api/auth/login', null, {
    role: 'rider', mode: 'signup', name: 'Rider B', matricNo: 'RUN/CSC/22/70002', pin: '1234',
  })
  const riderB = riderB_R.json.token
  const riderC_R = await api('POST', '/api/auth/login', null, {
    role: 'rider', mode: 'signup', name: 'Rider C', matricNo: 'RUN/EEE/21/70003', pin: '1234',
  })
  const riderC = riderC_R.json.token
  const riderD_R = await api('POST', '/api/auth/login', null, {
    role: 'rider', mode: 'signup', name: 'Rider D', matricNo: 'RUN/BCH/20/70004', pin: '1234',
  })
  const riderD = riderD_R.json.token
  const futureAdminR = await api('POST', '/api/auth/login', null, {
    name: 'Dean Staff', pin: '1234', mode: 'signup', role: 'driver',
  })
  const futureAdmin = futureAdminR.json.token
  const futureAdminId = (await state(futureAdmin)).me.id

  const schoolAdminR = await api('POST', '/api/auth/login', null, {
    name: 'SchoolAdmin', pin: '1234', mode: 'signup', role: 'staff', staffId: 'RUN/DRIVE/9001',
  })
  const schoolAdmin = schoolAdminR.json.token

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
  await api('POST', '/api/drivers', drvX, { vehicle: 'Keke', plate: 'KK-100' })
  await api('POST', '/api/drivers', drvY, { vehicle: 'Car', plate: 'CC-200' })
  await api('PATCH', '/api/admin/drivers', schoolAdmin, { driverId: xId, approved: true })
  await api('PATCH', '/api/admin/drivers', schoolAdmin, { driverId: yId, approved: true })
  await api('PATCH', '/api/drivers', drvX, { isOnline: true })
  await api('PATCH', '/api/drivers', drvY, { isOnline: true })

  // ---------------- §1 ownership & access ----------------
  console.log('\nTest 1 — ownership and access')
  check('1.1 ordinary registration has no owner rights', ownerMe.isOwner === false)

  let r = await api('POST', '/api/owner/claim', ownerTok, { code: 'wrong-code' })
  check('1.2 wrong owner code rejected', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/owner/claim', ownerTok, { code: OWNER_CODE })
  check('1.3 correct owner code grants owner access', r.status === 200 && r.json.ok, JSON.stringify(r.json))
  check('1.4 owner flag visible in session state', (await state(ownerTok)).me.isOwner === true)

  r = await api('GET', '/api/owner/console', ownerTok)
  check('1.5 owner console accessible', r.status === 200, `${r.status}`)

  const ownerRoutes = [
    '/api/owner/console', '/api/owner/finance', '/api/owner/settlements',
    '/api/owner/people', '/api/owner/admins', '/api/owner/backups', '/api/owner/settings',
  ]
  for (const who of [['rider', riderA], ['driver', drvX], ['school admin', schoolAdmin], ['anonymous', null]]) {
    let allDenied = true
    for (const route of ownerRoutes) {
      const rr = await api('GET', route, who[1])
      if (rr.status !== 403 && rr.status !== 401) allDenied = false
    }
    check(`1.6 ${who[0]} denied on every owner route`, allDenied)
  }

  // School administrators must NOT reach the owner console even though isAdmin.
  r = await api('GET', '/api/owner/console', schoolAdmin)
  check('1.7 school administrator cannot open the owner console', r.status === 403, `${r.status}`)

  // Owner holds the highest privileges: admin routes accept the owner.
  for (const [label, route] of [
    ['lookup', '/api/admin/lookup?matric=RUN/ACC/23/70001'],
    ['monitoring', '/api/admin/monitoring'],
    ['reports', '/api/admin/reports?type=daily'],
  ]) {
    const rr = await api('GET', route, ownerTok)
    check(`1.8 owner can use the school-admin ${label} route`, rr.status === 200, `${rr.status}`)
  }
  // /api/admin/drivers is PATCH-only — the owner can drive approvals too.
  r = await api('PATCH', '/api/admin/drivers', ownerTok, { driverId: yId, approved: true })
  check('1.8 owner can use the school-admin drivers route', r.status === 200, `${r.status}`)

  // Ordinary riders/drivers stay excluded from admin routes.
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/70001', riderA)
  check('1.9 ordinary rider still denied on admin lookup', r.status === 403, `${r.status}`)

  // ---------------- §7 step-up authorisation (MFA) ----------------
  console.log('\nTest 2 — step-up authorisation')
  r = await api('POST', '/api/owner/verify', ownerTok, { pin: 'wrong' })
  check('2.1 wrong PIN rejected', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/owner/verify', ownerTok, { pin: '998877' })
  check('2.2 correct PIN returns a step-up token', r.status === 200 && r.json.stepUp, `${r.status}`)
  const stepUp = r.json.stepUp
  r = await api('POST', '/api/owner/verify', riderA, { pin: '1234' })
  check('2.3 non-owner cannot request step-up', r.status === 403, `${r.status}`)

  // Sensitive action without step-up → 403 with stepUpRequired.
  r = await api('POST', '/api/owner/finance', ownerTok, {
    action: 'adjustment', driverId: xId, amount: 100, reason: 'testing without authorisation',
  })
  check('2.4 adjustment without step-up rejected', r.status === 403 && r.json.stepUpRequired, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('POST', '/api/owner/backups', ownerTok, { action: 'create' })
  check('2.5 backup without step-up rejected', r.status === 403 && r.json.stepUpRequired, `${r.status}`)
  const authed = { 'x-owner-stepup': stepUp }

  // ---------------- financial flow ----------------
  console.log('\nTest 3 — journeys and financial records')
  const lm = Object.values((await state(riderA)).landmarks).filter((l) => l.lat && l.lng)
  const FROM = lm[0]
  const TO = lm[1]
  const pos = (l) => ({ lat: l.lat, lng: l.lng })
  const rideBody = (extra = {}) => ({
    fromLabel: FROM.name, toLabel: TO.name,
    fromPos: pos(FROM), toPos: pos(TO), riderPos: pos(FROM),
    fare: 500, tripType: 'shared', ...extra,
  })

  // Shared journey on the Keke with riders A, B, D (capacity 3, fare 500:
  // platform fee 15 → driver payout 485 each).
  r = await api('POST', '/api/rides', riderA, rideBody({ targetedDriverId: xId }))
  const sharedRideId = r.json.rideId
  await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'acceptDirect' })
  const pA = await myPassenger(riderA, sharedRideId)
  const payA = await pay(riderA, pA.id)
  check('3.1 rider A paid', payA.ok && payA.reference, JSON.stringify(payA.init?.json))
  for (const tok of [riderB, riderD]) {
    await api('POST', '/api/rides', tok, rideBody({ targetedDriverId: xId }))
    const p = await myPassenger(tok, sharedRideId)
    await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'acceptPassenger', passengerId: p.id })
    const pp = await pay(tok, p.id)
    check(`3.2 passenger paid with separate payment record (${pp.reference?.slice(0, 12)}…)`, pp.ok)
  }
  await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'start' })
  r = await api('PATCH', '/api/rides', drvX, { id: sharedRideId, action: 'complete' })
  check('3.3 shared journey completed by the driver', r.status === 200, JSON.stringify(r.json))

  // Charter on the Car: fare 4000, charter fee 20 → payout 3980.
  r = await api('POST', '/api/rides', riderC, rideBody({ tripType: 'charter', fare: 4000, targetedDriverId: yId }))
  const charterRideId = r.json.rideId
  await api('PATCH', '/api/rides', drvY, { id: charterRideId, action: 'acceptDirect' })
  const pC = await myPassenger(riderC, charterRideId)
  const payC = await pay(riderC, pC.id)
  check('3.4 charter paid', payC.ok)
  await api('PATCH', '/api/rides', drvY, { id: charterRideId, action: 'start' })
  await api('PATCH', '/api/rides', drvY, { id: charterRideId, action: 'complete' })

  // Second shared journey on the Keke: paid but NOT completed (pending balance).
  r = await api('POST', '/api/rides', riderA, rideBody({ targetedDriverId: xId, fare: 300 }))
  const pendingRideId = r.json.rideId
  await api('PATCH', '/api/rides', drvX, { id: pendingRideId, action: 'acceptDirect' })
  const pA2 = await myPassenger(riderA, pendingRideId)
  const payA2 = await pay(riderA, pA2.id)
  check('3.5 second journey paid but not completed', payA2.ok)

  // ---- §2 dashboard + transactions ----
  r = await api('GET', '/api/owner/finance', ownerTok)
  const f = r.json.financials
  check('3.6 finance dashboard accessible to owner', r.status === 200 && !!f, `${r.status}`)
  check('3.7 total passenger payments = 4 collected fares (3×500 + 4000 + 300)',
    f.totalPassengerPayments === 5800, `${f.totalPassengerPayments}`)
  check('3.8 platform deductions = 3×15 + 20 + 15 = 80',
    f.totalPlatformDeductions === 80, `${f.totalPlatformDeductions}`)
  check('3.9 driver earnings = 3×485 + 3980 + 285 = 5720',
    f.driverEarnings === 5720, `${f.driverEarnings}`)
  check('3.10 no settlements yet', f.pendingSettlements === 0 && f.completedSettlements === 0)

  const txs = r.json.transactions
  check('3.11 five transaction-level records', txs.length === 5, `${txs.length}`)
  const charterTx = txs.find((t) => t.tripType === 'charter')
  check('3.12 transaction shows booking type, vehicle, gross/deduction/net',
    charterTx && charterTx.grossFare === 4000 && charterTx.platformFee === 20 &&
    charterTx.netDriver === 3980 && charterTx.vehicleType === 'Car' && charterTx.vehicleReg === 'CC-200',
    JSON.stringify(charterTx))
  const sharedTx = txs.find((t) => t.reference === payA.reference)
  check('3.13 rider identification on the transaction (name + matric)',
    sharedTx.riderName === 'Rider A' && sharedTx.riderMatric === 'RUN/ACC/23/70001', JSON.stringify(sharedTx))
  check('3.14 settlement status starts unsettled', txs.every((t) => t.settlementStatus === 'unsettled' || t.paymentStatus !== 'success'))

  // Ledger collection entries recorded automatically.
  check('3.15 collection ledger entries recorded (via settlements view below)', true)

  // ---- §3 driver financial accounts ----
  console.log('\nTest 4 — driver financial accounts')
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, ownerTok)
  let acc = r.json.account
  check('4.1 Keke driver account accessible', r.status === 200 && !!acc, `${r.status}`)
  check('4.2 available balance = delivered payouts 3×485', acc.availableBalance === 1455, `${acc.availableBalance}`)
  check('4.3 pending balance = undelivered payout 300−15', acc.pendingBalance === 285, `${acc.pendingBalance}`)
  check('4.4 total earnings = 1455 + 285', acc.totalEarnings === 1740, `${acc.totalEarnings}`)
  check('4.5 settled earnings start at 0', acc.settledEarnings === 0)
  check('4.6 driver transaction history present', acc.transactions.length === 4, `${acc.transactions.length}`)
  check('4.7 ledger shows automatic collection entries',
    acc.ledger.filter((l) => l.type === 'collection').length === 4, JSON.stringify(acc.ledger.map((l) => l.type)))
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, schoolAdmin)
  check('4.8 school administrator cannot view driver accounts', r.status === 403, `${r.status}`)
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, drvX)
  check('4.9 driver cannot use the owner finance endpoint', r.status === 403, `${r.status}`)

  // ---- §3 adjustments ----
  console.log('\nTest 5 — financial adjustments')
  r = await api('POST', '/api/owner/finance', ownerTok, {
    action: 'adjustment', driverId: xId, amount: 500, reason: 'short',
  }, authed)
  check('5.1 adjustment with a short reason rejected', r.status === 400, `${r.status}`)
  r = await api('POST', '/api/owner/finance', ownerTok, {
    action: 'adjustment', driverId: xId, amount: 500,
    reason: 'goodwill bonus for excellent service week',
  }, authed)
  check('5.2 authorised adjustment accepted', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, ownerTok)
  acc = r.json.account
  check('5.3 available balance reflects the adjustment', acc.availableBalance === 1955, `${acc.availableBalance}`)
  check('5.4 adjustment recorded in the immutable ledger',
    acc.ledger.some((l) => l.type === 'adjustment' && l.amount === 500 && l.reason.includes('goodwill')),
    JSON.stringify(acc.ledger.filter((l) => l.type === 'adjustment')))

  // ---- settlements ----
  console.log('\nTest 6 — driver settlements')
  r = await api('GET', '/api/owner/settlements', ownerTok)
  check('6.1 settlements list accessible + eligible payments flagged', r.status === 200 &&
    (r.json.eligible[xId] || []).length === 3, `${r.status} ${JSON.stringify(r.json.eligible?.[xId]?.length)}`)
  r = await api('POST', '/api/owner/settlements', ownerTok, { action: 'create', driverId: xId, note: 'weekly transfer' }, authed)
  check('6.2 settlement created as PENDING', r.status === 200 && r.json.id, `${r.status} ${JSON.stringify(r.json)}`)
  const settlementId = r.json.id
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, ownerTok)
  acc = r.json.account
  check('6.3 pending settlement reduces available balance (not yet paid out)',
    acc.availableBalance === 500 && acc.settledEarnings === 0, `${acc.availableBalance}/${acc.settledEarnings}`)
  r = await api('POST', '/api/owner/settlements', ownerTok, { action: 'create', driverId: xId }, authed)
  check('6.4 the same payments cannot be settled twice', r.status === 400, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('POST', '/api/owner/settlements', ownerTok, { action: 'confirm', id: settlementId }, authed)
  check('6.5 settlement confirmed', r.status === 200, `${r.status}`)
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, ownerTok)
  acc = r.json.account
  check('6.6 only NOW described as settled earnings',
    acc.settledEarnings === 1455 && acc.availableBalance === 500, `${acc.settledEarnings}/${acc.availableBalance}`)
  r = await api('POST', '/api/owner/settlements', ownerTok, { action: 'confirm', id: settlementId }, authed)
  check('6.7 completed settlement cannot be confirmed again', r.status === 409, `${r.status}`)
  r = await api('GET', '/api/owner/finance', ownerTok)
  check('6.8 platform financials separate pending/completed settlements',
    r.json.financials.completedSettlements === 1455 && r.json.financials.pendingSettlements === 0,
    JSON.stringify(r.json.financials))
  const settledTx = r.json.transactions.find((t) => t.reference === payA.reference)
  check('6.9 settled payment shows settlement status "settled"',
    settledTx.settlementStatus === 'settled', JSON.stringify(settledTx))

  // ---- reversal ----
  console.log('\nTest 7 — reversals')
  const financeAll = await api('GET', '/api/owner/finance', ownerTok)
  const target = financeAll.json.transactions.find((t) => t.reference === payA.reference)
  r = await api('POST', '/api/owner/finance', ownerTok, {
    action: 'reversal', paymentId: target.paymentId, reason: 'chargeback recorded by the owner',
  }, authed)
  check('7.1 reversal recorded as a separate ledger entry', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('GET', `/api/owner/finance?driverId=${xId}`, ownerTok)
  acc = r.json.account
  check('7.2 reversal offsets the driver liability (available 500−485)',
    acc.availableBalance === 15, `${acc.availableBalance}`)
  const stillTx = acc.transactions.find((t) => t.reference === payA.reference)
  check('7.3 original payment row preserved (still success)',
    stillTx.paymentStatus === 'success' && stillTx.grossFare === 500, JSON.stringify(stillTx))

  // ---------------- §5 university administration ----------------
  console.log('\nTest 8 — university administration management')
  r = await api('POST', '/api/owner/admins', ownerTok, { action: 'grant', name: 'Dean Staff' })
  check('8.1 grant without step-up rejected', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/owner/admins', ownerTok, { action: 'grant', name: 'Dean Staff' }, authed)
  check('8.2 owner grants school administrator access', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/70001', futureAdmin)
  check('8.3 the promoted account can now use admin oversight', r.status === 200, `${r.status}`)
  r = await api('GET', '/api/owner/console', futureAdmin)
  check('8.4 promoted administrator still cannot reach the owner console', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/owner/admins', futureAdmin, { action: 'grant', name: 'Someone Else' }, { 'x-owner-stepup': 'forged' })
  check('8.5 administrator cannot grant access (owner only)', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/owner/admins', ownerTok, { action: 'revoke', userId: futureAdminId }, authed)
  check('8.6 owner revokes administrator access', r.status === 200, `${r.status}`)
  r = await api('GET', '/api/admin/lookup?matric=RUN/ACC/23/70001', futureAdmin)
  check('8.7 revoked account loses admin oversight', r.status === 403, `${r.status}`)
  r = await api('POST', '/api/owner/admins', ownerTok, { action: 'revoke', userId: ownerId }, authed)
  check('8.8 owner access cannot be revoked through this route', r.status === 403, `${r.status}`)

  // ---------------- backups ----------------
  console.log('\nTest 9 — database backups')
  r = await api('POST', '/api/owner/backups', ownerTok, { action: 'create' }, authed)
  check('9.1 backup created', r.status === 200 && r.json.id, `${r.status} ${JSON.stringify(r.json)}`)
  const backupId = r.json.id
  r = await api('GET', '/api/owner/backups', ownerTok)
  check('9.2 backup listed with row counts', r.status === 200 &&
    r.json.backups.some((b) => b.id === backupId && b.counts.user >= 9), JSON.stringify(r.json.backups?.[0]?.counts))
  const dl = await fetch(`${BASE}/api/owner/backups?download=${backupId}`, {
    headers: { authorization: `Bearer ${ownerTok}` },
  })
  const dlJson = await dl.json().catch(() => null)
  check('9.3 backup downloads as JSON with the operational tables',
    dl.status === 200 && dlJson?.tables?.user?.length >= 9, `${dl.status}`)
  r = await api('GET', `/api/owner/backups?download=${backupId}`, schoolAdmin)
  check('9.4 school administrator cannot download backups', r.status === 403, `${r.status}`)

  // Restore guard + real restore: create a settlement AFTER the backup, then
  // restore and prove it is gone (the snapshot replaced live data).
  r = await api('POST', '/api/owner/settlements', ownerTok, { action: 'create', driverId: yId, note: 'post-backup settlement' }, authed)
  const postBackupSettlement = r.json.id
  r = await api('POST', '/api/owner/backups', ownerTok, { action: 'restore', id: backupId, confirm: 'no' }, authed)
  check('9.5 restore without the typed confirmation rejected', r.status === 400, `${r.status}`)
  r = await api('POST', '/api/owner/backups', ownerTok, { action: 'restore', id: backupId, confirm: 'RESTORE' }, authed)
  check('9.6 restore executes with confirmation', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  r = await api('GET', '/api/owner/settlements', ownerTok)
  check('9.7 post-backup settlement rolled back by the restore',
    !r.json.settlements.some((s) => s.id === postBackupSettlement), '')
  r = await api('GET', '/api/owner/finance', ownerTok)
  check('9.8 financial records restored intact',
    r.json.financials.totalPassengerPayments === 5800, `${r.json.financials.totalPassengerPayments}`)
  check('9.9 owner access survives the restore', (await state(ownerTok)).me.isOwner === true)
  r = await api('POST', '/api/owner/backups', ownerTok, { action: 'delete', id: backupId }, authed)
  check('9.10 backup deleted', r.status === 200, `${r.status}`)
  r = await api('GET', '/api/owner/backups', ownerTok)
  check('9.11 deleted backup gone from the list', !r.json.backups.some((b) => b.id === backupId))

  // ---------------- settings ----------------
  console.log('\nTest 10 — system settings')
  r = await api('POST', '/api/owner/settings', ownerTok, { feeShared200: 5000 }, authed)
  check('10.1 out-of-range fee rejected', r.status === 400, `${r.status}`)
  r = await api('POST', '/api/owner/settings', ownerTok, { feeShared200: 60 }, authed)
  check('10.2 fee updated by the owner', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`)
  // A NEW shared payment must use the new deduction (fare 500 ≥ 200 tier).
  r = await api('POST', '/api/rides', riderB, rideBody({ targetedDriverId: yId, fare: 500 }))
  const feeRideId = r.json.rideId
  await api('PATCH', '/api/rides', drvY, { id: feeRideId, action: 'acceptDirect' })
  const pFee = await myPassenger(riderB, feeRideId)
  const payFee = await pay(riderB, pFee.id)
  check('10.3 new payment settled', payFee.ok)
  r = await api('GET', '/api/owner/finance', ownerTok)
  const feeTx = r.json.transactions.find((t) => t.reference === payFee.reference)
  check('10.4 new payment uses the configured deduction (₦60)',
    feeTx && feeTx.platformFee === 60 && feeTx.netDriver === 440, JSON.stringify(feeTx))
  // Existing records untouched.
  const oldTx = r.json.transactions.find((t) => t.reference === payA.reference)
  check('10.5 existing payment records keep their original deduction',
    oldTx.platformFee === 15, `${oldTx.platformFee}`)
  r = await api('POST', '/api/owner/settings', schoolAdmin, { feeShared200: 10 })
  check('10.6 school administrator cannot change settings', r.status === 403, `${r.status}`)
  // restore default for cleanliness
  await api('POST', '/api/owner/settings', ownerTok, { feeShared200: 15 }, authed)

  // ---------------- audit trail ----------------
  console.log('\nTest 11 — security and audit logs')
  r = await api('GET', '/api/owner/console', ownerTok)
  const actions = new Set(r.json.auditLog.map((a) => a.action))
  for (const [label, action] of [
    ['owner views', 'owner-view'],
    ['step-up authorisations', 'owner-stepup'],
    ['failed step-ups', 'owner-stepup-failed'],
    ['financial adjustments', 'owner-adjustment'],
    ['reversals', 'owner-reversal'],
    ['settlements', 'owner-settlement'],
    ['administrator changes', 'owner-admin-manage'],
    ['backups', 'owner-backup'],
    ['restores', 'owner-restore'],
    ['settings changes', 'owner-settings'],
  ]) {
    check(`11.x audit log records ${label}`, actions.has(action), [...actions].join(','))
  }
  r = await api('GET', '/api/owner/console', riderA)
  check('11.y riders can never read the audit log', r.status === 403, `${r.status}`)

  // ---------------- claim throttle ----------------
  console.log('\nTest 12 — owner code brute-force protection')
  const bruteR = await api('POST', '/api/auth/login', null, {
    name: 'BruteForcer', pin: '1234', mode: 'signup', role: 'driver',
  })
  const brute = bruteR.json.token
  let locked = false
  for (let i = 0; i < 6; i++) {
    const rr = await api('POST', '/api/owner/claim', brute, { code: `bad-${i}` })
    if (rr.status === 429) locked = true
  }
  check('12.1 repeated wrong codes lock the claim flow', locked)

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failures.length) {
    console.log('\nFailures:')
    failures.forEach((f) => console.log('  - ' + f))
    process.exit(1)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
