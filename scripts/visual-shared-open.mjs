// Visual check: the Choose-Your-Driver list shows a shared-open driver with
// journey details + Join CTA after another rider already selected them.
//
//   node scripts/visual-shared-open.mjs
import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const PIN = '1234'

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
const signup = async (name, staffId) =>
  (await api('POST', '/api/auth/login', null, { name, pin: PIN, mode: 'signup', ...(staffId ? { staffId } : {}) })).json.token
const state = async (t) => (await api('GET', '/api/state', t)).json

const run = async () => {
  // --- seed a shared-open driver via the API ---
  const admin = await signup('VisAdmin', 'RUN/DRIVE/1234')
  const drv = await signup('VisDriver')
  const riderA = await signup('VisRiderA')
  const riderB = await signup('VisRiderB')

  await api('POST', '/api/drivers', drv, { vehicle: 'Car', plate: 'VIS-001' })
  const driverId = (await state(drv)).me.id
  await api('PATCH', '/api/admin/drivers', admin, { driverId, approved: true })
  await api('PATCH', '/api/drivers', drv, { isOnline: true })

  const lm = Object.values((await state(riderA)).landmarks).filter((l) => l.lat && l.lng)
  const FROM = lm[0], TO = lm[1]
  const pos = (l) => ({ lat: l.lat, lng: l.lng })
  let r = await api('POST', '/api/rides', riderA, {
    fromLabel: FROM.name, toLabel: TO.name, fromPos: pos(FROM), toPos: pos(TO),
    fare: 500, tripType: 'shared', targetedDriverId: driverId,
  })
  const rideId = r.json.rideId
  await api('PATCH', '/api/rides', drv, { id: rideId, action: 'acceptDirect' })
  console.log('seeded shared-open driver, ride', rideId)

  // --- browser: rider B's search results ---
  const browser = await chromium.launch({
    executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome',
    args: ['--no-sandbox'],
  })
  const page = await browser.newPage({ viewport: { width: 1400, height: 1200 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })

  // Sign in as rider B (name + PIN).
  await page.getByLabel('Your name').fill('VisRiderB')
  await page.getByLabel('Your PIN').fill(PIN)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click() // mode toggle
  await page.getByRole('button', { name: 'Sign in — I need rides' }).click()
  await page.waitForSelector('#f', { timeout: 20000 })

  // Choose the same pickup + destination as rider A.
  await page.locator('#f').selectOption({ label: FROM.name })
  await page.locator('#t').selectOption({ label: TO.name })
  await page.waitForTimeout(1200)

  const panel = page.locator('text=Or choose your driver').locator('..')
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'download/vis-shared-open-drivers.png', fullPage: false })

  // Assertions on the rendered card.
  const cardText = await page.locator('text=Shared trip to').first().textContent().catch(() => null)
  console.log('journey line rendered:', cardText)
  const joinBtn = await page.getByRole('button', { name: /^Join ·/ }).first().textContent().catch(() => null)
  console.log('join CTA rendered:', joinBtn)

  // Incompatible destination: pick the landmark FARTHEST from the trip's
  // destination (the campus is compact — nearby landmarks are legitimately
  // "compatible" under the 350 m destination radius, so the card SHOULD stay).
  const other =
    lm.reduce((best, l) =>
      l === FROM || l === TO ? best : (!best || Math.hypot(l.lat - TO.lat, l.lng - TO.lng) > Math.hypot(best.lat - TO.lat, best.lng - TO.lng) ? l : best)
    , null) || lm[1]
  console.log(
    'switching destination to far landmark:',
    other.name,
    `(${(Math.hypot(other.lat - TO.lat, (other.lng - TO.lng) * Math.cos((TO.lat * Math.PI) / 180)) * 111).toFixed(2)} km away)`
  )
  await page.locator('#t').selectOption({ label: other.name })
  await page.waitForTimeout(800)
  const stillThere = await page.locator('text=Shared trip to').count()
  console.log('after switching destination, shared-open cards visible:', stillThere)

  await browser.close()
  const okCard = !!cardText && cardText.includes(TO.name)
  const okJoin = !!joinBtn
  const okFilter = stillThere === 0
  console.log(okCard && okJoin && okFilter ? 'VISUAL CHECK PASSED' : 'VISUAL CHECK FAILED')
  process.exit(okCard && okJoin && okFilter ? 0 : 1)
}

run().catch((e) => { console.error('visual check crashed:', e); process.exit(1) })
