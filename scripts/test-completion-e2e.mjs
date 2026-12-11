// CampusRide rider auto-return E2E test — "Ride completed successfully" flow.
//
// Verifies the full loop with a REAL browser (Playwright + Chrome for
// Testing) on the rider side while the driver/admin act through the real
// HTTP API (separate cookie jars):
//
//   1. Rider stays on "Where to?" during pending / accepted / started —
//      no early redirect (arrival != completion).
//   2. When the driver marks the ride done (DB-confirmed via /api/state,
//      socket + 6s poll), the rider — without any reload — gets the
//      "Ride completed successfully" confirmation + one-time toast.
//   3. Rating a star returns the rider to "Where to?" automatically;
//      pickup/destination selects and the available-driver section are
//      back, and a new ride can be requested immediately.
//   4. "Done — book another ride" returns without rating; the ride stays
//      in the DB (done, rating null); a page reload keeps the rider on
//      "Where to?" (no repeated redirect).
//   5. Reloading onto a done-but-unhandled ride shows the completion card
//      again (reload-safe) and the 60s auto-return fires on its own.
//   6. The driver dashboard is unaffected (driver never sees "Where to?").
//
// Run: NODE_PATH=/home/z/.npm-global/lib/node_modules node scripts/test-completion-e2e.mjs
import { chromium } from 'playwright'
import { PrismaClient } from '@prisma/client'

const BASE = 'http://localhost:3000'
const TS = Date.now().toString().slice(-6)
const RIDER = `Rider Chi ${TS}`
// Rider accounts authenticate with their matriculation number (task 2):
// the account is created WITH one and the browser signs in with it.
const MATRIC = `RUN/CHI/23/${String((Date.now() + 7) % 90000 + 10000)}`
const DRIVER = `Driver Dele ${TS}`
const ADMIN = `Staff Ada ${TS}`
const PLATE = `RUN-${TS.slice(-3)}`
const PIN = '4321'

// Idempotent cleanup: previous (possibly failed) runs leave users/drivers/
// rides behind; the schema has no FK cascades, so delete in dependency
// order, filtered to exactly this test's account names.
{
  const p = new PrismaClient()
  const ids = (
    await p.user.findMany({ where: { name: { in: [RIDER, DRIVER, ADMIN] } }, select: { id: true } })
  ).map((u) => u.id)
  if (ids.length) {
    const rides = await p.ride.findMany({
      where: { OR: [{ riderId: { in: ids } }, { driverId: { in: ids } }] },
      select: { id: true },
    })
    const rideIds = rides.map((x) => x.id)
    await p.offer.deleteMany({ where: { rideId: { in: rideIds } } })
    await p.payment.deleteMany({ where: { OR: [{ userId: { in: ids } }, { rideId: { in: rideIds } }] } })
    await p.pushLog.deleteMany({ where: { userId: { in: ids } } })
    await p.pushSubscription.deleteMany({ where: { userId: { in: ids } } })
    await p.ride.deleteMany({ where: { id: { in: rideIds } } })
    await p.driver.deleteMany({ where: { id: { in: ids } } })
    await p.user.deleteMany({ where: { id: { in: ids } } })
  }
  await p.$disconnect()
}

let pass = 0
let fail = 0
const results = []
const check = (name, ok, detail = '') => {
  if (ok) {
    pass++
    results.push(`PASS  ${name}${detail ? '  — ' + detail : ''}`)
  } else {
    fail++
    results.push(`FAIL  ${name}${detail ? '  — ' + detail : ''}`)
  }
  console.log(results[results.length - 1])
}

// ---------- tiny API client with cookie jar ----------
class Api {
  constructor() {
    this.cookie = ''
    this.token = ''
  }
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
    try {
      json = await res.json()
    } catch {}
    if (json?.token) this.token = json.token
    return { status: res.status, json }
  }
  async state() {
    const r = await this.call('/api/state')
    return r.status === 200 ? r.json : null
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Poll a predicate; resolves true/false on timeout.
async function until(fn, timeoutMs = 20000, stepMs = 500) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return true
    await wait(stepMs)
  }
  return await fn()
}

