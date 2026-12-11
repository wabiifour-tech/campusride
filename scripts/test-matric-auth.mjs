// CampusRide matriculation-number authentication acceptance tests (task H 1-9).
//
// API-driven end-to-end through the real HTTP endpoints:
//   1.  a new rider registers with full name + matriculation number + PIN
//   2.  a rider signs in with matriculation number + PIN
//   3.  two riders cannot register with the same matriculation number
//       (incl. casing/whitespace normalization of the duplicate attempt)
//   4.  a rider cannot register without a matriculation number
//   5/6. role separation: rider form rejects staff IDs, driver form rejects
//        matric numbers (buttons are UI — verified separately in a browser)
//   7.  driver registration + sign-in keep working (name + PIN)
//   8.  transport staff registration + sign-in keep working (staff ID)
//   9.  legacy rider accounts (name + PIN) keep working and can attach a
//        matriculation number through the account-update flow
//
// Run with the dev/prod server on :3000:
//   node scripts/test-matric-auth.mjs
// (TEST_BASE + DATABASE_URL env override the target server / database.)
import { PrismaClient } from '@prisma/client'

const BASE = process.env.TEST_BASE || 'http://localhost:3000'
const TS = Date.now().toString().slice(-6)
// Matriculation numbers now follow the campus format
// RUN/<DEPT>/<YY>/<SERIAL> — unique 5-digit serials per run.
// Serials are computed ONCE so every later reference is identical.
const S = {
  a: String((Date.now() + 1) % 90000 + 10000), // rider A
  l: String((Date.now() + 2) % 90000 + 10000), // legacy attach
  unknown: String((Date.now() + 3) % 90000 + 10000), // never registered
  mix: String((Date.now() + 4) % 90000 + 10000), // role-mix test (rejected anyway)
  drv: String((Date.now() + 5) % 90000 + 10000),
  stf: String((Date.now() + 6) % 90000 + 10000),
}
const MAT_A = `RUN/STU/23/${S.a}` // rider A
const MAT_L = `RUN/STU/23/${S.l}` // legacy attach
const PIN = '4321'
const p = new PrismaClient()

const NAMES = [
  `Rider A ${TS}`, `Rider B ${TS}`, `Rider C ${TS}`, `Rider D ${TS}`,
  `Legacy Rider ${TS}`, `Driver T ${TS}`, `Staff T ${TS}`,
]

// ---- idempotent cleanup: this run's accounts + orphans from earlier
// timed-out runs (recognizable by their test-name pattern) ----
{
  const all = await p.user.findMany({ select: { id: true, name: true } })
  const isTestAccount = (n) =>
    NAMES.includes(n) || /^(Rider [ABCD]|Legacy Rider|Driver T|Staff T) \d{6}$/.test(n)
  const ids = all.filter((u) => isTestAccount(u.name)).map((u) => u.id)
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
  await p.user.deleteMany({ where: { matricNo: { contains: 'RUN/STU/' } } })
}

let pass = 0, fail = 0
const check = (name, ok, detail = '') => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  — ' + detail : ''}`)
}

async function call(path, method, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}

// Snapshot ride/user counts — existing records must survive the whole run.
const ridesBefore = await p.ride.count()
const usersBefore = await p.user.count()

// ---------- 1. new rider registers: full name + matriculation number + PIN ----------
{
  const r = await call('/api/auth/login', 'POST', {
    role: 'rider', mode: 'signup',
    name: `Rider A ${TS}`, matricNo: `run/stu/23/${S.a}`, pin: PIN,
  })
  check('1. rider registers with name + matric no + PIN', r.status === 200 && !!r.json.token, JSON.stringify(r.json))
  const db = await p.user.findUnique({ where: { matricNo: MAT_A } })
  check('1b. matric no normalized (trim + upper-case) and stored', db?.matricNo === MAT_A && db?.name === `Rider A ${TS}`)
  check('1c. PIN stored hashed (scrypt salt:hash, never plain)', !!db?.pinHash && /^\w{32}:\w{128}$/.test(db.pinHash))
  const s = await call('/api/state', 'GET', undefined, r.json.token)
  check('1d. state identifies the rider account (hasMatric)', s.status === 200 && s.json.me.hasMatric === true && s.json.me.name === `Rider A ${TS}`)
}

