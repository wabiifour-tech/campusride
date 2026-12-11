// One-off migration for the security hardening release:
//  1. Mark every EXISTING driver profile as approved (preserves current
//     behaviour — they were already operating; admins can suspend later).
//  2. Ensure an administrator account exists (name/pin from env or args).
//  3. Ensure AUTH_SECRET exists in .env for signed session cookies.
import { PrismaClient } from '@prisma/client'
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { readFileSync, writeFileSync, existsSync } from 'fs'

const db = new PrismaClient()

const hashPin = (pin: string) => {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(pin, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

async function main() {
  // 1. Approve existing drivers (non-destructive; keeps current UX working).
  const r = await db.driver.updateMany({ where: { approved: false }, data: { approved: true } })
  console.log('existing drivers approved:', r.count)

  // 2. Admin account.
  const args = process.argv.slice(2)
  const name = args.find((a) => a.startsWith('--name='))?.slice(7) || 'admin'
  const pin = args.find((a) => a.startsWith('--pin='))?.slice(6) || ''
  let admin = await db.user.findUnique({ where: { name } })
  if (!admin) {
    const id = randomBytes(16).toString('hex')
    admin = await db.user.create({
      data: { id, name, pinHash: hashPin(pin || 'admin-2468'), isAdmin: true },
    })
    console.log(`admin created: name=${name} pin=${pin || 'admin-2468'} (change with --pin=)`)
  } else {
    await db.user.update({ where: { id: admin.id }, data: { isAdmin: true } })
    console.log(`admin promoted: name=${name}`)
  }

  // 3. AUTH_SECRET for session cookie signing.
  if (existsSync('.env')) {
    const env = readFileSync('.env', 'utf8')
    if (!/^AUTH_SECRET=/m.test(env)) {
      writeFileSync('.env', env.trimEnd() + '\nAUTH_SECRET=' + randomBytes(32).toString('hex') + '\n')
      console.log('AUTH_SECRET generated in .env')
    } else {
      console.log('AUTH_SECRET already present')
    }
  } else {
    writeFileSync('.env', 'AUTH_SECRET=' + randomBytes(32).toString('hex') + '\n')
    console.log('.env created with AUTH_SECRET')
  }
  // sanity: pin hashing round-trip
  const [s, h] = admin.pinHash!.split(':')
  console.log('pin hash ok:', timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(pin || 'admin-2468', s, 64)))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