// ---------- browser ----------
const CHROME =
  '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
})

async function signIn(page, name, buttonName) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  // Pick the role tab first — each tab offers exactly one account action
  // (rider / driver / transport staff).
  const tab =
    buttonName.includes('rides') ? 'Rider'
      : buttonName.includes('drive') ? 'Driver'
        : 'Transport staff'
  await page.getByRole('button', { name: tab, exact: true }).click()
  // Rider accounts sign in with their MATRICULATION number + PIN (the
  // name field only exists on the rider signup form).
  if (tab === 'Rider') {
    await page.fill('input[aria-label="Your matriculation number"]', MATRIC)
    await page.fill('input[aria-label="Your PIN"]', PIN)
  } else {
    await page.fill('input[aria-label="Your name"]', name)
    await page.fill('input[aria-label="Your PIN"]', PIN)
  }
  // switch the form from "Create account" to "Sign in" mode first
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: buttonName, exact: true }).click()
  await page.waitForSelector(`text=Hi ${name}`, { timeout: 15000 })
}

const whereTo = (page) => page.getByRole('heading', { name: 'Where to?' }).isVisible()
const completedCard = (page) =>
  page.getByRole('heading', { name: 'Ride completed successfully' }).isVisible()

async function rideOf(api, rideId) {
  const st = await api.state()
  return st.rides.find((r) => r.id === rideId) || null
}