// ---------- 2. rider signs in with matriculation number + PIN ----------
{
  const r = await call('/api/auth/login', 'POST', {
    role: 'rider', mode: 'signin', matricNo: ` ${MAT_A} `, pin: PIN,
  })
  check('2. rider signs in with matric no + PIN (no name needed)', r.status === 200 && !!r.json.token, JSON.stringify(r.json))
  const db = await p.user.findUnique({ where: { matricNo: MAT_A } })
  check('2b. same account as registration (no duplicate created)', !!db && db.name === `Rider A ${TS}`)
  const wrong = await call('/api/auth/login', 'POST', { role: 'rider', mode: 'signin', matricNo: MAT_A, pin: '9999' })
  check('2c. wrong PIN rejected (401)', wrong.status === 401, JSON.stringify(wrong.json))
  const none = await call('/api/auth/login', 'POST', { role: 'rider', mode: 'signin', matricNo: `RUN/STU/23/${S.unknown}`, pin: PIN })
  check('2d. unknown matric no rejected (404)', none.status === 404, JSON.stringify(none.json))
  // NEW: registrations must use the campus format.
  const bad = await call('/api/auth/login', 'POST', { role: 'rider', mode: 'signup', name: `Rider X ${TS}`, matricNo: 'RUN/STU/12345', pin: PIN })
  check('2e. non-conforming matric format rejected (400)', bad.status === 400 && /RUN\//.test(bad.json?.error || ''), JSON.stringify(bad.json))
}

// ---------- 3. duplicate matriculation number rejected (incl. casing/space variants) ----------
{
  const r = await call('/api/auth/login', 'POST', {
    role: 'rider', mode: 'signup',
    name: `Rider B ${TS}`, matricNo: `run/ stu/23/${S.a}`, pin: PIN, // same matric, different case + stray space
  })
  check('3. duplicate matric no rejected (409) across casing/spacing', r.status === 409, `${r.status} ${JSON.stringify(r.json)}`)
  check('3b. clear duplicate error message', (r.json?.error || '').includes('already registered'), JSON.stringify(r.json))
  const dupeCount = await p.user.count({ where: { matricNo: MAT_A } })
  check('3c. exactly one account holds the matric no', dupeCount === 1)
}

// ---------- 4. rider cannot register without a matriculation number ----------
{
  const r = await call('/api/auth/login', 'POST', { role: 'rider', mode: 'signup', name: `Rider C ${TS}`, pin: PIN })
  check('4. rider signup without matric no rejected (400)', r.status === 400, JSON.stringify(r.json))
  check('4b. no account was created', !(await p.user.findUnique({ where: { name: `Rider C ${TS}` } })))
}

// ---------- 5/6. role separation on the backend ----------
{
  const staffMix = await call('/api/auth/login', 'POST', { role: 'rider', mode: 'signup', name: `Rider D ${TS}`, matricNo: `RUN/STU/23/${S.mix}`, pin: PIN, staffId: 'RUN/DRIVE/1234' })
  check('5. rider form cannot use a staff ID (400)', staffMix.status === 400, JSON.stringify(staffMix.json))
  const drvMix = await call('/api/auth/login', 'POST', { role: 'driver', mode: 'signup', name: `Rider D ${TS}`, matricNo: `RUN/STU/23/${S.mix}`, pin: PIN })
  check('6. driver form cannot use a matric no (400)', drvMix.status === 400, JSON.stringify(drvMix.json))
  const forged = await call('/api/auth/login', 'POST', { role: 'staff', mode: 'signup', name: `Rider D ${TS}`, pin: PIN }) // staff intent without valid staff ID
  check('6b. staff role intent alone grants no admin rights', forged.status !== 200 || forged.json?.isAdmin !== true, JSON.stringify(forged.json))
}

// ---------- 7. driver registration + sign-in keep working ----------
{
  const up = await call('/api/auth/login', 'POST', { role: 'driver', mode: 'signup', name: `Driver T ${TS}`, pin: PIN })
  check('7. driver registers with name + PIN (unchanged)', up.status === 200 && up.json.isAdmin === false, JSON.stringify(up.json))
  const inRes = await call('/api/auth/login', 'POST', { role: 'driver', mode: 'signin', name: `Driver T ${TS}`, pin: PIN })
  check('7b. driver signs in with name + PIN (unchanged)', inRes.status === 200 && !!inRes.json.token, JSON.stringify(inRes.json))
  const drv = await p.user.findUnique({ where: { name: `Driver T ${TS}` } })
  check('7c. driver account has no matric no', drv?.matricNo === null)
}

// ---------- 8. transport staff registration + sign-in keep working ----------
{
  const up = await call('/api/auth/login', 'POST', { role: 'staff', mode: 'signup', name: `Staff T ${TS}`, pin: PIN, staffId: `RUN/DRIVE/${TS.slice(0, 4)}` })
  check('8. staff registers with name + staff ID + password', up.status === 200 && up.json.isAdmin === true, JSON.stringify(up.json))
  const inRes = await call('/api/auth/login', 'POST', { role: 'staff', mode: 'signin', name: `Staff T ${TS}`, pin: PIN })
  check('8b. staff signs in with name + password', inRes.status === 200 && inRes.json.isAdmin === true, JSON.stringify(inRes.json))
}

// ---------- 9. legacy rider accounts: intact + account-update flow ----------
{
  // A pre-matriculation rider account: name + PIN only (legacy auto mode).
  const legacy = await call('/api/auth/login', 'POST', { name: `Legacy Rider ${TS}`, pin: PIN })
  check('9. legacy rider (name + PIN, no matric) still signs in', legacy.status === 200 && !!legacy.json.token, JSON.stringify(legacy.json))
  const s = await call('/api/state', 'GET', undefined, legacy.json.token)
  check('9b. legacy rider state shows hasMatric=false', s.status === 200 && s.json.me.hasMatric === false)
  // Account-update flow: attach a matric number, PIN-confirmed.
  const noPin = await call('/api/auth/matric', 'POST', { matricNo: MAT_L }, legacy.json.token)
  check('9c. update flow requires the PIN (401 without)', noPin.status === 401, JSON.stringify(noPin.json))
  const ok = await call('/api/auth/matric', 'POST', { matricNo: `run/stu/23/${S.l}`, pin: PIN }, legacy.json.token)
  check('9d. legacy rider attaches matric no (account update)', ok.status === 200, JSON.stringify(ok.json))
  const db = await p.user.findUnique({ where: { name: `Legacy Rider ${TS}` } })
  check('9e. same account updated — no second account created', db?.matricNo === MAT_L && (await p.user.count({ where: { name: `Legacy Rider ${TS}` } })) === 1)
  const reSign = await call('/api/auth/login', 'POST', { role: 'rider', mode: 'signin', matricNo: MAT_L, pin: PIN })
  check('9f. legacy rider can now sign in with matric no + PIN', reSign.status === 200, JSON.stringify(reSign.json))
  const reName = await call('/api/auth/login', 'POST', { mode: 'signin', name: `Legacy Rider ${TS}`, pin: PIN })
  check('9g. legacy rider can ALSO still sign in by name + PIN', reName.status === 200, JSON.stringify(reName.json))
  // Driver/staff accounts cannot grab a matric number through the update flow.
  const drvTok = (await call('/api/auth/login', 'POST', { role: 'driver', mode: 'signin', name: `Driver T ${TS}`, pin: PIN })).json.token
  // Complete the driver registration (vehicle profile) — that is what makes
  // the account a DRIVER in the database.
  const reg = await call('/api/drivers', 'POST', {
    vehicle: 'Keke', plate: `DRV-${TS}`, vehicleModel: '', vehicleColour: '',
    bankName: '', accountNumber: '', accountName: '',
  }, drvTok)
  check('9h. driver profile registration still works', reg.status === 200, JSON.stringify(reg.json))
  const drvGrab = await call('/api/auth/matric', 'POST', { matricNo: `RUN/STU/23/${S.drv}`, pin: PIN }, drvTok)
  check('9i. driver account cannot attach a matric no (400)', drvGrab.status === 400, JSON.stringify(drvGrab.json))
  const staffTok = (await call('/api/auth/login', 'POST', { role: 'staff', mode: 'signin', name: `Staff T ${TS}`, pin: PIN })).json.token
  const staffGrab = await call('/api/auth/matric', 'POST', { matricNo: `RUN/STU/23/${S.stf}`, pin: PIN }, staffTok)
  check('9j. staff account cannot attach a matric no (400)', staffGrab.status === 400, JSON.stringify(staffGrab.json))
}

// ---------- existing data intact ----------
{
  const ridesAfter = await p.ride.count()
  check('10. no ride records lost during the run', ridesAfter === ridesBefore, `${ridesBefore} -> ${ridesAfter}`)
  // New accounts this run: Rider A, Rider B (test 3 — the duplicate is
  // REJECTED after the whitespace fix, so B is NOT created), Rider D
  // (test 6b: staff intent without a staff ID creates a PLAIN account),
  // Driver T, Staff T, Legacy Rider.
  const expectedUsers = usersBefore + 5
  check('10b. only the expected new accounts were created', (await p.user.count()) === expectedUsers, `${usersBefore} -> ${await p.user.count()} (expected ${expectedUsers})`)
}

console.log(`\n${pass} passed, ${fail} failed`)
await p.$disconnect()
process.exit(fail ? 1 : 0)
