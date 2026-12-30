// E2E local test: split-paid payments are excluded from settlement
// eligibility (double-payment prevention). Seeds a done ride with two
// successful payments — one split-marked, one not — and checks the owner
// settlements API only offers the non-split one for settlement.
const { PrismaClient } = require('@prisma/client')
const { createHmac, randomBytes, scryptSync } = require('crypto')
const { readFileSync } = require('fs')

const p = new PrismaClient()
const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .filter((l) => l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
)
const BASE = process.env.BASE || 'http://localhost:3100'

const sign = (d) => createHmac('sha256', env.AUTH_SECRET).update(d).digest('base64url')
const token = (userId) => {
  const exp = Date.now() + 60 * 60 * 1000
  return `${userId}.${exp}.${sign(`${userId}.${exp}`)}`
}
const hashPin = (pin) => {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(pin, salt, 64).toString('hex')}`
}

async function main() {
  // seed: owner + driver + done ride + confirmed passenger + 2 payments
  await p.user.upsert({
    where: { id: 't-owner-1' },
    update: {},
    create: { id: 't-owner-1', name: 'Test Owner', isOwner: true, pinHash: hashPin('2408') },
  })
  await p.user.upsert({
    where: { id: 't-driver-2' },
    update: {},
    create: { id: 't-driver-2', name: 'Split Driver', pinHash: hashPin('2408') },
  })
  await p.driver.upsert({
    where: { id: 't-driver-2' },
    update: {},
    create: { id: 't-driver-2', vehicle: 'Car', plate: 'SPLIT-002', approved: true },
  })
  await p.ride.create({
    data: {
      id: 't-ride-2',
      riderId: 't-owner-1',
      driverId: 't-driver-2',
      fromLabel: 'Main Gate',
      toLabel: 'Library',
      fare: 150,
      price: 150,
      status: 'done',
      completedAt: new Date(),
    },
  })
  await p.passenger.create({
    data: {
      id: 't-pass-2',
      rideId: 't-ride-2',
      riderId: 't-owner-1',
      fromLabel: 'Main Gate',
      toLabel: 'Library',
      fare: 150,
      status: 'confirmed',
    },
  })
  const payA = await p.payment.create({
    data: {
      reference: 'RD-SPLIT-A',
      rideId: 't-ride-2',
      passengerId: 't-pass-2',
      userId: 't-owner-1',
      amount: 150,
      status: 'success',
      platformFee: 10,
      driverPayout: 140,
    },
  })
  const payB = await p.payment.create({
    data: {
      reference: 'RD-SPLIT-B',
      rideId: 't-ride-2',
      passengerId: 't-pass-2',
      userId: 't-owner-1',
      amount: 150,
      status: 'success',
      platformFee: 10,
      driverPayout: 140,
    },
  })
  // mark payment B as split-settled (what payments/init does for a
  // registered driver)
  await p.setting.create({
    data: { key: `fw_split:${payB.id}`, value: 'RS_TEST_SUBACCOUNT' },
  })

  const res = await fetch(`${BASE}/api/owner/settlements`, {
    headers: { authorization: `Bearer ${token('t-owner-1')}` },
  })
  const body = await res.json().catch(() => ({}))
  const eligible = body.eligible?.['t-driver-2'] || []
  const refs = eligible.map((e) => e.reference)
  const hasA = refs.includes('RD-SPLIT-A')
  const hasB = refs.includes('RD-SPLIT-B')
  const total = eligible.reduce((t, e) => t + e.payout, 0)

  console.log('owner settlements GET:', res.status)
  console.log('1. non-split payment offered for settlement:', hasA ? 'PASS' : 'FAIL')
  console.log('2. split payment EXCLUDED (no double payout):', !hasB ? 'PASS' : 'FAIL')
  console.log('3. eligible total = non-split payout only (₦140):', total === 140 ? 'PASS' : `FAIL (got ${total})`)

  // driver account view: directSettled reported, balances exclude it
  const acc = await fetch(`${BASE}/api/owner/finance?driverId=t-driver-2`, {
    headers: { authorization: `Bearer ${token('t-owner-1')}` },
  })
  const account = (await acc.json().catch(() => ({}))).account
  const okAccount =
    account &&
    account.availableBalance === 140 &&
    account.pendingBalance === 0 &&
    account.directSettled === 140
  console.log(
    '4. driver account: available ₦140, directSettled ₦140, split excluded from balances:',
    okAccount ? 'PASS' : `FAIL ${JSON.stringify(account ? { available: account.availableBalance, direct: account.directSettled, pending: account.pendingBalance } : account)}`
  )

  // cleanup
  await p.setting.deleteMany({ where: { key: { in: [`fw_split:${payB.id}`] } } })
  await p.payment.deleteMany({ where: { id: { in: [payA.id, payB.id] } } })
  await p.passenger.deleteMany({ where: { id: 't-pass-2' } })
  await p.ride.deleteMany({ where: { id: 't-ride-2' } })
  await p.driver.deleteMany({ where: { id: 't-driver-2' } })
  await p.user.deleteMany({ where: { id: { in: ['t-driver-2', 't-owner-1'] } } })
  console.log('cleaned up test data')
  await p.$disconnect()
  process.exit(okAccount && hasA && !hasB && total === 140 && res.status === 200 ? 0 : 1)
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
