// Generates the CampusRide brand assets from vector definitions:
//   public/logo.svg            — standalone logo mark (rounded square)
//   public/logo.png            — horizontal lockup (mark + CampusRide wordmark)
//   public/icon-192.png        — PWA icon: the logo on the brand navy
//   public/icon-512.png
//   public/icon-maskable-192.png — maskable (safe-zone) versions
//   public/icon-maskable-512.png
//   src/app/icon.png           — favicon (256)
//   public/og.png              — social card
//
// Brand: navy #12306b / yellow #f2a900 / cream #f3f1ea
// Mark: a yellow road sweeping into a "C" around a white keke napep —
// the campus ride. Run: node scripts/make-campusride-assets.mjs
import sharp from 'sharp'
import { mkdirSync } from 'fs'

const NAVY = '#12306b'
const NAVY_DEEP = '#0d2452'
const YELLOW = '#f2a900'
const CREAM = '#f3f1ea'

mkdirSync('public', { recursive: true })

// ---------- The mark (viewBox 512), drawn around center (256,256) ----------
// C-road: arc from +50deg CCW to -50deg (opening faces east).
const R = 150
const p = (deg) => {
  const a = (deg * Math.PI) / 180
  return `${(256 + R * Math.cos(a)).toFixed(1)} ${(256 - R * Math.sin(a)).toFixed(1)}`
}
const ARC = `M ${p(50)} A ${R} ${R} 0 1 0 ${p(-50)}`

// Keke napep silhouette (side view, facing right) + motion trail.
const KEKE = `
  <!-- canopy -->
  <rect x="190" y="202" width="132" height="10" rx="5" fill="#fff"/>
  <!-- cabin -->
  <rect x="196" y="208" width="120" height="78" rx="16" fill="#fff"/>
  <!-- windshield (negative) -->
  <rect x="282" y="216" width="26" height="38" rx="9" fill="${NAVY}"/>
  <!-- door line -->
  <rect x="240" y="222" width="4" height="56" rx="2" fill="${NAVY}" opacity=".25"/>
  <!-- headlight -->
  <circle cx="312" cy="230" r="5" fill="${YELLOW}"/>
  <!-- rear wheel -->
  <circle cx="232" cy="298" r="16" fill="#fff"/>
  <circle cx="232" cy="298" r="6.5" fill="${NAVY}"/>
  <!-- front wheel -->
  <circle cx="300" cy="298" r="16" fill="#fff"/>
  <circle cx="300" cy="298" r="6.5" fill="${NAVY}"/>
  <!-- fork + handlebar -->
  <path d="M318 262 L331 291" stroke="#fff" stroke-width="7" stroke-linecap="round"/>
  <path d="M324 258 L340 252" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
  <circle cx="336" cy="296" r="10.5" fill="#fff"/>
  <circle cx="336" cy="296" r="4.5" fill="${NAVY}"/>
  <!-- motion trail -->
  <g stroke="#fff" stroke-width="9" stroke-linecap="round">
    <line x1="148" y1="238" x2="176" y2="238" opacity=".95"/>
    <line x1="138" y1="256" x2="170" y2="256" opacity=".55"/>
    <line x1="150" y1="274" x2="176" y2="274" opacity=".3"/>
  </g>`

const markGroup = (scale) => `
  <g transform="translate(256,256) scale(${scale}) translate(-256,-256)">
    <path d="${ARC}" fill="none" stroke="${YELLOW}" stroke-width="64" stroke-linecap="round"/>
    <path d="${ARC}" fill="none" stroke="#fff" stroke-width="7"
      stroke-dasharray="20 24" stroke-linecap="butt" opacity=".95"/>
    ${KEKE}
  </g>`

