// Visual check: the Student Transportation Accountability UI —
// admin Journey Lookup / Monitoring / Reports tabs, driver transaction
// history with matric numbers, owner console, and the rider-signup
// matric format hint.
//
//   node scripts/visual-accountability.mjs   (against TEST_BASE)
import { chromium } from 'playwright'

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:13300'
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

const run = async () => {
  // Tokens for existing scratch-DB accounts (created by test-accountability).
  const admin = (
    await api('POST', '/api/auth/login', null, { name: 'AccAdmin', pin: PIN, mode: 'signin', role: 'staff' })
  ).json.token
  const driver = (
    await api('POST', '/api/auth/login', null, { name: 'DriverKeke', pin: PIN, mode: 'signin', role: 'driver' })
  ).json.token
  const owner = (
    await api('POST', '/api/auth/login', null, { name: 'PlatformOwner', pin: PIN, mode: 'signin' })
  ).json.token

  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 430, height: 930 } })
  const open = async (token, role) => {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.evaluate(
      ([t, r]) => {
        localStorage.setItem('rd_tok', t)
        localStorage.setItem('rd_role', r)
      },
      [token, role]
    )
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(1200)
  }
  const shot = async (name) => {
    await page.screenshot({ path: `download/${name}.png`, fullPage: false })
    console.log('saved download/' + name + '.png')
  }

  // 1. Rider signup screen — matric format hint + privacy notice.
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await page.waitForTimeout(400)
  await shot('vis-signup-matric-hint')

  // 2. Admin — Student Journey Lookup.
  await open(admin, 'admin')
  await page.getByRole('button', { name: 'Journey Lookup' }).click()
  await page.getByLabel('Matriculation number').fill('RUN/ACC/23/10001')
  await page.getByRole('button', { name: 'Search' }).click()
  await page.waitForTimeout(1500)
  await shot('vis-admin-lookup')

  // 3. Admin — Monitoring.
  await page.getByRole('button', { name: 'Monitoring' }).click()
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await page.waitForTimeout(1500)
  await shot('vis-admin-monitoring')

  // 4. Admin — Reports.
  await page.getByRole('button', { name: 'Reports' }).click()
  await page.getByRole('button', { name: 'Generate report' }).click()
  await page.waitForTimeout(1500)
  await shot('vis-admin-reports')

  // 5. Driver — transaction history with matric numbers.
  await open(driver, 'driver')
  await page.waitForTimeout(1500)
  await shot('vis-driver-transactions')

  // 6. Owner & Developer Console.
  await open(owner, 'owner')
  await page.waitForTimeout(1800)
  await shot('vis-owner-console')

  await browser.close()
  console.log('done')
}

run().catch((e) => {
  console.error('visual check crashed:', e)
  process.exit(1)
})
