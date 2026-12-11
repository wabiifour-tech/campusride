// CampusRide background-push E2E test (local, real Web Push pipeline).
//
// Uses Playwright (global install) with real Chromium contexts:
//   - driver + rider browsers with notification permission granted
//   - a third context WITHOUT permission (denied-path test)
// Server-side rides are created via the real HTTP API with separate session
// cookie jars, so push triggers run through the genuine backend path.
//
// Verifiable here: subscribe flow, real signed delivery to the browser push
// service, SW reception + shown notification, rider/driver targeting,
// no-notification-for-others, dedup across reload, multi-device, settings
// toggles, permission-denied handling, expired-subscription pruning.
// NOT verifiable in a sandbox: physical device vibration/sound, minimized
// app, closed-browser delivery timing, Android/iOS install flows.
//
// Run: NODE_PATH=/home/z/.npm-global/lib/node_modules node scripts/test-push-e2e.mjs
import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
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
}

// ---------- tiny API client with cookie jar ----------
class Api {
  constructor() {
    this.cookie = ''
  }
  async call(path, method = 'GET', body) {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const sc = res.headers.getSetCookie?.() ?? []
    if (sc.length) this.cookie = sc.map((c) => c.split(';')[0]).join('; ')
    let json = null
    try {
      json = await res.json()
    } catch {}
    return { status: res.status, json }
  }
}

// ---------- helpers ----------
async function signIn(page, name, pin, buttonName) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.fill('input[aria-label="Your name"]', name)
  await page.fill('input[aria-label="Your PIN"]', pin)
  // switch the form from "Create account" to "Sign in" mode first
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: buttonName, exact: true }).click()
  // signed-in indicator: the header greeting (rider AND driver views show it)
  await page.waitForSelector(`text=Hi ${name}`, { timeout: 15000 })
}

async function openNotifPanel(page) {
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await page.waitForSelector('h2:has-text("Notifications")', { timeout: 5000 })
}

async function enableNotifications(page) {
  await openNotifPanel(page)
  await page.getByRole('button', { name: 'Enable Notifications' }).click()
  // wait until the button flips to "Disable on this device"
  await page.waitForSelector('button:has-text("Disable on this device")', {
    timeout: 15000,
  })
}

async function shownNotifications(page) {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration()
    if (!reg) return []
    const nots = await reg.getNotifications()
    return nots.map((n) => ({ title: n.title, body: n.body, tag: n.tag }))
  })
}

// Pay a reserved seat/charter through the platform (gateway-less dev
// settlement), retrying briefly until the hold is visible.
async function payRide(api, rideId) {
  for (let i = 0; i < 20; i++) {
    const st = await api.call('/api/state')
    const rd = (st.json?.rides || []).find((x) => x.id === rideId)
    const m = rd?.myPassenger
    if (m && m.status === 'hold') {
      const init = await api.call('/api/payments/init', 'POST', { passengerId: m.id })
      if (init.status === 200 && init.json?.simulated) {
        const sim = await api.call('/api/payments/simulate', 'POST', {
          reference: init.json.reference,
        })
        return sim.status === 200
      }
      return false
    }
    await sleep(500)
  }
  return false
}

async function waitNotification(page, title, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const nots = await shownNotifications(page)
    const hit = nots.find((n) => n.title === title)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 1000))
  }
  return null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- setup: accounts via the real API ----------
async function ensureAccount(api, name, pin, staffId) {
  const body = { name, pin, mode: 'signup', ...(staffId ? { staffId } : {}) }
  let res = await api.call('/api/auth/login', 'POST', body)
  if (res.status === 409) {
    // exists from a previous run — sign in instead
    res = await api.call('/api/auth/login', 'POST', { name, pin, mode: 'signin' })
  }
  if (res.status !== 200) throw new Error(`account ${name}: ${res.status} ${JSON.stringify(res.json)}`)
  return res
}

const admin = new Api()
await ensureAccount(admin, 'E2E Staff', 'staff999', 'RUN/DRIVE/9001')

const driverApi = new Api()
await ensureAccount(driverApi, 'E2E Driver', '1111')
await driverApi.call('/api/drivers', 'POST', {
  vehicle: 'Keke',
  plate: 'E2E-001',
  vehicleModel: 'Bajaj',
  vehicleColour: 'Red',
})
const dstate = await driverApi.call('/api/state')
const driverId = dstate.json?.me?.id
if (!driverId) throw new Error('driver state missing: ' + JSON.stringify(dstate.json))
await admin.call('/api/admin/drivers', 'PATCH', { driverId, approved: true })
await driverApi.call('/api/drivers', 'PATCH', { isOnline: true })

