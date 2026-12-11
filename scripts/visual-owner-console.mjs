// Visual check of the Owner & Developer Console UI (task 4).
// Signs in as the platform owner on the scratch server, opens each console
// section and screenshots it (desktop + one mobile view).
import { chromium } from 'playwright'

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:13301'
const OUT = '/tmp/render/owner'

const browser = await chromium.launch({
  executablePath: '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome',
  headless: true,
})

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message))

await page.goto(BASE, { waitUntil: 'networkidle' })
// driver tab → name + PIN (PlatformOwner registered as a driver account)
await page.getByRole('button', { name: 'Driver', exact: true }).click()
await page.fill('input[aria-label="Your name"]', 'PlatformOwner')
await page.fill('input[aria-label="Your PIN"]', '998877')
await page.getByRole('button', { name: 'Sign in', exact: true }).click()
await page.getByRole('button', { name: 'Sign in — I drive on campus' }).click()
await page.waitForSelector('text=Hi PlatformOwner', { timeout: 20000 })
console.log('signed in as owner')

// switch to the Owner view via the role switcher
await page.getByRole('button', { name: 'owner', exact: true }).click()
await page.waitForSelector('text=Owner & Developer Console', { timeout: 20000 })
await page.waitForTimeout(1500)

const sections = [
  ['Overview', 'overview'],
  ['Financial Management', 'finance'],
  ['Transactions', 'transactions'],
  ['Driver Earnings', 'earnings'],
  ['Driver Settlements', 'settlements'],
  ['Rider Management', 'riders'],
  ['Driver Management', 'drivers'],
  ['Vehicle Management', 'vehicles'],
  ['Ride Monitoring', 'rides'],
  ['University Administration', 'university'],
  ['Reports & Analytics', 'reports'],
  ['Security & Audit Logs', 'security'],
  ['Database Backups', 'backups'],
  ['System Settings', 'settings'],
]

let i = 0
for (const [label] of sections) {
  i++
  await page.getByRole('button', { name: `${i}. ${label}` }).click()
  await page.waitForTimeout(1400)
  await page.screenshot({ path: `${OUT}-s${String(i).padStart(2, '0')}.png`, fullPage: false })
  console.log(`shot ${i} — ${label}`)
}

// mobile view of the overview
const mob = await browser.newPage({ viewport: { width: 390, height: 844 } })
await mob.goto(BASE, { waitUntil: 'networkidle' })
await mob.getByRole('button', { name: 'Driver', exact: true }).click()
await mob.fill('input[aria-label="Your name"]', 'PlatformOwner')
await mob.fill('input[aria-label="Your PIN"]', '998877')
await mob.getByRole('button', { name: 'Sign in', exact: true }).click()
await mob.getByRole('button', { name: 'Sign in — I drive on campus' }).click()
await mob.waitForSelector('text=Hi PlatformOwner', { timeout: 20000 })
await mob.getByRole('button', { name: 'owner', exact: true }).click()
await mob.waitForSelector('text=Owner & Developer Console', { timeout: 20000 })
await mob.waitForTimeout(1500)
await mob.screenshot({ path: `${OUT}-mobile.png` })
console.log('mobile shot done')

await browser.close()
