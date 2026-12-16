// Redmi / MIUI / HyperOS PWA install-compatibility test matrix.
// Spoofs real Redmi device UAs and verifies InstallManager renders the
// correct, per-browser guide (never a dead button, never fake success).
import pw from '/home/z/.npm-global/lib/node_modules/playwright/index.js'

const BASE = 'http://localhost:3000'

const CASES = [
  {
    name: 'Mi Browser old (MIUI, MiuiBrowser/ token)',
    ua: 'Mozilla/5.0 (Linux; U; Android 13; en-us; 22101316C Build/TKQ1.220895.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.5.20',
    expectHeading: /Mi Browser \(Redmi \/ MIUI \/ HyperOS\)/,
    expectFragments: ['version', 'Chrome'],
  },
  {
    name: 'Mi Browser new (HyperOS, MiBrowser/ token)',
    ua: 'Mozilla/5.0 (Linux; U; Android 14; en-us; 24053RN09A Build/UKQ1.231003.002) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.5993.65 Mobile Safari/537.36 XiaoMi/MiBrowser/20.9.5',
    expectHeading: /Mi Browser \(Redmi \/ MIUI \/ HyperOS\)/,
    expectFragments: ['version', 'Chrome'],
  },
  {
    name: 'Chrome on Redmi (HyperOS)',
    ua: 'Mozilla/5.0 (Linux; Android 14; 24053RN09A Build/UKQ1.231003.002) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36',
    expectHeading: /Android · Chrome/,
    expectFragments: ['Install app'],
  },
  {
    name: 'Edge on Redmi (HyperOS)',
    ua: 'Mozilla/5.0 (Linux; Android 14; 24053RN09A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36 EdgA/124.0.2478.50',
    expectHeading: /Android · Edge/,
    expectFragments: ['Add to phone'],
  },
  {
    name: 'Firefox on Redmi (HyperOS)',
    ua: 'Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0',
    expectHeading: /Android · Firefox/,
    expectFragments: ['Install'],
  },
  {
    name: 'Opera on Redmi (HyperOS)',
    ua: 'Mozilla/5.0 (Linux; Android 14; 24053RN09A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36 OPR/79.0.2254.72160',
    expectHeading: /Android · Opera/,
    expectFragments: ['Home screen'],
  },
]

const results = []

async function openGuide(browser, ua) {
  const ctx = await browser.newContext({ userAgent: ua, viewport: { width: 390, height: 844 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await page.goto(BASE, { waitUntil: 'domcontentloaded' })
  // Banner with "Show me how" (manual capability) or "Install" (native, if
  // beforeinstallprompt fired — headless typically does not).
  await page.getByRole('button', { name: 'Show me how', exact: true }).first()
    .or(page.getByRole('button', { name: 'Install', exact: true }).first())
    .click({ timeout: 20000 })
  await page.waitForSelector('[role="dialog"]', { timeout: 10000 })
  const heading = (await page.locator('[role="dialog"] .text-\\[11px\\]').first().textContent())?.trim()
  const steps = await page.locator('[role="dialog"] ol li').allTextContents()
  const body = (await page.locator('[role="dialog"]').first().textContent()) || ''
  return { ctx, page, heading, steps, body, errors }
}

const browser = await pw.chromium.launch()
for (const c of CASES) {
  try {
    const { page, heading, steps, body, ctx } = await openGuide(browser, c.ua)
    const okHeading = c.expectHeading.test(heading || '')
    const okFragments = c.expectFragments.every((f) => body.toLowerCase().includes(f.toLowerCase()))
    const okSteps = steps.length >= 3
    results.push({ name: c.name, ok: okHeading && okFragments && okSteps, heading, steps: steps.length, detail: { okHeading, okFragments, okSteps } })
    await ctx.close()
  } catch (e) {
    results.push({ name: c.name, ok: false, error: String(e).slice(0, 300) })
  }
}

// --- Dismissal stickiness + quiet reopen link (Chrome-on-Redmi UA) ---
try {
  const ua = CASES[2].ua
  let { ctx, page } = await openGuide(browser, ua)
  await page.locator('[role="dialog"] button[aria-label="Close"]').first().click()
  await page.getByRole('button', { name: 'Dismiss install offer' }).click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  const bannerGone = (await page.getByRole('button', { name: 'Dismiss install offer' }).count()) === 0
  const quiet = page.getByRole('button', { name: 'Install the CampusRide app', exact: false }).last()
  await quiet.scrollIntoViewIfNeeded()
  await quiet.click()
  const reopened = await page.waitForSelector('[role="dialog"]', { timeout: 8000 }).then(() => true).catch(() => false)
  // localStorage diagnostics recorded browser label
  const diag = await page.evaluate(() => window.__campusrideInstallDiagnostics?.() || [])
  results.push({ name: 'dismissal sticky + quiet reopen + diagnostics', ok: bannerGone && reopened, bannerGone, reopened, lastDiag: diag[diag.length - 1] })
  await ctx.close()
} catch (e) {
  results.push({ name: 'dismissal sticky + quiet reopen + diagnostics', ok: false, error: String(e).slice(0, 300) })
}

// --- Console/page errors across a plain load (Mi Browser UA) ---
try {
  const ctx = await browser.newContext({ userAgent: CASES[0].ua })
  const page = await ctx.newPage()
  const errs = []
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)))
  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 45000 })
  await page.waitForTimeout(2500)
  results.push({ name: 'zero console/page errors (Mi Browser UA)', ok: errs.length === 0, errs })
  await ctx.close()
} catch (e) {
  results.push({ name: 'zero console/page errors (Mi Browser UA)', ok: false, error: String(e).slice(0, 300) })
}

await browser.close()

let failures = 0
for (const r of results) {
  if (!r.ok) failures++
  console.log(`${r.ok ? 'PASS' : 'FAIL'} — ${r.name}`)
  if (!r.ok) console.log('   ', JSON.stringify(r).slice(0, 500))
}
console.log(`\n${results.length - failures}/${results.length} passed`)
process.exit(failures ? 1 : 0)
