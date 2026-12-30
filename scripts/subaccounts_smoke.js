// Smoke test for /api/admin/subaccounts against a local server (sqlite).
// Seeds one admin + one driver, then exercises the auth guard, GET, the
// storage round-trip (via a fake subaccount record) and DELETE.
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
  return `${userId}.${exp}.${sign(`${userId}.${exp}`)}
`
}
const hashPin = (pin) => {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(pin, salt, 64).toString('hex')}`
}

async function main() {
  // seed
  await p.user.upsert({
    where: { id: 'test-admin-1' },
    update: {},
    create: { id: 'test-admin-1', name: 'Test Admin', isAdmin: true, pinHash: hashPin('2408') },
  })
  await p.user.upsert({
    where: { id: 'test-driver-1' },
    update: {},
    create: { id: 'test-driver-1', name: 'Smoke Driver', pinHash: hashPin('2408') },
  })
  await p.driver.upsert({
    where: { id: 'test-driver-1' },
    update: {},
    create: { id: 'test-driver-1', vehicle: 'Keke', plate: 'SMOKE-001', approved: true },
  })

  const tok = token('test-admin-1').trim()
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }

  const req = async (method, body) => {
    const res = await fetch(`${BASE}/api/admin/subaccounts`, {
      method,
      headers: H,
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json }
  }

  // 1. unauthenticated → 401
  const anon = await fetch(`${BASE}/api/admin/subaccounts`)
  console.log('1. anonymous GET status:', anon.status, anon.status === 401 ? 'PASS' : 'FAIL')

  // 2. GET with admin session
  const get1 = await req('GET')
  const driver1 = get1.json.drivers?.find((d) => d.id === 'test-driver-1')
  console.log(
    '2. admin GET:', get1.status,
    'gateway:', get1.json.gateway,
    'banks:', get1.json.banks?.length,
    'driver listed:', Boolean(driver1),
    get1.status === 200 && get1.json.gateway === null && driver1 && !driver1.subaccount
      ? 'PASS' : 'FAIL'
  )

  // 3. POST without gateway → 501 (cannot register without Flutterwave)
  const post = await req('POST', {
    driverId: 'test-driver-1', bankCode: '044', accountNumber: '0690000032',
    accountName: 'SMOKE DRIVER', phone: '08012345678',
  })
  console.log('3. POST without gateway:', post.status, post.status === 501 ? 'PASS' : 'FAIL')

  // 4. fake a registered subaccount (what POST stores after a gateway success)
  await p.setting.upsert({
    where: { key: 'fw_subacct:test-driver-1' },
    update: {},
    create: {
      key: 'fw_subacct:test-driver-1',
      value: JSON.stringify({
        id: 'RS_SMOKE123', numericId: 1, bankCode: '044', bankName: 'Access Bank',
        accountNumber: '0690000032', accountName: 'SMOKE DRIVER',
        email: 'smoke@localhost', phone: '08012345678', createdAt: Date.now(),
      }),
    },
  })
  const get2 = await req('GET')
  const driver2 = get2.json.drivers?.find((d) => d.id === 'test-driver-1')
  console.log(
    '4. storage round-trip (GET shows subaccount):',
    driver2?.subaccount?.id === 'RS_SMOKE123' ? 'PASS' : 'FAIL',
    '| chip data:', driver2?.subaccount?.bankName, driver2?.subaccount?.accountName
  )

  // 5. DELETE removes the record (gateway call is skipped gracefully without keys)
  const del = await req('DELETE', { driverId: 'test-driver-1' })
  const get3 = await req('GET')
  const driver3 = get3.json.drivers?.find((d) => d.id === 'test-driver-1')
  console.log(
    '5. DELETE:', del.status, JSON.stringify(del.json),
    driver3 && !driver3.subaccount ? 'PASS' : 'FAIL'
  )

  // cleanup
  await p.setting.deleteMany({ where: { key: 'fw_subacct:test-driver-1' } })
  console.log('cleaned up smoke data')
  await p.$disconnect()
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
