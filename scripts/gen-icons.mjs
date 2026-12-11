// Generates square PWA icons from the existing CampusRide logo (public/logo.png)
// on the brand background. Run once: node scripts/gen-icons.mjs
import sharp from 'sharp'

const BRAND = '#12306b'
const ACCENT = '#f2a900'

async function make(size, out, logoWidthRatio) {
  const logoW = Math.round(size * logoWidthRatio)
  const logoH = Math.round((logoW / 480) * 158) // logo aspect 480x158
  const logo = await sharp('public/logo.png')
    .resize(logoW, logoH, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer()
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: BRAND,
    },
  })
    // thin accent bar at the bottom, matching the site's branding
    .composite([
      { input: logo, gravity: 'centre' },
      {
        input: Buffer.from(
          `<svg width="${size}" height="${Math.max(4, Math.round(size * 0.05))}"><rect width="${size}" height="${Math.max(4, Math.round(size * 0.05))}" fill="${ACCENT}"/></svg>`
        ),
        gravity: 'south',
      },
    ])
    .png()
    .toFile(out)
  console.log('wrote', out)
}

await make(192, 'public/icon-192.png', 0.78)
await make(512, 'public/icon-512.png', 0.78)
// Maskable: logo kept inside the 80% safe zone so launcher-shape cropping
// never clips the wordmark.
await make(192, 'public/icon-maskable-192.png', 0.6)
await make(512, 'public/icon-maskable-512.png', 0.6)
