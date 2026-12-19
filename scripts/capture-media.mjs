// CampusRide submission media capture — REAL app, REAL accounts, REAL journeys.
//
// Phase S: screenshots for the presentation slides
// Phase R: rider workflow screen recording (charter journey, complete)
// Phase D: driver workflow screen recording (charter journey, complete)
//
// All data is created through the actual UI of the running app on
// localhost:3000. Nothing is mocked or fabricated.
import pw from '/home/z/.npm-global/lib/node_modules/playwright/index.js'
import fs from 'fs'

const BASE = 'http://localhost:3000'
const SHOTS = '/home/z/my-project/download/slides/shots'
const VIDEOS = '/home/z/my-project/download'
const OWNER_CODE = 'e9c238846343b3c4b704666cec48fa33ce643b9c5963899a'

const b = await pw.chromium.launch()
const log = (...a) => console.log('[capture]', ...a)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const buttons = (p) => p.evaluate(() => Array.from(document.querySelectorAll('button')).map((e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 45)).filter(Boolean))

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }

async function newCtx(record = false) {
  return b.newContext({
    ...PHONE,
    ...(record ? { recordVideo: { dir: VIDEOS, size: { width: 390, height: 844 } } } : {}),
  })
}
async function riderSignin(p) {
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(1500)
  await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await p.getByPlaceholder('Your matriculation number').fill('RUN/CSC/25/12345')
  await p.getByPlaceholder('Your PIN').fill('2408')
  await p.getByRole('button', { name: 'Sign in — I need rides', exact: true }).click()
  await wait(3000)
}
async function driverSignin(p) {
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(1500)
  await p.getByRole('button', { name: 'Driver', exact: true }).click()
  await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await p.getByPlaceholder('Your name').first().fill('Demo Driver')
  await p.getByPlaceholder(/PIN/).fill('2408')
  await p.getByRole('button', { name: 'Sign in — I drive on campus', exact: true }).click()
  await wait(3000)
}
async function adminSignin(p) {
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(1500)
  await p.getByRole('button', { name: 'Transport staff', exact: true }).click()
  await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await p.getByPlaceholder('Your name').first().fill('Demo Admin')
  await p.getByPlaceholder(/PIN|Password/).fill('1357')
  await p.getByRole('button', { name: 'Sign in — transport staff', exact: true }).click()
  await wait(3000)
}
async function setRoute(p, from, to) {
  await p.locator('button[aria-haspopup="listbox"]').nth(0).click()
  await wait(500)
  await p.getByPlaceholder(/Search .* campus locations/).fill(from)
  await p.getByRole('option', { name: new RegExp(from) }).first().click()
  await wait(700)
  await p.locator('button[aria-haspopup="listbox"]').nth(1).click()
  await wait(500)
  await p.getByPlaceholder(/Search .* campus locations/).fill(to)
  await p.getByRole('option', { name: new RegExp(to) }).first().click()
  await wait(700)
}
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png` })

// ════════════════ PHASE S — SCREENSHOTS ════════════════
try {
  // 1. clean up the hanging shared trip from dry runs: driver cancels it
  {
    const c = await newCtx(); const p = await c.newPage()
    await driverSignin(p)
    const cancel = p.getByRole('button', { name: 'Cancel trip (seats refunded)', exact: true })
    if (await cancel.count()) { await cancel.click(); await wait(2000); log('hanging trip cancelled') }
    else log('no hanging trip')
    await shot(p, 'driver-idle')
    await c.close()
  }

  // 2. logged-out home (light + dark + how-it-works)
  {
    const c = await newCtx(); const p = await c.newPage()
    await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
    await wait(2200)
    await shot(p, 'home-light')
    // install guide modal
    await p.getByRole('button', { name: 'Show me how' }).click()
    await wait(1200)
    await shot(p, 'install-guide')
    await p.keyboard.press('Escape')
    await p.getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => {})
    await wait(800)
    // dark mode
    await p.getByRole('button', { name: 'Toggle theme' }).click()
    await wait(1200)
    await shot(p, 'home-dark')
    await c.close()
  }

  // 3. signup form (rider tab)
  {
    const c = await newCtx(); const p = await c.newPage()
    await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
    await wait(1800)
    await shot(p, 'signup-rider')
    await c.close()
  }

  // 4. rider booking UI: shared tab, picker, charter tab
  {
    const c = await newCtx(); const p = await c.newPage()
    await riderSignin(p)
    await shot(p, 'rider-booking-shared')
    // picker open (searchable 81-location directory)
    await p.locator('button[aria-haspopup="listbox"]').nth(1).click()
    await wait(900)
    await p.getByPlaceholder(/Search .* campus locations/).fill('Hostel')
    await wait(900)
    await shot(p, 'destination-picker')
    await p.keyboard.press('Escape')
    await p.getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => {})
    await wait(600)
    // charter tab with vehicle fares
    await p.getByRole('button', { name: 'Charter', exact: true }).click()
    await wait(1000)
    await shot(p, 'rider-charter')
    await c.close()
  }

  // 5. rider notifications panel
  {
    const c = await newCtx(); const p = await c.newPage()
    await riderSignin(p)
    await p.getByRole('button', { name: 'Notifications' }).click()
    await wait(1200)
    await shot(p, 'notifications')
    await p.getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => {})
    await c.close()
  }

  // 6. admin dashboard + monitoring
  {
    const c = await newCtx(); const p = await c.newPage()
    await adminSignin(p)
    await wait(1500)
    await shot(p, 'admin-overview')
    const mon = p.getByRole('button', { name: 'Monitoring', exact: true })
    if (await mon.count()) {
      await mon.click(); await wait(1800)
      await shot(p, 'admin-monitoring')
    }
    // owner console (claim with the bootstrap-generated owner code)
    const oc = p.getByRole('button', { name: 'Owner & Developer Console' })
    if (await oc.count()) {
      await oc.click(); await wait(1200)
      const codeInput = p.getByPlaceholder('Owner code')
      if (await codeInput.count()) {
        await codeInput.fill(OWNER_CODE)
        await p.getByRole('button', { name: /Claim|Unlock|Continue|Submit|Enter/i }).first().click()
        await wait(2500)
      }
      await shot(p, 'owner-console')
    }
    await c.close()
  }
  log('PHASE S done:', fs.readdirSync(SHOTS).join(', '))
} catch (e) { log('PHASE S error:', String(e).slice(0, 200)) }

// ════════════════ PHASE R — RIDER VIDEO ════════════════
try {
  const rc = await newCtx(true)
  const rp = await rc.newPage()
  const dc = await newCtx() // background driver (not recorded)
  const dp = await dc.newPage()
  await driverSignin(dp)
  const online = dp.getByRole('button', { name: 'Go online', exact: true })
  if (await online.count()) await online.click()
  await wait(1500)
  log('rider video: background driver online')

  // rider journey — recorded
  await rp.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(2600) // hero
  await rp.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await wait(900)
  await rp.getByPlaceholder('Your matriculation number').fill('RUN/CSC/25/12345')
  await rp.getByPlaceholder('Your PIN').fill('2408')
  await wait(700)
  await rp.getByRole('button', { name: 'Sign in — I need rides', exact: true }).click()
  await wait(2600)
  await shot(rp, 'vid-r-signin')

  // shared booking UI briefly (destination picker + fixed fare)
  await rp.locator('button[aria-haspopup="listbox"]').nth(0).click()
  await wait(800)
  await rp.getByPlaceholder(/Search .* campus locations/).fill('Main Gate')
  await wait(700)
  await rp.getByRole('option', { name: /Main Gate/ }).first().click()
  await wait(900)
  await rp.locator('button[aria-haspopup="listbox"]').nth(1).click()
  await wait(800)
  await rp.getByPlaceholder(/Search .* campus locations/).fill('University Library')
  await wait(700)
  await rp.getByRole('option', { name: /University Library/ }).first().click()
  await wait(1000)
  await shot(rp, 'vid-r-shared-route')

  // switch to charter and book the whole vehicle
  await rp.getByRole('button', { name: 'Charter', exact: true }).click()
  await wait(1200)
  const keke = rp.locator('label, button, div').filter({ hasText: /^Keke/ }).first()
  if (await keke.count()) await keke.click().catch(() => {})
  await wait(900)
  await shot(rp, 'vid-r-charter')
  await rp.getByRole('button', { name: /Request charter/i }).click()
  await wait(2800)
  await shot(rp, 'vid-r-open')
  log('rider video: charter requested')

  // background driver accepts
  await wait(1500)
  const acc = dp.getByRole('button', { name: /Accept ₦\d+/ }).first()
  if (await acc.count()) {
    await acc.click()
    log('rider video: bg driver accepted')
  } else log('rider video: no accept button yet:', (await buttons(dp)).join(' | '))
  await wait(3200)
  await shot(rp, 'vid-r-assigned')

  // rider pays
  const pay = rp.getByRole('button', { name: /Pay ₦\d+ now/ }).first()
  if (await pay.count()) {
    await pay.click()
    await wait(4500)
  }
  await shot(rp, 'vid-r-paid')
  log('rider video: paid')

  // background driver starts
  await wait(1200)
  const start = dp.getByRole('button', { name: 'Start trip', exact: true })
  if (await start.count()) {
    await start.click()
    log('rider video: bg driver started')
  }
  await wait(3200)
  await shot(rp, 'vid-r-inprogress')

  // notifications panel
  await rp.getByRole('button', { name: 'Notifications' }).click()
  await wait(1400)
  await shot(rp, 'vid-r-notifications')
  await rp.getByRole('button', { name: 'Close', exact: true }).last().click().catch(() => {})
  await wait(800)

  // background driver completes
  const done = dp.getByRole('button', { name: 'Complete trip', exact: true })
  if (await done.count()) {
    await done.click()
    log('rider video: bg driver completed')
  }
  await wait(3500)
  await shot(rp, 'vid-r-completed')
  await wait(2500)

  await rc.close() // flush rider video
  await dc.close()
  log('PHASE R done')
} catch (e) { log('PHASE R error:', String(e).slice(0, 300)) }

// ════════════════ PHASE D — DRIVER VIDEO ════════════════
try {
  const dc = await newCtx(true)
  const dp = await dc.newPage()
  const rc = await newCtx() // background rider (not recorded)
  const rp = await rc.newPage()
  await riderSignin(rp)
  log('driver video: bg rider ready')

  // driver signs in — recorded
  await dp.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(2400)
  await dp.getByRole('button', { name: 'Driver', exact: true }).click()
  await wait(900)
  await dp.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await wait(800)
  await dp.getByPlaceholder('Your name').first().fill('Demo Driver')
  await dp.getByPlaceholder(/PIN/).fill('2408')
  await wait(600)
  await dp.getByRole('button', { name: 'Sign in — I drive on campus', exact: true }).click()
  await wait(2600)
  await shot(dp, 'vid-d-signin')

  // go online
  const online = dp.getByRole('button', { name: 'Go online', exact: true })
  if (await online.count()) {
    await online.click()
    await wait(2500)
  }
  await shot(dp, 'vid-d-online')
  log('driver video: online')

  // background rider books a charter
  await rp.getByRole('button', { name: 'Charter', exact: true }).click()
  await wait(1000)
  await setRoute(rp, 'Main Gate', 'University Library')
  await rp.getByRole('button', { name: /Request charter/i }).click()
  await wait(2500)
  log('driver video: bg rider requested charter')

  // request appears via SSE
  await wait(2500)
  await shot(dp, 'vid-d-request')

  // accept
  const acc = dp.getByRole('button', { name: /Accept ₦\d+/ }).first()
  if (await acc.count()) {
    await acc.click()
    await wait(2500)
  }
  await shot(dp, 'vid-d-accepted')
  log('driver video: accepted')

  // bg rider pays
  const pay = rp.getByRole('button', { name: /Pay ₦\d+ now/ }).first()
  if (await pay.count()) {
    await pay.click()
    await wait(4500)
  }
  log('driver video: bg rider paid')

  // start trip
  await wait(1200)
  const start = dp.getByRole('button', { name: 'Start trip', exact: true })
  if (await start.count()) {
    await start.click()
    await wait(2800)
  }
  await shot(dp, 'vid-d-started')
  log('driver video: started')

  // complete trip
  const done2 = dp.getByRole('button', { name: 'Complete trip', exact: true })
  if (await done2.count()) {
    await done2.click()
    await wait(3200)
  }
  await shot(dp, 'vid-d-completed')
  log('driver video: completed')

  await wait(2500)
  await dc.close() // flush driver video
  await rc.close()
  log('PHASE D done')
} catch (e) { log('PHASE D error:', String(e).slice(0, 300)) }

await b.close()
log('ALL DONE')