const riderApi = new Api()
await ensureAccount(riderApi, 'E2E Rider', '2222')

// ---------- launch browsers ----------
// NOTE: regular Playwright contexts are incognito-like, and Chrome blocks
// the Push API in incognito (crbug.com/401439). We therefore use PERSISTENT
// contexts — one per "device" — which support real push subscriptions.
// A separate userDataDir per device also models real multi-device usage.
import { rmSync } from 'fs'
for (const d of ['/tmp/rd-e2e-drv', '/tmp/rd-e2e-drv2', '/tmp/rd-e2e-rider']) {
  try {
    rmSync(d, { recursive: true, force: true })
  } catch {}
}
// Chrome for Testing: a real Chrome build WITH working Google push-service
// credentials (Playwright's bundled Chromium cannot subscribe to FCM).
const CFT = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'
const pushDevice = (dir) =>
  chromium.launchPersistentContext(dir, {
    executablePath: CFT,
    headless: true,
    permissions: ['notifications'],
  })
const driverCtx = await pushDevice('/tmp/rd-e2e-drv')
const driverPage = driverCtx.pages()[0] ?? (await driverCtx.newPage())
const riderCtx = await pushDevice('/tmp/rd-e2e-rider')
const riderPage = riderCtx.pages()[0] ?? (await riderCtx.newPage())

