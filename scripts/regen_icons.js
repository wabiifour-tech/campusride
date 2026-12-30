// Regenerate all PWA icons from the new CampusRide mark (green tile + white
// C-road keke), matching the inline SVG in src/components/rundrive/Logo.tsx.
//
// GEOMETRY NOTE: everything is drawn in 512-space with
// viewBox="0 0 512 512"; the width/height attributes scale the render. The
// previous version pre-scaled coordinates with unit() INSIDE a 512 viewBox
// (double scaling): at 512px the unit() factor is 1 so the tile filled the
// canvas, but every smaller size shrank by size/512 — the 180px iOS home
// screen icon was a 61px tile in the top-left corner of a white field and
// the 32px favicon was invisible. Same fix applies to the maskable set.
const sharp = require('sharp')

// The drawing (C-road + keke napep), 512-space, centered at 256,256.
// scaleInner < 1 shrinks the drawing inside the tile.
const DRAW = (scaleInner) => `
  <g transform="translate(256,256) scale(${scaleInner}) translate(-256,-256)">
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

// Regular icon: rounded green tile (inset by 8, like the in-app header).
const SVG = (size) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
  <rect x="8" y="8" width="496" height="496" rx="112" fill="#0e6b3f"/>${DRAW(0.82)}
</svg>`

// MASKABLE icon: launchers mask to a circle/squircle cutting up to ~20% of
// the edges, so the background fills edge-to-edge and the drawing sits in
// the safe zone (~66% of the canvas). (The pre-rebrand maskable files were
// still the old navy/amber logo — Android home screens showed one logo
// while the in-app header showed a different one.)
const SVG_MASKABLE = (size) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
  <rect x="0" y="0" width="512" height="512" fill="#0e6b3f"/>${DRAW(0.62)}
</svg>`

const sizes = [48, 72, 96, 128, 144, 152, 167, 180, 192, 256, 384, 512]

;(async () => {
  for (const s of sizes) {
    await sharp(Buffer.from(SVG(s))).png().toFile(`public/icon-${s}.png`)
    console.log('icon-' + s + '.png')
  }
  await sharp(Buffer.from(SVG(180))).png().toFile('public/apple-touch-icon.png')
  console.log('apple-touch-icon.png')
  await sharp(Buffer.from(SVG(512))).png().toFile('public/icon.png')
  console.log('icon.png')
  await sharp(Buffer.from(SVG(32))).png().toFile('public/favicon.png')
  console.log('favicon.png')
  await sharp(Buffer.from(SVG_MASKABLE(192))).png().toFile('public/icon-maskable-192.png')
  console.log('icon-maskable-192.png')
  await sharp(Buffer.from(SVG_MASKABLE(512))).png().toFile('public/icon-maskable-512.png')
  console.log('icon-maskable-512.png')
})()
