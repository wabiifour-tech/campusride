// Cross-browser install-guide verification: emulates device/browser user
// agents on CampusRide and checks the install banner behaviour + the
// per-device manual guide content rendered by InstallManager.
// Run: node scripts/test-install-guides.mjs   (dev server on :3000)
import { chromium } from 'playwright'

const BASE = 'http://localhost:3000'
const CHROME = '/home/z/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'

// Real-world user agents, including Redmi/MIUI and HyperOS profiles.
const PROFILES = [
  {
    name: 'Redmi / MIUI · Mi Browser',
    ua: 'Mozilla/5.0 (Linux; U; Android 13; en-us; 2201117TG Build/TKQ1.220829.002) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/112.0.5615.136 Mobile Safari/537.36 XiaoMi/MiuiBrowser/17.4.11',
    viewport: { width: 393, height: 873 },
    expectBanner: true,
    expectHeading: 'Android · Mi Browser (Redmi / MIUI / HyperOS)',
    expectStep: 'Chrome instead',
  },
  {
    name: 'Redmi / HyperOS · Mi Browser',
    ua: 'Mozilla/5.0 (Linux; Android 14; 23106RN54A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.5.20',
    viewport: { width: 393, height: 873 },
    expectBanner: true,
    expectHeading: 'Android · Mi Browser (Redmi / MIUI / HyperOS)',
    expectStep: 'Chrome instead',
  },
  {
    name: 'Android · Chrome (Pixel)',
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
    viewport: { width: 412, height: 915 },
    expectBanner: true,
    expectHeading: 'Android · Chrome',
    expectStep: 'Install app',
  },
  {
    name: 'Android · Samsung Internet',
    ua: 'Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
    viewport: { width: 360, height: 800 },
    expectBanner: true,
    expectHeading: 'Android · Samsung Internet',
    expectStep: 'Add page to',
  },
  {
    name: 'Android · Edge',
    ua: 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.0.0',
    viewport: { width: 384, height: 854 },
    expectBanner: true,
    expectHeading: 'Android · Edge',
    expectStep: 'Add to phone',
  },
  {
    name: 'Android · Firefox',
    ua: 'Mozilla/5.0 (Android 13; Mobile; rv:127.0) Gecko/127.0 Firefox/127.0',
    viewport: { width: 360, height: 800 },
    expectBanner: true,
    expectHeading: 'Android · Firefox',
    expectStep: 'Install',
  },
  {
    name: 'iPhone · Safari',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    expectBanner: true,
    expectHeading: 'iPhone · Safari',
    expectStep: 'Add to Home Screen',
  },
  {
    name: 'Windows · Firefox (no install support)',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
    viewport: { width: 1280, height: 800 },
    expectBanner: false, // no install path → only the quiet link
    expectHeading: 'Windows', // detected label inside guide
    expectStep: 'does not support installing',
  },
  {
    name: 'macOS · Safari 17',
    ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
    viewport: { width: 1280, height: 800 },
    expectBanner: true,
    expectHeading: 'macOS · Safari',
    expectStep: 'Add to Dock',
  },
]

const browser = await chromium.launch({ executablePath: CHROME })
let failures = 0

for (const p of PROFILES) {
  const ctx = await browser.newContext({ userAgent: p.ua, viewport: p.viewport })
  const page = await ctx.newPage()
  try {
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)

    const banner = await page
      .locator('button[aria-label="Dismiss install offer"]')
      .count()
    const bannerShown = banner > 0
    if (bannerShown !== p.expectBanner) {
      throw new Error(
        `banner shown=${bannerShown}, expected=${p.expectBanner}`
      )
    }

    // Open the guide (banner button or the quiet link).
    if (bannerShown) {
      const how = page.locator('button', { hasText: 'Show me how' })
      const install = page.locator('button', { hasText: 'Install' })
      if (await how.count()) await how.first().click()
      else if (await install.count()) await install.first().click()
    } else {
      await page
        .locator('button', { hasText: 'Install the CampusRide app' })
        .first()
        .click()
    }
    await page.waitForTimeout(600)

    const heading = await page
      .locator('[role=dialog] .uppercase')
      .first()
      .textContent()
    const steps = await page
      .locator('[role=dialog] ol li span:last-child')
      .allTextContents()
    const iconCount = await page
      .locator('[role=dialog] ol li svg')
      .count()
    const note = await page
      .locator('[role=dialog] .text-\\[12px\\].m-0')
      .count()

    if (!heading || !heading.includes(p.expectHeading)) {
      throw new Error(`guide heading "${heading}" lacks "${p.expectHeading}"`)
    }
    const joined = steps.join(' ')
    if (!joined.includes(p.expectStep)) {
      throw new Error(`steps "${joined}" lack "${p.expectStep}"`)
    }
    if (iconCount < steps.length) {
      throw new Error(`only ${iconCount} step icons for ${steps.length} steps`)
    }
    console.log(
      `PASS  ${p.name}  →  "${heading.trim()}" (${steps.length} steps, ${iconCount} icons${note ? ', note' : ''})`
    )
  } catch (e) {
    failures++
    console.log(`FAIL  ${p.name}  →  ${e.message}`)
  } finally {
    await ctx.close()
  }
}

await browser.close()
console.log(failures ? `\n${failures} FAILURES` : '\nAll profiles passed.')
process.exit(failures ? 1 : 0)
