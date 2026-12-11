// Visual check: administrator Campus Directory & Fare Register UI (task 6 §5).
// Signs up an admin through the API, injects the session token, opens the
// admin directory section and screenshots it.
import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const PIN = '1234'
const SHOT = '/tmp/render/task6-admin-directory.png'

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

const run = async () => {
  const name = 'T6Vis Admin ' + Date.now().toString().slice(-5)
  const admin = (await api('POST', '/api/auth/login', null, {
    name, pin: PIN, mode: 'signup', role: 'staff', staffId: 'RUN/DRIVE/77123',
  })).json.token
  if (!admin) throw new Error('admin signup failed')

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate((tok) => localStorage.setItem('rd_tok', tok), admin)
  await page.reload({ waitUntil: 'networkidle' })

  // Switch to the admin dashboard, then open the Directory tab.
  await page.getByRole('button', { name: 'admin', exact: true }).click()
  await page.waitForTimeout(1200)
  const tab = page.getByRole('button', { name: 'Directory' }).first()
  await tab.waitFor({ timeout: 15000 })
  await tab.click()
  await page.waitForTimeout(2500)

  // Scroll to the directory stats + first rows so the fare badges show.
  const dirPanel = page.locator('text=Campus directory').first()
  await dirPanel.scrollIntoViewIfNeeded()
  await page.waitForTimeout(800)
  await page.screenshot({ path: SHOT, fullPage: false })

  // Expand the first location row to show the fare-classification editor.
  const firstRow = page.locator('button.w-full.flex').first()
  await firstRow.scrollIntoViewIfNeeded()
  await firstRow.click()
  await page.waitForTimeout(1200)
  await page.screenshot({ path: SHOT.replace('.png', '-editor.png'), fullPage: false })

  // Sanity assertions on the rendered content.
  const body = await page.textContent('body')
  const checks = [
    ['stats show 81 active', /81/.test(body)],
    ['59 standard count shown', /59/.test(body)],
    ['22 higher count shown', /22/.test(body)],
    ['fare register heading', /fare register/i.test(body)],
    ['per-passenger fare line', /₦150 \/ passenger|Shared ₦150/i.test(body)],
    ['classification editor present', /fare classification/i.test(body)],
  ]
  let fail = 0
  for (const [label, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`)
    if (!ok) fail++
  }
  await browser.close()
  process.exit(fail === 0 ? 0 : 1)
}

run().catch((e) => { console.error('FATAL', e); process.exit(1) })
