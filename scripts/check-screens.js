// Pixel-level sanity check of the Owner Console screenshots:
// non-blank, brand colors present, sections distinct from each other.
const { createHash } = require('crypto')
const fs = require('fs')
const sharp = require('sharp')

async function main() {
  const dir = '/tmp/render'
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort()
  const hashes = new Set()
  for (const f of files) {
    const buf = fs.readFileSync(dir + '/' + f)
    const md5 = createHash('md5').update(buf).digest('hex').slice(0, 10)
    hashes.add(md5)
    const img = sharp(buf)
    const stats = await img.stats()
    const { data, info } = await img.raw().toBuffer({ resolveWithObject: true })
    // count brand-ish pixels: dark navy (blue channel dominant, low luminance)
    // and yellow/amber (red+green high, blue low)
    let navy = 0, yellow = 0, nonWhite = 0
    const px = info.width * info.height
    for (let i = 0; i < data.length; i += info.channels) {
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const lum = 0.299 * r + 0.587 * g + 0.114 * b
      if (lum < 255 - 5) nonWhite++
      if (b > 60 && b > r * 1.3 && lum < 110) navy++
      if (r > 170 && g > 130 && b < 110) yellow++
    }
    const pct = (n) => ((n / px) * 100).toFixed(1) + '%'
    console.log(
      f.padEnd(22),
      'md5:' + md5,
      'navy:' + pct(navy),
      'yellow:' + pct(yellow),
      'nonWhite:' + pct(nonWhite),
      (buf.length / 1024).toFixed(0) + 'KB'
    )
  }
  console.log('\ndistinct screenshots:', hashes.size, '/', files.length)
  if (hashes.size !== files.length) console.log('WARNING: some screenshots are identical')
}
main()
