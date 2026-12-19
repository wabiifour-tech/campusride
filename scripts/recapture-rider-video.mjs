// Rider workflow video v2 — paced so every lifecycle stage is visible.
// Waits for the UI to show each state (poll text), not just fixed sleeps.
import pw from '/home/z/.npm-global/lib/node_modules/playwright/index.js'

const BASE = 'http://localhost:3000'
const VIDEOS = '/home/z/my-project/download'
const log = (...a) => console.log('[rider-v2]', ...a)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
const bodyText = (p) => p.evaluate(() => document.body.innerText.replace(/\s+/g, ' '))
const buttons = (p) => p.evaluate(() => Array.from(document.querySelectorAll('button')).map((e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 45)).filter(Boolean))

const b = await pw.chromium.launch()
const newCtx = (record = false) => b.newContext({
  ...PHONE,
  ...(record ? { recordVideo: { dir: VIDEOS, size: { width: 390, height: 844 } } } : {}),
})

async function riderSignin(p) {
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(2000)
  await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await p.getByPlaceholder('Your matriculation number').fill('RUN/CSC/25/12345')
  await p.getByPlaceholder('Your PIN').fill('2408')
  await p.getByRole('button', { name: 'Sign in — I need rides', exact: true }).click()
  await wait(3000)
  const doneBtn = p.getByRole('button', { name: /Done — book another ride/i }).first()
  if (await doneBtn.count()) { await doneBtn.click(); await wait(1500) }
  const cancel = p.getByRole('button', { name: 'Cancel request', exact: true })
  if (await cancel.count()) { await cancel.click(); await wait(2000); log('hanging request cancelled') }
}

// poll until body text matches regex (max ms)
async function waitForText(p, re, ms = 20000) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (re.test(await bodyText(p))) return true
    await wait(700)
  }
  return false
}

// ── cleanup: cancel hanging ride first (unrecorded) ──
{
  const cc = await newCtx(); const cp = await cc.newPage()
  await riderSignin(cp)
  await cc.close()
}

const rc = await newCtx(true)
const rp = await rc.newPage()
const dc = await newCtx(); const dp = await dc.newPage()

// driver signs in first (unrecorded), online
await dp.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
await wait(1500)
await dp.getByRole('button', { name: 'Driver', exact: true }).click()
await dp.getByRole('button', { name: 'Sign in', exact: true }).first().click()
await dp.getByPlaceholder('Your name').first().fill('Demo Driver')
await dp.getByPlaceholder(/PIN/).fill('2408')
await dp.getByRole('button', { name: 'Sign in — I drive on campus', exact: true }).click()
await wait(2500)
const online = dp.getByRole('button', { name: 'Go online', exact: true })
if (await online.count()) { await online.click(); await wait(1500) }
log('bg driver online')

// recorded journey
await riderSignin(rp)
await wait(1200)

// pick route
await rp.locator('button[aria-haspopup="listbox"]').nth(0).click()
await wait(900)
await rp.getByPlaceholder(/Search .* campus locations/).fill('Main Gate')
await wait(800)
await rp.getByRole('option', { name: /Main Gate/ }).first().click()
await wait(1000)
await rp.locator('button[aria-haspopup="listbox"]').nth(1).click()
await wait(900)
await rp.getByPlaceholder(/Search .* campus locations/).fill('University Library')
await wait(800)
await rp.getByRole('option', { name: /University Library/ }).first().click()
await wait(1200)

// switch to Charter and request
await rp.getByRole('button', { name: 'Charter', exact: true }).click()
await wait(1500)
await rp.getByRole('button', { name: /Request charter/i }).click()
await wait(2500)
log('charter requested')

// driver accepts (poll — reload the driver panel each round so state is fresh)
let accepted = false
for (let i = 0; i < 8; i++) {
  if (i > 0) { await dp.reload({ waitUntil: 'domcontentloaded' }); await wait(2200) }
  const acc = dp.getByRole('button', { name: /Accept ₦\d+/ }).first()
  if (await acc.count()) { await acc.click(); accepted = true; log('driver accepted (round', i, ')'); break }
}
// rider sees the driver's offer → accept (poll UI)
if (!(await waitForText(rp, /Accept ₦450|Demo Driver|Accept/, 25000))) log('WARN offer not visible:', (await buttons(rp)).join(' | '))
{
  const btn = rp.getByRole('button', { name: 'Accept', exact: true }).first()
  if (await btn.count()) { await btn.click(); log('rider accepted offer') }
}
await wait(2500)

// pay (poll)
{
  let paid = false
  for (let i = 0; i < 5; i++) {
    const pay = rp.getByRole('button', { name: /Pay ₦\d+ now/ }).first()
    if (await pay.count()) { await pay.click(); paid = true; log('rider paid'); break }
    await wait(2000)
  }
  if (!paid) log('WARN no pay button')
}
// wait for "confirmed — paid"
await waitForText(rp, /confirmed — paid|paid/i, 15000)
await wait(3500)

// driver starts
for (let i = 0; i < 5; i++) {
  const start = dp.getByRole('button', { name: 'Start trip', exact: true })
  if (await start.count()) { await start.click(); log('driver started'); break }
  await wait(2000)
}
// rider sees trip in progress
await waitForText(rp, /in progress|on the way|started/i, 15000)
await wait(3500)

// driver completes
for (let i = 0; i < 5; i++) {
  const done = dp.getByRole('button', { name: 'Complete trip', exact: true })
  if (await done.count()) { await done.click(); log('driver completed'); break }
  await wait(2000)
}
// rider sees receipt
await waitForText(rp, /completed|receipt|Done — book another ride/i, 15000)
await wait(4000)

await rc.close() // flush rider video
await dc.close()
await b.close()
log('RIDER VIDEO v2 DONE')
