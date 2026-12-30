// Regenerate the remaining brand assets in the new mark so NO surface
// still shows the old amber RUNDRIVE logo:
//   public/logo.svg — standalone mark (service-worker precaches this)
//   public/logo.png — lockup used by the admin gateway header + JSON-LD
//   public/og.png   — 1200×630 social share card
// The mark is the same drawing as src/components/rundrive/Logo.tsx and
// scripts/regen_icons.js (green tile, white C-road, keke napep).
const sharp = require('sharp')

// ---- the mark (identical geometry to Logo.tsx, on a 512 canvas) ----
function mark(g) {
  return `
  <rect x="8" y="8" width="496" height="496" rx="112" fill="#0e6b3f"/>
  <g transform="translate(256,256) scale(.82) translate(-256,-256)">
    <path d="M 352.4 141.1 A 150 150 0 1 0 352.4 370.9" fill="none" stroke="#ffffff" stroke-width="64" stroke-linecap="round"/>
    <path d="M 352.4 141.1 A 150 150 0 1 0 352.4 370.9" fill="none" stroke="#0e6b3f" stroke-width="7" stroke-dasharray="20 24" opacity=".95"/>
    <rect x="190" y="202" width="132" height="10" rx="5" fill="#fff"/>
    <rect x="196" y="208" width="120" height="78" rx="16" fill="#fff"/>
    <rect x="282" y="216" width="26" height="38" rx="9" fill="#0e6b3f"/>
    <circle cx="312" cy="230" r="5" fill="#fff"/>
    <circle cx="232" cy="298" r="16" fill="#fff"/>
    <circle cx="232" cy="298" r="6.5" fill="#0e6b3f"/>
    <circle cx="300" cy="298" r="16" fill="#fff"/>
    <circle cx="300" cy="298" r="6.5" fill="#0e6b3f"/>
    <path d="M318 262 L331 291" stroke="#fff" stroke-width="7" stroke-linecap="round"/>
    <path d="M324 258 L340 252" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
    <circle cx="336" cy="296" r="10.5" fill="#fff"/>
    <circle cx="336" cy="296" r="4.5" fill="#0e6b3f"/>
    <g stroke="#fff" stroke-width="9" stroke-linecap="round">
      <line x1="148" y1="238" x2="176" y2="238" opacity=".95"/>
      <line x1="138" y1="256" x2="170" y2="256" opacity=".55"/>
      <line x1="150" y1="274" x2="176" y2="274" opacity=".3"/>
    </g>
  </g>`
}

// Standalone mark SVG (512×512) — replaces the old amber logo.svg.
const LOGO_SVG = `<svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">${mark()}</svg>`

// Lockup (mark + wordmark) — logo.png. Wordmark matches the in-app header:
// "Campus" near-black, "Ride" brand green, heavy system sans.
const WORD = `<text x="0" y="0" dominant-baseline="middle"
  font-family="DejaVu Sans" font-weight="bold" font-size="96"
  textLength="0"><tspan fill="#171a20">Campus</tspan><tspan fill="#0e6b3f">Ride</tspan></text>`

const SANS = 'font-family="DejaVu Sans" font-weight="bold"'

// 1120×368 canvas → rendered as PNG and downscaled to 560×184 (2x crispness
// for the admin gateway header's 140×46 slot).
const LOGO_LOCKUP_SVG = `<svg width="1120" height="368" viewBox="0 0 1120 368" xmlns="http://www.w3.org/2000/svg">
  <rect width="1120" height="368" fill="#ffffff"/>
  <g transform="translate(28,28) scale(0.613)">${mark()}</g>
  <g transform="translate(386,184)">
    <text x="0" y="34" ${SANS} font-size="132"><tspan fill="#171a20">Campus</tspan><tspan fill="#0e6b3f">Ride</tspan></text>
  </g>
</svg>`

// 1200×630 social share card: neutral brand background, mark, wordmark,
// one-line description.
const OG_SVG = `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
  <rect width="1200" height="630" fill="#f6f6f4"/>
  <rect x="0" y="0" width="1200" height="10" fill="#0e6b3f"/>
  <g transform="translate(360,66) scale(0.62)">${mark()}</g>
  <text x="600" y="470" text-anchor="middle" ${SANS} font-size="96"><tspan fill="#171a20">Campus</tspan><tspan fill="#0e6b3f">Ride</tspan></text>
  <text x="600" y="528" text-anchor="middle" font-family="DejaVu Sans" font-weight="normal" font-size="34" fill="#6b6455">Campus rides with fixed university fares — book shared rides or whole-vehicle charters.</text>
</svg>`

;(async () => {
  const fs = require('fs')
  fs.writeFileSync('public/logo.svg', LOGO_SVG + '\n')
  console.log('logo.svg')
  await sharp(Buffer.from(LOGO_LOCKUP_SVG)).resize(560, 184).png().toFile('public/logo.png')
  console.log('logo.png (560×184 lockup)')
  await sharp(Buffer.from(OG_SVG)).png().toFile('public/og.png')
  console.log('og.png (1200×630 share card)')
})()