const svg = (inner, w, h) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`

// ---------- public/logo.svg — the mark as a rounded-square badge ----------
const logoSvg = svg(
  `
  <rect x="8" y="8" width="496" height="496" rx="112" fill="${NAVY}"/>
  <g transform="translate(256,256) scale(.82) translate(-256,-256)">
    <path d="${ARC}" fill="none" stroke="${YELLOW}" stroke-width="64" stroke-linecap="round"/>
    <path d="${ARC}" fill="none" stroke="#fff" stroke-width="7"
      stroke-dasharray="20 24" stroke-linecap="butt" opacity=".95"/>
    ${KEKE}
  </g>`,
  512,
  512
)
await sharp(Buffer.from(logoSvg)).png().toFile('public/logo.svg.png.tmp').then(() => {})
// sharp can't write .svg; render the badge to PNG for the lockup instead.

// ---------- icon PNGs: logo on brand navy, full-bleed ----------
async function icon(size, out, scale, bg = 'solid') {
  const grad =
    bg === 'grad'
      ? `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
           <stop offset="0" stop-color="${NAVY}"/><stop offset="1" stop-color="${NAVY_DEEP}"/>
         </linearGradient></defs>
         <rect width="512" height="512" fill="url(#g)"/>`
      : `<rect width="512" height="512" fill="${NAVY}"/>`
  const inner = `${grad}${markGroup(scale)}`
  await sharp(Buffer.from(svg(inner, 512, 512))).resize(size, size).png().toFile(out)
  console.log('wrote', out)
}

await icon(192, 'public/icon-192.png', 1.15)
await icon(512, 'public/icon-512.png', 1.15)
// Maskable: everything inside the 80% safe circle
await icon(192, 'public/icon-maskable-192.png', 0.92)
await icon(512, 'public/icon-maskable-512.png', 0.92)
// favicon + JSON-LD-grade renders
await icon(256, 'src/app/icon.png', 1.15, 'grad')

// ---------- public/logo.svg (real SVG file, no tmp) ----------
const { writeFile } = await import('fs/promises')
await writeFile('public/logo.svg', logoSvg)
console.log('wrote public/logo.svg')

// ---------- public/logo.png — horizontal lockup ----------
// Badge mark + "Campus"(navy) "Ride"(yellow), Liberation Sans Bold.
const lockup = svg(
  `
  <g transform="translate(14,30) scale(.4375)">
    <rect x="8" y="8" width="496" height="496" rx="112" fill="${NAVY}"/>
    <g transform="translate(256,256) scale(.82) translate(-256,-256)">
      <path d="${ARC}" fill="none" stroke="${YELLOW}" stroke-width="64" stroke-linecap="round"/>
      <path d="${ARC}" fill="none" stroke="#fff" stroke-width="7"
        stroke-dasharray="20 24" stroke-linecap="butt" opacity=".95"/>
      ${KEKE}
    </g>
  </g>
  <text x="268" y="128" font-family="Liberation Sans, DejaVu Sans, sans-serif"
    font-weight="700" font-size="86" letter-spacing="1">
    <tspan fill="${NAVY}">Campus</tspan><tspan fill="${YELLOW}">Ride</tspan>
  </text>
  <text x="272" y="166" font-family="Liberation Sans, DejaVu Sans, sans-serif"
    font-size="24" letter-spacing="6" fill="#5d6882">CAMPUS RIDES · LIVE</text>`,
  700,
  260
)
await sharp(Buffer.from(lockup)).png().toFile('public/logo.png')
console.log('wrote public/logo.png')

// ---------- public/og.png — 1200x630 social card ----------
const og = svg(
  `
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${NAVY}"/><stop offset="1" stop-color="${NAVY_DEEP}"/>
  </linearGradient></defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <circle cx="1040" cy="90" r="230" fill="${YELLOW}" opacity=".07"/>
  <circle cx="120" cy="600" r="260" fill="${YELLOW}" opacity=".05"/>
  <!-- left: the logo mark -->
  <g transform="translate(96,115) scale(1.6)">
    <path d="${ARC}" fill="none" stroke="${YELLOW}" stroke-width="64" stroke-linecap="round"/>
    <path d="${ARC}" fill="none" stroke="#fff" stroke-width="7"
      stroke-dasharray="20 24" stroke-linecap="butt" opacity=".95"/>
    ${KEKE}
  </g>
  <!-- right: wordmark + tagline -->
  <text x="560" y="300" font-family="Liberation Sans, DejaVu Sans, sans-serif"
    font-weight="700" font-size="104" letter-spacing="1">
    <tspan fill="#fff">Campus</tspan><tspan fill="${YELLOW}">Ride</tspan>
  </text>
  <text x="564" y="360" font-family="Liberation Sans, DejaVu Sans, sans-serif"
    font-size="40" fill="#c9d2ee">Fixed university fares. Live on campus.</text>
  <!-- bottom road -->
  <rect x="0" y="560" width="1200" height="14" fill="${YELLOW}"/>
  <rect x="0" y="596" width="1200" height="10" fill="${YELLOW}" opacity=".45"/>
  <g stroke="#fff" stroke-width="8" stroke-dasharray="42 34" opacity=".9">
    <line x1="0" y1="585" x2="1200" y2="585"/>
  </g>`,
  1200,
  630
)
await sharp(Buffer.from(og)).png().toFile('public/og.png')
console.log('wrote public/og.png')

// cleanup tmp
const { unlink } = await import('fs/promises')
await unlink('public/logo.svg.png.tmp').catch(() => {})
console.log('done')