try {
  // ---------- setup: admin, driver (approved, online) ----------
  const admin = new Api()
  let r = await admin.call('/api/auth/login', 'POST', {
    name: ADMIN,
    pin: PIN,
    mode: 'signup',
    staffId: `RUN/DRIVE/${TS.slice(-4)}`,
  })
  check('admin registered', r.status === 200 && r.json.isAdmin === true)

  const driver = new Api()
  r = await driver.call('/api/auth/login', 'POST', { name: DRIVER, pin: PIN, mode: 'signup' })
  check('driver account created', r.status === 200)
  r = await driver.call('/api/drivers', 'POST', {
    vehicle: 'Keke',
    plate: `RUN-${TS.slice(-3)}`,
    vehicleModel: 'TVS',
    vehicleColour: 'Yellow',
    bankName: 'GTBank',
    accountNumber: '0123456789',
    accountName: DRIVER,
  })
  check('driver profile registered', r.status === 200)

  let st = await admin.state()
  const pending = Object.values(st.allDrivers || {}).filter(
    (d) => !d.approved && d.plate === PLATE
  )
  check('admin sees pending driver', pending.length === 1)
  r = await admin.call('/api/admin/drivers', 'PATCH', { driverId: pending[0].id, approved: true })
  check('admin approves driver', r.status === 200)
  r = await driver.call('/api/drivers', 'PATCH', { isOnline: true })
  check('driver goes online', r.status === 200)

  // rider account exists before the browser signs in (UI sign-in mode)
  const riderApi = new Api()
  r = await riderApi.call('/api/auth/login', 'POST', { role: 'rider', mode: 'signup', name: RIDER, matricNo: MATRIC, pin: PIN })
  check('rider account created', r.status === 200)

  // ---------- rider browser ----------
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await signIn(page, RIDER, 'Sign in — I need rides')
  await page.waitForSelector('h2:has-text("Where to?")', { timeout: 15000 })
  check('rider starts on "Where to?" booking screen', true)

  // marker proving no reload happens later
  await page.evaluate(() => {
    window.__rdNoReloadMarker = 'alive'
  })

  // ================= RIDE 1: charter broadcast -> offer -> accept -> PAY -> start -> done -> RATE =================
  await page.getByRole('button', { name: 'Charter', exact: true }).click()
  await page.getByRole('button', { name: 'Request charter to all drivers' }).click()
  await page.waitForSelector('h2:has-text("Waiting for drivers")', { timeout: 15000 })
  check('ride 1 requested — rider on "Waiting for drivers" (no early redirect)', true)
  check(
    'no "Where to?" while ride is open',
    !(await whereTo(page))
  )

  // driver offers 350
  st = await driver.state()
  const openRide = st.rides.find((x) => x.status === 'open')
  check('driver sees the open broadcast ride', !!openRide)
  r = await driver.call('/api/rides/offers', 'POST', { rideId: openRide.id, price: 350 })
  check('driver offers ₦350', r.status === 200)

  await page.waitForSelector('button:has-text("Accept")', { timeout: 15000 })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await page.waitForSelector('h2:has-text("Your charter is reserved")', { timeout: 15000 })
  check('rider accepted the offer — charter reserved, seat awaiting payment', true)
  check(
    'no "Where to?" while charter is reserved (arrival is NOT completion)',
    !(await whereTo(page))
  )

  // ---- pay through the platform (in-app payment, dev settlement) ----
  await page.locator('button:has-text("Pay ₦"):has-text(" now")').first().click()
  await page.waitForSelector('text=Charter confirmed — paid', { timeout: 20000 })
  check('rider pays in-app — charter confirmed without reload',
    await page.evaluate(() => window.__rdNoReloadMarker === 'alive'))

  r = await driver.call('/api/rides', 'PATCH', { id: openRide.id, action: 'start' })
  check('driver starts the trip after payment', r.status === 200)
  await page.waitForSelector('h2:has-text("in progress")', { timeout: 15000 })
  check('"Charter in progress" shown', true)
  check(
    'no "Where to?" while trip is in progress',
    !(await whereTo(page))
  )

  // ---- THE completion event ----
  r = await driver.call('/api/rides', 'PATCH', { id: openRide.id, action: 'complete' })
  check('driver completes the trip (DB status = done)', r.status === 200)

  await page.waitForSelector('h2:has-text("Ride completed successfully")', { timeout: 20000 })
  check(
    'rider auto-redirected to completion card WITHOUT reload',
    await page.evaluate(() => window.__rdNoReloadMarker === 'alive')
  )
  check(
    'completion card shows rating UI + Done button + countdown',
    (await page.locator('button[aria-label="5 stars"]').isVisible()) &&
      (await page.locator('button:has-text("Done — book another ride")').isVisible()) &&
      (await page.locator('text=Back to booking in').first().isVisible()) &&
      (await page.locator('text=Rate your ride').isVisible())
  )

  // one-time toast
  const toastSeen = await page
    .locator('text=Ride completed successfully')
    .first()
    .isVisible()
  check('brief "Ride completed successfully" confirmation visible', toastSeen)

  // ---- rate → automatic return to booking ----
  await page.locator('button[aria-label="5 stars"]').click()
  await page.waitForSelector('h2:has-text("Where to?")', { timeout: 20000 })
  check('rating submitted — rider back on "Where to?" automatically', true)
  check(
    'still no reload (single-page state change)',
    await page.evaluate(() => window.__rdNoReloadMarker === 'alive')
  )
  check(
    'booking interface restored: pickup/destination selects',
    (await page.locator('select#f').isVisible()) && (await page.locator('select#t').isVisible())
  )
  await page.waitForSelector('h2:has-text("Or choose your driver")', { timeout: 10000 })
  check('available-driver section restored', true)
  check(
    'driver card visible again (can immediately request another ride)',
    await page.locator('button:has-text("Charter ·")').first().isVisible()
  )
  const ride1 = await rideOf(driver, openRide.id)
  check('ride 1 saved in DB: done + rated 5', ride1?.status === 'done' && ride1?.rating === 5)

  // ================= RIDE 2: targeted charter -> pay -> Done button (no rating) -> reload stays on booking =================
  await page.locator('button:has-text("Charter ·")').first().click()
  await page.waitForSelector('h2:has-text("Waiting for")', { timeout: 15000 })
  check('ride 2 targeted request sent — pending card shown (not completion)', true)

  st = await driver.state()
  const ride2 = st.rides.find((x) => x.status === 'pending' && x.targetedDriverId)
  check('driver sees the pending direct request', !!ride2)
  r = await driver.call('/api/rides', 'PATCH', { id: ride2.id, action: 'acceptDirect' })
  check('driver accepts direct request', r.status === 200)
  await page.waitForSelector('h2:has-text("Your charter is reserved")', { timeout: 15000 })
  await page.locator('button:has-text("Pay ₦"):has-text(" now")').first().click()
  await page.waitForSelector('text=Charter confirmed — paid', { timeout: 20000 })
  check('ride 2 paid in-app', true)
  r = await driver.call('/api/rides', 'PATCH', { id: ride2.id, action: 'start' })
  check('ride 2 started', r.status === 200)
  await page.waitForSelector('h2:has-text("in progress")', { timeout: 15000 })
  r = await driver.call('/api/rides', 'PATCH', { id: ride2.id, action: 'complete' })
  check('ride 2 completed', r.status === 200)

  await page.waitForSelector('h2:has-text("Ride completed successfully")', { timeout: 20000 })
  check('ride 2 completion card appears live', true)
  await page.locator('button:has-text("Done — book another ride")').click()
  await page.waitForSelector('h2:has-text("Where to?")', { timeout: 20000 })
  check('Done button returns rider to "Where to?" without rating', true)

  const ride2b = await rideOf(driver, ride2.id)
  check('ride 2 preserved in DB: done, unrated', ride2b?.status === 'done' && ride2b?.rating == null)

  // reload — the handled completion must NOT come back
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector(`text=Hi ${RIDER}`, { timeout: 15000 })
  await page.waitForSelector('h2:has-text("Where to?")', { timeout: 15000 })
  check('after reload: rider still on "Where to?" (no repeated redirect)', true)
  check('after reload: no completion card', !(await completedCard(page)))
  // and no redirect loop over time
  await wait(9000)
  check('no redirect loop — still on "Where to?" 9s later', await whereTo(page))

  // immediate re-request allowed (server does not block after completion)
  r = await new Promise(async (resolve) => {
    // rider API session from the browser itself
    const tok = await page.evaluate(() => localStorage.getItem('rd_tok'))
    const res = await fetch(BASE + '/api/rides', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        fromLabel: 'Main Gate',
        toLabel: 'Library',
        fromPos: { lat: 7.401, lng: 3.9 },
        toPos: { lat: 7.403, lng: 3.903 },
        fare: 400,
        tripType: 'charter',
      }),
    })
    resolve({ status: res.status, json: await res.json().catch(() => null) })
  })
  check('rider can immediately request another ride (ride 3 accepted by server)', r.status === 200)
  const ride3 = r.json?.rideId
  // cancel ride 3 from the rider's API session (cleanup)
  if (ride3) {
    const cancelled = await until(async () => {
      const rr = await riderApi.call('/api/rides', 'PATCH', { id: ride3, action: 'cancel' })
      return rr.status === 200
    })
    check('ride 3 cancelled via API (cleanup)', cancelled)
    await page.waitForSelector('h2:has-text("Where to?")', { timeout: 15000 })
  }

  // ================= RIDE 4: reload ONTO a done-unhandled ride → auto-return fires =================
  r = await new Promise(async (resolve) => {
    const tok = await page.evaluate(() => localStorage.getItem('rd_tok'))
    const res = await fetch(BASE + '/api/rides', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` },
      body: JSON.stringify({
        fromLabel: 'Main Gate',
        toLabel: 'Library',
        fromPos: { lat: 7.401, lng: 3.9 },
        toPos: { lat: 7.403, lng: 3.903 },
        fare: 450,
        tripType: 'charter',
      }),
    })
    resolve({ status: res.status, json: await res.json().catch(() => null) })
  })
  check('ride 4 (charter broadcast) created', r.status === 200)
  const ride4 = r.json?.rideId
  st = await driver.state()
  // driver offers, rider accepts via API, driver starts + completes
  await driver.call('/api/rides/offers', 'POST', { rideId: ride4, price: 450 })
  {
    const tok = await page.evaluate(() => localStorage.getItem('rd_tok'))
    riderApi.token = tok
  }
  // wait until the offer is visible in rider state, then accept
  const accepted = await until(async () => {
    st = await riderApi.state()
    const offers = st.offers?.[ride4] || []
    if (!offers.length) return false
    const rr = await riderApi.call('/api/rides', 'PATCH', {
      id: ride4,
      action: 'accept',
      driverId: offers[0].driverId,
      price: offers[0].price,
    })
    return rr.status === 200
  })
  check('ride 4 offer accepted (rider API)', accepted)
  // pay via the rider's API session, then driver starts + completes
  const paid4 = await until(async () => {
    st = await riderApi.state()
    const rd = st.rides.find((x) => x.id === ride4)
    const m = rd?.myPassenger
    if (!m || m.status !== 'hold') return false
    const init = await riderApi.call('/api/payments/init', 'POST', { passengerId: m.id })
    if (init.status !== 200) return false
    const sim = await riderApi.call('/api/payments/simulate', 'POST', { reference: init.json.reference })
    return sim.status === 200
  })
  check('ride 4 paid (rider API, dev settlement)', paid4)
  r = await driver.call('/api/rides', 'PATCH', { id: ride4, action: 'start' })
  check('ride 4 started after payment', r.status === 200)
  r = await driver.call('/api/rides', 'PATCH', { id: ride4, action: 'complete' })
  check('ride 4 completed by driver', r.status === 200)

  // rider UI should now show the completion card live; then RELOAD onto it
  await page.waitForSelector('h2:has-text("Ride completed successfully")', { timeout: 20000 })
  check('ride 4 completion card live', true)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector(`text=Hi ${RIDER}`, { timeout: 15000 })
  const cardAfterReload = await page
    .waitForSelector('h2:has-text("Ride completed successfully")', { timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  check('reload onto unhandled completion still shows the completion card (reload-safe)', cardAfterReload)

  // the 60s auto-return must fire on its own — no interaction at all
  const autoReturned = await until(async () => whereTo(page), 85000, 1000)
  check('auto-return fired after the countdown — back on "Where to?" with zero interaction', autoReturned)
  const ride4b = await rideOf(driver, ride4)
  check('ride 4 preserved in DB: done, unrated', ride4b?.status === 'done' && ride4b?.rating == null)
  check('after auto-return: available-driver section back', await page
    .waitForSelector('h2:has-text("Or choose your driver")', { timeout: 10000 })
    .then(() => true)
    .catch(() => false))

  // ================= driver dashboard unaffected =================
  const dctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const dpage = await dctx.newPage()
  await signIn(dpage, DRIVER, 'Sign in — I drive on campus')
  await dpage.waitForSelector(`text=Hi ${DRIVER}`, { timeout: 15000 })
  await wait(1500)
  check(
    'driver dashboard unaffected: driver view, no "Where to?"',
    !(await dpage.getByRole('heading', { name: 'Where to?' }).isVisible().catch(() => false))
  )
  const historyVisible = await dpage
    .locator('h2:has-text("Transaction history")')
    .isVisible()
    .catch(() => false)
  const doneRideInHistory = await dpage
    .locator('text=Library')
    .first()
    .isVisible()
    .catch(() => false)
  check(
    'driver dashboard unaffected: history + completed rides listed, no rider booking UI',
    historyVisible && doneRideInHistory
  )
  await dctx.close()

  await ctx.close()
} catch (e) {
  fail++
  console.log('FAIL  unexpected error —', e?.message || e)
} finally {
  await browser.close()
}

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
