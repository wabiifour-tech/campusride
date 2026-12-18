// Re-capture: remaining screenshots + both full-lifecycle videos (fixed).
import pw from '/home/z/.npm-global/lib/node_modules/playwright/index.js'
import fs from 'fs'

const BASE = 'http://localhost:3000'
const SHOTS = '/home/z/my-project/download/slides/shots'
const VIDEOS = '/home/z/my-project/download'
const OWNER_CODE = 'e9c238846343b3c4b704666cec48fa33ce643b9c5963899a'

const b = await pw.chromium.launch()
const log = (...a) => console.log('[cap2]', ...a)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
const buttons = (p) => p.evaluate(() => Array.from(document.querySelectorAll('button')).map((e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 45)).filter(Boolean))

async function newCtx(record = false) {
  return b.newContext({ ...PHONE, ...(record ? { recordVideo: { dir: VIDEOS, size: { width: 390, height: 844 } } } : {}) })
}
async function riderSignin(p, matric = 'RUN/CSC/25/12345', pin = '2408') {
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(1500)
  await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await p.getByPlaceholder('Your matriculation number').fill(matric)
  await p.getByPlaceholder('Your PIN').fill(pin)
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
async function closeDialog(p) {
  const dlg = p.locator('[role="dialog"]')
  if (await dlg.count()) {
    await dlg.getByRole('button', { name: 'Close', exact: true }).first().click().catch(() => {})
    await wait(700)
  }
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

// ── 0) clean up the hanging open charter (rider cancels) ──
try {
  const c = await newCtx(); const p = await c.newPage()
  await riderSignin(p)
  const cancel = p.getByRole('button', { name: 'Cancel request', exact: true })
  if (await cancel.count()) { await cancel.click(); await wait(2000); log('hanging charter cancelled') }
  else log('no hanging request:', (await buttons(p)).join(' | '))
  await c.close()
} catch (e) { log('cleanup error:', String(e).slice(0, 150)) }

// ── 1) remaining screenshots ──
try {
  { // home dark + signup form
    const c = await newCtx(); const p = await c.newPage()
    await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
    await wait(2200)
    await p.getByRole('button', { name: 'Toggle theme' }).click()
    await wait(1300)
    await shot(p, 'home-dark')
    await p.getByRole('button', { name: 'Toggle theme' }).click()
    await wait(1000)
    await shot(p, 'signup-rider')
    await c.close()
    log('shot: home-dark, signup-rider')
  }
  { // rider booking shared + picker + charter
    const c = await newCtx(); const p = await c.newPage()
    await riderSignin(p)
    await shot(p, 'rider-booking-shared')
    await p.locator('button[aria-haspopup="listbox"]').nth(1).click()
    await wait(900)
    await p.getByPlaceholder(/Search .* campus locations/).fill('Hostel')
    await wait(900)
    await shot(p, 'destination-picker')
    await closeDialog(p)
    await p.getByRole('button', { name: 'Charter', exact: true }).click()
    await wait(1100)
    await shot(p, 'rider-charter')
    await c.close()
    log('shot: rider-booking-shared, destination-picker, rider-charter')
  }
  { // notifications
    const c = await newCtx(); const p = await c.newPage()
    await riderSignin(p)
    await p.getByRole('button', { name: 'Notifications' }).click()
    await wait(1300)
    await shot(p, 'notifications')
    await closeDialog(p)
    await c.close()
    log('shot: notifications')
  }
  { // admin dashboard + monitoring + owner console
    const c = await newCtx(); const p = await c.newPage()
    await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
    await wait(1500)
    await p.getByRole('button', { name: 'Transport staff', exact: true }).click()
    await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
    await p.getByPlaceholder('Your name').first().fill('Demo Admin')
    await p.getByPlaceholder(/PIN|Password/).fill('1357')
    await p.getByRole('button', { name: 'Sign in — transport staff', exact: true }).click()
    await wait(3000)
    await shot(p, 'admin-overview')
    const mon = p.getByRole('button', { name: 'Monitoring', exact: true })
    if (await mon.count()) { await mon.click(); await wait(2000); await shot(p, 'admin-monitoring') }
    const oc = p.getByRole('button', { name: 'Owner & Developer Console' })
    if (await oc.count()) {
      await oc.click(); await wait(1200)
      const codeInput = p.getByPlaceholder('Owner code')
      if (await codeInput.count()) {
        await codeInput.fill(OWNER_CODE)
        await p.getByRole('button', { name: /Claim|Unlock|Continue|Submit|Enter/i }).first().click()
        await wait(3000)
      }
      await shot(p, 'owner-console')
    }
    await c.close()
    log('shot: admin/owner done')
  }
} catch (e) { log('screenshots error:', String(e).slice(0, 250)) }

// ── 2) RIDER VIDEO (full charter lifecycle, incl. offer accept) ──
try {
  const rc = await newCtx(true)
  const rp = await rc.newPage()
  const dc = await newCtx(); const dp = await dc.newPage()
  await driverSignin(dp)
  const online = dp.getByRole('button', { name: 'Go online', exact: true })
  if (await online.count()) await online.click()
  await wait(1500)

  await rp.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(2600)
  await rp.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await wait(900)
  await rp.getByPlaceholder('Your matriculation number').fill('RUN/CSC/25/12345')
  await rp.getByPlaceholder('Your PIN').fill('2408')
  await wait(700)
  await rp.getByRole('button', { name: 'Sign in — I need rides', exact: true }).click()
  await wait(2600)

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

  await rp.getByRole('button', { name: 'Charter', exact: true }).click()
  await wait(1300)
  await rp.getByRole('button', { name: /Request charter/i }).click()
  await wait(2800)
  log('rider: charter requested')

  await wait(1200)
  const acc = dp.getByRole('button', { name: /Accept ₦\d+/ }).first()
  if (await acc.count()) await acc.click()
  else log('rider: no accept button:', (await buttons(dp)).join(' | '))
  await wait(3000)

  // rider accepts the driver's offer
  const racc = rp.getByRole('button', { name: 'Accept', exact: true }).first()
  if (await racc.count()) {
    await racc.click()
    await wait(2500)
    log('rider: offer accepted')
  } else log('rider: no Accept button:', (await buttons(rp)).join(' | '))

  const pay = rp.getByRole('button', { name: /Pay ₦\d+ now/ }).first()
  if (await pay.count()) {
    await pay.click()
    await wait(4500)
    log('rider: paid')
  } else log('rider: no pay button:', (await buttons(rp)).join(' | '))

  await wait(1500)
  const start = dp.getByRole('button', { name: 'Start trip', exact: true })
  if (await start.count()) {
    await start.click()
    await wait(3000)
    log('rider: bg driver started')
  } else log('rider: no start button:', (await buttons(dp)).join(' | '))

  const done = dp.getByRole('button', { name: 'Complete trip', exact: true })
  if (await done.count()) {
    await done.click()
    await wait(3500)
    log('rider: bg driver completed')
  } else log('rider: no complete button:', (await buttons(dp)).join(' | '))
  await wait(2200)

  await rc.close(); await dc.close()
  log('RIDER VIDEO done')
} catch (e) { log('rider video error:', String(e).slice(0, 300)) }

// ── 3) DRIVER VIDEO (fresh rider 2 books in background) ──
try {
  // create rider 2 first (real signup through UI)
  {
    const c = await newCtx(); const p = await c.newPage()
    await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
    await wait(1500)
    await p.getByPlaceholder('Your full name').fill('Demo Rider Two')
    await p.getByPlaceholder('Your matriculation number').fill('RUN/CSC/25/12346')
    await p.getByPlaceholder('Create a PIN (minimum 4 characters)').fill('2408')
    await p.getByRole('button', { name: 'Create account — I need rides', exact: true }).click()
    await wait(3000)
    await c.close()
    log('rider two created')
  }

  const dc = await newCtx(true)
  const dp = await dc.newPage()
  const rc = await newCtx(); const rp = await rc.newPage()
  await riderSignin(rp, 'RUN/CSC/25/12346')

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

  const online = dp.getByRole('button', { name: 'Go online', exact: true })
  if (await online.count()) { await online.click(); await wait(2500) }
  log('driver: online')

  // bg rider 2 books charter
  await rp.getByRole('button', { name: 'Charter', exact: true }).click()
  await wait(1000)
  await setRoute(rp, 'Main Gate', 'University Library')
  await rp.getByRole('button', { name: /Request charter/i }).click()
  await wait(2500)
  log('driver: bg rider 2 requested charter')

  await wait(2200)
  const acc = dp.getByRole('button', { name: /Accept ₦\d+/ }).first()
  if (await acc.count()) { await acc.click(); await wait(2500); log('driver: accepted') }
  else log('driver: no accept:', (await buttons(dp)).join(' | '))

  const racc = rp.getByRole('button', { name: 'Accept', exact: true }).first()
  if (await racc.count()) { await racc.click(); await wait(2500) }
  const pay = rp.getByRole('button', { name: /Pay ₦\d+ now/ }).first()
  if (await pay.count()) { await pay.click(); await wait(4500); log('driver: bg rider 2 paid') }

  await wait(1200)
  const start = dp.getByRole('button', { name: 'Start trip', exact: true })
  if (await start.count()) { await start.click(); await wait(2800); log('driver: started') }
  else log('driver: no start:', (await buttons(dp)).join(' | '))

  const done = dp.getByRole('button', { name: 'Complete trip', exact: true })
  if (await done.count()) { await done.click(); await wait(3200); log('driver: completed') }
  else log('driver: no complete:', (await buttons(dp)).join(' | '))

  await wait(2200)
  await dc.close(); await rc.close()
  log('DRIVER VIDEO done')
} catch (e) { log('driver video error:', String(e).slice(0, 300)) }

await b.close()
log('ALL DONE')
