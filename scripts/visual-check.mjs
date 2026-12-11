// Visual check: rider booking (shared/charter), rider seat card, driver trip
// panel with join requests — 390px mobile viewport screenshots.
import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const TS = Date.now().toString().slice(-6)
const PIN = '4321'
const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'

const call = async (jar, path, method = 'GET', body) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', ...(jar.c ? { cookie: jar.c } : {}), ...(jar.t ? { authorization: `Bearer ${jar.t}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const sc = res.headers.getSetCookie?.() ?? []
  if (sc.length) jar.c = sc.map((x) => x.split(';')[0]).join('; ')
  let j = null
  try { j = await res.json() } catch {}
  if (j?.token) { jar.t = j.token }
  return { status: res.status, json: j }
}
const jar = () => ({ c: '', t: '' })

const admin = jar()
await call(admin, '/api/auth/login', 'POST', { name: `Vis Adm ${TS}`, pin: PIN, mode: 'signup', staffId: `RUN/DRIVE/${TS.slice(-4)}` })
const drv = jar()
await call(drv, '/api/auth/login', 'POST', { name: `Vis Drv ${TS}`, pin: PIN, mode: 'signup' })
await call(drv, '/api/drivers', 'POST', { vehicle: 'Keke', plate: `VIS-${TS.slice(-3)}`, vehicleModel: 'Bajaj', vehicleColour: 'Yellow', bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Vis Driver' })
{
  const st = (await call(admin, '/api/state')).json
  for (const d of Object.values(st.allDrivers || {})) {
    if (!d.approved) await call(admin, '/api/admin/drivers', 'PATCH', { driverId: d.id, approved: true })
  }
  await call(drv, '/api/drivers', 'PATCH', { isOnline: true })
}
const rider1 = jar(), rider2 = jar(), rider3 = jar()
await call(rider1, '/api/auth/login', 'POST', { name: `Vis R1 ${TS}`, pin: PIN, mode: 'signup' })
await call(rider2, '/api/auth/login', 'POST', { name: `Vis R2 ${TS}`, pin: PIN, mode: 'signup' })
await call(rider3, '/api/auth/login', 'POST', { name: `Vis R3 ${TS}`, pin: PIN, mode: 'signup' })
const drvId = (await call(drv, '/api/state')).json.me.id

// trip: rider1 charter? no — shared via targeted direct; rider2 joins
const LM = await fetch(BASE + '/api/landmarks').then((r) => r.json())
const lm = (n) => LM.find((l) => l.name === n)
let r = await call(rider1, '/api/rides', 'POST', {
  fromLabel: 'Main Gate', toLabel: 'Library',
  fromPos: { lat: lm('Main Gate').lat, lng: lm('Main Gate').lng },
  toPos: { lat: lm('Library').lat, lng: lm('Library').lng },
  fare: 200, tripType: 'shared', targetedDriverId: drvId,
})
const trip = r.json.rideId
await call(drv, '/api/rides', 'PATCH', { id: trip, action: 'acceptDirect' })
// rider1 pays
{
  const st = (await call(rider1, '/api/state')).json
  const m = st.rides.find((x) => x.id === trip).myPassenger
  const init = await call(rider1, '/api/payments/init', 'POST', { passengerId: m.id })
  await call(rider1, '/api/payments/simulate', 'POST', { reference: init.json.reference })
}
// rider2 asks to join (nearby destination)
await call(rider2, '/api/rides', 'POST', {
  fromLabel: 'Main Gate', toLabel: 'Tourism',
  fromPos: { lat: lm('Main Gate').lat, lng: lm('Main Gate').lng },
  toPos: { lat: lm('Tourism').lat, lng: lm('Tourism').lng },
  fare: 200, tripType: 'shared',
})

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
async function shot(name, account, pin, btn, waitSel) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.fill('input[aria-label="Your name"]', account)
  await page.fill('input[aria-label="Your PIN"]', pin)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: btn, exact: true }).click()
  await page.waitForSelector(`text=Hi ${account}`, { timeout: 15000 })
  if (waitSel) await page.waitForSelector(waitSel, { timeout: 15000 })
  await page.screenshot({ path: `/home/z/my-project/download/vis-${name}.png`, fullPage: false })
  await ctx.close()
}

await shot('rider-booking', `Vis R3 ${TS}`, PIN, 'Sign in — I need rides', 'h2:has-text("Where to?")')
// charter mode toggle on the booking screen
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.fill('input[aria-label="Your name"]', `Vis R3 ${TS}`)
  await page.fill('input[aria-label="Your PIN"]', PIN)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Sign in — I need rides', exact: true }).click()
  await page.waitForSelector('h2:has-text("Where to?")', { timeout: 15000 })
  await page.getByRole('button', { name: 'Charter', exact: true }).click()
  await page.screenshot({ path: '/home/z/my-project/download/vis-rider-charter.png' })
  await ctx.close()
}
await shot('rider-seat', `Vis R1 ${TS}`, PIN, 'Sign in — I need rides', 'h2:has-text("Your shared trip")')
await shot('driver-trip', `Vis Drv ${TS}`, PIN, 'Sign in — I drive on campus', 'text=Passengers asking to join')
await browser.close()
console.log('done')
