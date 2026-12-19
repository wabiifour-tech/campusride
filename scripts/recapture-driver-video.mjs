// Standalone re-record of the DRIVER workflow video (full charter lifecycle,
// background rider 2 books via UI).
import pw from '/home/z/.npm-global/lib/node_modules/playwright/index.js'

const BASE = 'http://localhost:3000'
const VIDEOS = '/home/z/my-project/download'
const log = (...a) => console.log('[recap-d]', ...a)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }
const buttons = (p) => p.evaluate(() => Array.from(document.querySelectorAll('button')).map((e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 45)).filter(Boolean))

const b = await pw.chromium.launch()
const newCtx = (record = false) => b.newContext({
  ...PHONE,
  ...(record ? { recordVideo: { dir: VIDEOS, size: { width: 390, height: 844 } } } : {}),
})
async function riderSignin(p, matric = 'RUN/CSC/25/12346', pin = '2408') {
  await p.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  await wait(1500)
  await p.getByRole('button', { name: 'Sign in', exact: true }).first().click()
  await p.getByPlaceholder('Your matriculation number').fill(matric)
  await p.getByPlaceholder('Your PIN').fill(pin)
  await p.getByRole('button', { name: 'Sign in — I need rides', exact: true }).click()
  await wait(3000)
  // completed-trip receipt is shown inline — finish it to reveal the booking form
  const doneBtn = p.getByRole('button', { name: /Done — book another ride/i }).first()
  if (await doneBtn.count()) { await doneBtn.click(); await wait(1500); log('receipt dismissed') }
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

// 0) cancel any hanging request from prior runs
try {
  const c = await newCtx(); const p = await c.newPage()
  await riderSignin(p)
  for (const name of ['Cancel request', 'Cancel trip (seats refunded)']) {
    const btn = p.getByRole('button', { name, exact: true })
    if (await btn.count()) { await btn.click(); await wait(2000); log('hanging trip cancelled:', name); break }
  }
  await c.close()
} catch (e) { log('cleanup error:', String(e).slice(0, 120)) }

const dc = await newCtx(true)
const dp = await dc.newPage()
const rc = await newCtx(); const rp = await rc.newPage()
await riderSignin(rp)
log('bg rider ready')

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
log('driver online')

await rp.getByRole('button', { name: 'Charter', exact: true }).click()
await wait(1000)
await setRoute(rp, 'Main Gate', 'University Library')
await rp.getByRole('button', { name: /Request charter/i }).click()
await wait(2500)
log('bg rider 2 requested charter')

let accepted = false
for (let i = 0; i < 6; i++) {
  const acc = dp.getByRole('button', { name: /Accept ₦\d+|Send offer ₦\d+|Offer ₦\d+/ }).first()
  if (await acc.count()) { await acc.click(); accepted = true; log('driver accepted'); break }
  if (i === 2) { await dp.reload({ waitUntil: 'domcontentloaded' }); await wait(2500) }
  await wait(3000)
}
if (!accepted) log('WARN no accept:', (await buttons(dp)).join(' | '))
await wait(2500)

let racc = false
for (let i = 0; i < 5; i++) {
  const btn = rp.getByRole('button', { name: 'Accept', exact: true }).first()
  if (await btn.count()) { await btn.click(); racc = true; log('rider offer accepted'); break }
  await wait(3000)
}
let paid = false
for (let i = 0; i < 5; i++) {
  const pay = rp.getByRole('button', { name: /Pay ₦\d+ now/ }).first()
  if (await pay.count()) { await pay.click(); paid = true; await wait(4500); log('rider paid'); break }
  await wait(3000)
}

for (let i = 0; i < 4; i++) {
  const start = dp.getByRole('button', { name: 'Start trip', exact: true })
  if (await start.count()) { await start.click(); log('driver started'); break }
  await wait(2500)
}
await wait(2800)
for (let i = 0; i < 4; i++) {
  const done = dp.getByRole('button', { name: 'Complete trip', exact: true })
  if (await done.count()) { await done.click(); log('driver completed'); break }
  await wait(2500)
}
await wait(3200)

await dc.close() // flush driver video
await rc.close()
await b.close()
log('DRIVER VIDEO REDONE')