try {
  // ===== 1. service worker registers on load =====
  await signIn(driverPage, 'E2E Driver', '1111', 'Sign in — I need rides')
  const swOk = await driverPage.evaluate(
    () => navigator.serviceWorker.getRegistration().then((r) => !!r)
  )
  check('service worker registers on page load', swOk)

  // ===== 2. subscribe flow (permission granted context) =====
  await enableNotifications(driverPage)
  const dsettings = await driverApi.call('/api/push/settings')
  check(
    'driver subscribed — server sees 1 device',
    dsettings.json?.devices === 1,
    `devices=${dsettings.json?.devices}`
  )
  const dsub = await driverPage.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration()
    const s = await reg.pushManager.getSubscription()
    return s ? s.endpoint : null
  })
  check(
    'driver has real push-service endpoint',
    typeof dsub === 'string' && dsub.startsWith('https://'),
    (dsub || 'none').slice(0, 45)
  )

  // ===== 3. rider subscribes too =====
  await signIn(riderPage, 'E2E Rider', '2222', 'Sign in — I need rides')
  await enableNotifications(riderPage)
  const rsettings = await riderApi.call('/api/push/settings')
  check('rider subscribed — server sees 1 device', rsettings.json?.devices === 1)

  // ===== 4. SCENARIO: new targeted ride request -> push to that driver =====
  const ride1 = await riderApi.call('/api/rides', 'POST', {
    fromLabel: 'Main Gate',
    toLabel: 'Library',
    fromPos: { lat: 7.7525, lng: 4.4355 },
    toPos: { lat: 7.755, lng: 4.437 },
    fare: 450,
    tripType: 'charter',
    targetedDriverId: driverId,
  })
  check('targeted ride created', ride1.status === 200, `fare=450 ride=${ride1.json?.rideId}`)

  const notif = await waitNotification(driverPage, 'New Charter Request')
  check(
    'driver receives "New Ride Request" push',
    !!notif,
    notif ? `"${notif.body}"` : 'not received within 30s'
  )
  check(
    'request notification carries fare and route',
    !!notif && notif.body.includes('₦450') && notif.body.includes('Main Gate') && notif.body.includes('Library'),
    notif ? notif.body : ''
  )
  const riderNots1 = await shownNotifications(riderPage)
  check('rider gets NO notification for the request event', riderNots1.length === 0)

  // ===== 5. SCENARIO: driver accepts price -> rider notified =====
  const rideId1 = ride1.json.rideId
  const acc = await driverApi.call('/api/rides', 'PATCH', {
    id: rideId1,
    action: 'acceptDirect',
  })
  check('driver accepted ride (acceptDirect)', acc.status === 200)
  const riderNotif = await waitNotification(riderPage, 'Your Charter Was Accepted!')
  check(
    'rider receives acceptance push',
    !!riderNotif,
    riderNotif ? `"${riderNotif.body}"` : 'not received within 30s'
  )
  check(
    'acceptance notification carries driver details + fare',
    !!riderNotif && riderNotif.body.includes('E2E Driver') && riderNotif.body.includes('Bajaj') && riderNotif.body.includes('₦450'),
    riderNotif ? riderNotif.body : ''
  )
  check('charter paid through the platform (dev settlement)', await payRide(riderApi, rideId1))
  await driverApi.call('/api/rides', 'PATCH', { id: rideId1, action: 'start' })
  await driverApi.call('/api/rides', 'PATCH', { id: rideId1, action: 'complete' })

  // ===== 6. dedup: no duplicate notifications after refresh/reconnect =====
  const before = (await shownNotifications(driverPage)).length
  await driverPage.reload({ waitUntil: 'networkidle' })
  await sleep(4000) // allow any (incorrect) re-delivery to arrive
  const after = (await shownNotifications(driverPage)).length
  check('no duplicate notifications after page refresh', before === after, `${before} -> ${after}`)

  // ===== 7. multi-device: second driver browser context =====
  const driverCtx2 = await pushDevice('/tmp/rd-e2e-drv2')
  const driverPage2 = driverCtx2.pages()[0] ?? (await driverCtx2.newPage())
  await signIn(driverPage2, 'E2E Driver', '1111', 'Sign in — I need rides')
  await enableNotifications(driverPage2)
  const dsettings2 = await driverApi.call('/api/push/settings')
  check(
    'same account on second device -> 2 subscriptions',
    dsettings2.json?.devices === 2,
    `devices=${dsettings2.json?.devices}`
  )

  const ride2 = await riderApi.call('/api/rides', 'POST', {
    fromLabel: 'Chapel',
    toLabel: 'BMS',
    fromPos: { lat: 7.7525, lng: 4.4355 },
    toPos: { lat: 7.755, lng: 4.437 },
    fare: 600,
    tripType: 'charter',
    targetedDriverId: driverId,
  })
  const n1 = await waitNotification(driverPage, 'New Charter Request', 20000)
  const n2 = await waitNotification(driverPage2, 'New Charter Request', 20000)
  check('multi-device: device 1 notified', !!n1, n1 ? n1.body : '')
  check('multi-device: device 2 notified', !!n2, n2 ? n2.body : '')
  const rideId2 = ride2.json.rideId
  await driverApi.call('/api/rides', 'PATCH', { id: rideId2, action: 'acceptDirect' })
  await payRide(riderApi, rideId2)
  await driverApi.call('/api/rides', 'PATCH', { id: rideId2, action: 'start' })
  await driverApi.call('/api/rides', 'PATCH', { id: rideId2, action: 'complete' })

  // ===== 8. settings toggle: rider mutes acceptance =====
  await riderApi.call('/api/push/settings', 'PUT', { pushAcceptance: false })
  const ride3 = await riderApi.call('/api/rides', 'POST', {
    fromLabel: 'Chapel',
    toLabel: 'Library',
    fromPos: { lat: 7.7525, lng: 4.4355 },
    toPos: { lat: 7.755, lng: 4.437 },
    fare: 500,
    tripType: 'charter',
    targetedDriverId: driverId,
  })
  const rideId3 = ride3.json.rideId
  await driverApi.call('/api/rides', 'PATCH', { id: rideId3, action: 'acceptDirect' })
  await sleep(8000) // give an (incorrect) push time to arrive
  const riderNots3 = await shownNotifications(riderPage)
  const noNewAccept = !riderNots3.some(
    (n) => (n.title === 'Your Ride Offer Has Been Accepted!' || n.title === 'Your Charter Was Accepted!') && n.body.includes('₦500')
  )
  check('muted rider gets no acceptance push (settings respected)', noNewAccept)
  await riderApi.call('/api/push/settings', 'PUT', { pushAcceptance: true })
  await payRide(riderApi, rideId3)
  await driverApi.call('/api/rides', 'PATCH', { id: rideId3, action: 'start' })
  await driverApi.call('/api/rides', 'PATCH', { id: rideId3, action: 'complete' })

  // ===== 8b. counter-offer acceptance -> DRIVER notified =====
  const rideB = await riderApi.call('/api/rides', 'POST', {
    fromLabel: 'Main Gate',
    toLabel: 'Chapel',
    fromPos: { lat: 7.7525, lng: 4.4355 },
    toPos: { lat: 7.755, lng: 4.437 },
    fare: 500,
    tripType: 'charter',
  })
  const rideIdB = rideB.json.rideId
  const offerB = await driverApi.call('/api/rides/offers', 'POST', {
    rideId: rideIdB,
    price: 550,
  })
  check('driver counter-offer sent', offerB.status === 200)
  const accB = await riderApi.call('/api/rides', 'PATCH', {
    id: rideIdB,
    action: 'accept',
    driverId,
  })
  check('rider accepted the counter-offer', accB.status === 200)
  await payRide(riderApi, rideIdB)
  const drvNotif = await waitNotification(driverPage, 'Your Offer Was Accepted!')
  check(
    'driver receives counter-offer acceptance push',
    !!drvNotif,
    drvNotif ? `"${drvNotif.body}"` : 'not received within 30s'
  )
  check(
    'counter-acceptance notification carries price and route',
    !!drvNotif && drvNotif.body.includes('₦550') && drvNotif.body.includes('Main Gate') && drvNotif.body.includes('Chapel'),
    drvNotif ? drvNotif.body : ''
  )
  await driverApi.call('/api/rides', 'PATCH', { id: rideIdB, action: 'start' })
  await driverApi.call('/api/rides', 'PATCH', { id: rideIdB, action: 'complete' })

  // ===== 9. expired subscription pruning (real 410 from a push URL) =====
  await driverApi.call('/api/push/subscribe', 'POST', {
    subscription: {
      endpoint: 'https://httpbin.org/status/410',
      keys: {
        // a REAL P-256 keypair (valid on-curve point) so web-push performs
        // the actual delivery and receives the genuine 410 from the endpoint
        p256dh:
          'BPyIFUD0TZDwqb81Gu17Piv1bbQwqtwW7D7YNncvTJisjvzN5htrFeWHCX8IBsqRYGktghpPbJrpBEWLqUuNPKQ',
        auth: 'AaxUuzCn2iDt5So_OTo2og',
      },
    },
    platform: 'e2e-fake-expired',
  })
  const ride4 = await riderApi.call('/api/rides', 'POST', {
    fromLabel: 'Chapel',
    toLabel: 'Library',
    fromPos: { lat: 7.7525, lng: 4.4355 },
    toPos: { lat: 7.755, lng: 4.437 },
    fare: 700,
    tripType: 'charter',
    targetedDriverId: driverId,
  })
  const rideId4 = ride4.json.rideId
  await waitNotification(driverPage, 'New Charter Request', 20000)
  await driverApi.call('/api/rides', 'PATCH', { id: rideId4, action: 'acceptDirect' })
  await payRide(riderApi, rideId4)
  await driverApi.call('/api/rides', 'PATCH', { id: rideId4, action: 'start' })
  await driverApi.call('/api/rides', 'PATCH', { id: rideId4, action: 'complete' })
  const dsettings3 = await driverApi.call('/api/push/settings')
  check(
    'expired (410) subscription pruned, real devices kept',
    dsettings3.json?.devices === 2,
    `devices=${dsettings3.json?.devices} (was 3 with the fake)`
  )

  // ===== 10. permission denied context (incognito-style is fine here — no
  // subscription is expected at all) =====
  const plainBrowser = await chromium.launch({ headless: true })
  const deniedCtx = await plainBrowser.newContext() // NO permissions granted
  const deniedPage = await deniedCtx.newPage()
  await signIn(deniedPage, 'E2E Rider', '2222', 'Sign in — I need rides')
  await openNotifPanel(deniedPage)
  await deniedPage.getByRole('button', { name: 'Enable Notifications' }).click()
  await sleep(1500)
  const deniedState = await deniedPage.evaluate(() => Notification.permission)
  const blockedShown = await deniedPage
    .locator('text=/Blocked in this browser|Not enabled on this device/')
    .count()
  check(
    'permission denied -> no crash, honest status shown',
    deniedState === 'denied' && blockedShown > 0,
    `permission=${deniedState}, panel shows blocked hint=${blockedShown > 0}`
  )
  const deniedSettings = await riderApi.call('/api/push/settings')
  check(
    'denied attempt created no subscription',
    deniedSettings.json?.devices === 1,
    `devices=${deniedSettings.json?.devices}`
  )
  await deniedCtx.close()
  await plainBrowser.close().catch(() => undefined)
} catch (err) {
  console.error('E2E aborted:', err?.stack || err)
} finally {
  console.log(results.join('\n'))
  console.log(`\n===== ${pass} passed, ${fail} failed =====`)
  await driverCtx.close().catch(() => undefined)
  await riderCtx.close().catch(() => undefined)
  process.exit(fail ? 1 : 0)
}
