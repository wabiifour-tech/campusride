// Generates the full CampusRide PWA icon set from the existing logo
// (public/logo.png) on the brand background.
//
//   node scripts/gen-icons.mjs
//
// Produces:
//   - "any" icons at 48–512 px (launchers, notification badges, desktop)
//   - maskable icons at 192/512 (adaptive Android launchers — logo kept
//     inside the 80% safe zone so launcher-shape cropping never clips it)
//   - apple-touch-icon.png (180×180, opaque) for iOS home screens
import sharp from 'sharp'

const BRAND = '#12306b'
const ACCENT = '#f2a900'

// The logo's true aspect ratio is read from the file itself, so a changed
// logo asset can never produce distorted icons.
const meta = await sharp('public/logo.png').metadata()
const LOGO_AR = meta.height / meta.width // h / w

async function make(size, out, logoWidthRatio) {
  const logoW = Math.round(size * logoWidthRatio)
  const logoH = Math.round(logoW * LOGO_AR)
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

// "any" purpose icons — every size a launcher, browser or OS may request.
const ANY_SIZES = [48, 72, 96, 128, 144, 152, 167, 180, 192, 256, 384, 512]
for (const s of ANY_SIZES) {
  await make(s, `public/icon-${s}.png`, 0.78)
}

// Maskable: logo kept inside the 80% safe zone so launcher-shape cropping
// never clips the wordmark.
await make(192, 'public/icon-maskable-192.png', 0.6)
await make(512, 'public/icon-maskable-512.png', 0.6)

// Apple touch icon: 180×180. iOS composites its own rounded mask; a solid
// brand background (no transparency) is what Apple's HIG recommends.
await make(180, 'public/apple-touch-icon.png', 0.78)

console.log('done')
