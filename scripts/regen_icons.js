// Regenerate all PWA icons from the new CampusRide mark (green tile + white
// C-road keke), matching the inline SVG in src/components/rundrive/Logo.tsx.
const sharp = require('sharp')

const SVG = (size) => {
  // Same drawing as the React logo, sized up for crisp icons.
  const M = size
  const unit = (v) => (v / 512) * M
  return `<svg width="${M}" height="${M}" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
  <rect x="${unit(8)}" y="${unit(8)}" width="${unit(496)}" height="${unit(496)}" rx="${unit(112)}" fill="#0e6b3f"/>
  <g transform="translate(${unit(256)},${unit(256)}) scale(${0.82 * M / 512}) translate(-256,-256)">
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
  </g>
</svg>`
}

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
  // favicon: same mark, small
  await sharp(Buffer.from(SVG(32))).png().toFile('public/favicon.png')
  console.log('favicon.png')
})()
