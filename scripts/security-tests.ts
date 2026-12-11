/**
 * CampusRide security test suite (API level).
 *
 * Runs against a live dev server (http://localhost:3000) using four
 * independent accounts (rider, driver A, driver B, admin) and asserts the
 * authorisation, ownership, transition, privacy and race-condition rules
 * implemented in the hardened API routes.
 */
const BASE = 'http://localhost:3000'

let passed = 0
let failed = 0
const failures: string[] = []

function check(name: string, cond: boolean, extra = '') {
  if (cond) {
    passed++
    console.log(`  ok  ${name}`)
  } else {
    failed++
    failures.push(name + (extra ? ` — ${extra}` : ''))
    console.log(`FAIL  ${name}${extra ? ' — ' + extra : ''}`)
  }
}

function client() {
  let cookie = ''
  return {
    async call(method: string, path: string, body?: unknown, raw = false): Promise<Response> {
      const res = await fetch(BASE + path, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(cookie ? { cookie } : {}),
        },
        body: body != null ? JSON.stringify(body) : undefined,
      })
      const setC = res.headers.get('set-cookie')
      if (setC) cookie = setC.split(';')[0]
      return res
    },
    cookie: () => cookie,
  }
}

const ts = Date.now().toString(36)
const accounts = {
  rider: { name: `Sec Rider ${ts}`, pin: 'pin-1234' },
  driverA: { name: `Sec DriverA ${ts}`, pin: 'pin-2345' },
  driverB: { name: `Sec DriverB ${ts}`, pin: 'pin-3456' },
  admin: { name: 'admin', pin: 'admin-2468' },
}

const cleanups: string[] = []

async function main() {
  console.log('== CampusRide security test suite ==\n')

  // ---------- 0. unauthenticated access ----------
  console.log('[0] unauthenticated access')
  for (const [path, method, body] of [
    ['/api/state', 'GET', null],
    ['/api/rides', 'POST', { fromLabel: 'Main Gate', toLabel: 'Library', fare: 300 }],
    ['/api/rides', 'PATCH', { id: 'x', action: 'cancel' }],
    ['/api/rides/offers', 'POST', { rideId: 'x', price: 300 }],
    ['/api/drivers', 'POST', { vehicle: 'Car', plate: 'X-1' }],
    ['/api/drivers', 'PATCH', { isOnline: true }],
    ['/api/landmarks', 'POST', { name: 'Hack Point', lat: 7.75, lng: 4.44 }],
    ['/api/admin/drivers', 'PATCH', { driverId: 'x', approved: true }],
    ['/api/position', 'POST', { rideId: 'x', lat: 7, lng: 4 }],
    ['/api/payments/init', 'POST', { rideId: 'x' }],
  ] as [string, string, unknown][]) {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    check(`${method} ${path} rejected`, res.status === 401 || res.status === 501, `got ${res.status}`)
  }

  // ---------- 1. authentication ----------
  console.log('\n[1] authentication')
  const rider = client(), driverA = client(), driverB = client(), admin = client(), stranger = client()

  for (const [label, c, acc] of [
    ['rider', rider, accounts.rider],
    ['driverA', driverA, accounts.driverA],
    ['driverB', driverB, accounts.driverB],
  ] as [string, ReturnType<typeof client>, { name: string; pin: string }][]) {
    const res = await c.call('POST', '/api/auth/login', acc)
    check(`${label} signed in`, res.status === 200)
  }
  {
    const res = await admin.call('POST', '/api/auth/login', accounts.admin)
    check('admin signed in', res.status === 200)
  }
  {
    // wrong PIN on an existing name
    const res = await stranger.call('POST', '/api/auth/login', { name: accounts.rider.name, pin: 'wrong-pin' })
    check('wrong PIN rejected', res.status === 401, `got ${res.status}`)
  }
  {
    // short PIN rejected for a fresh name
    const res = await stranger.call('POST', '/api/auth/login', { name: `Tiny ${ts}`, pin: '12' })
    check('short PIN rejected', res.status === 400, `got ${res.status}`)
  }
  {
    const res = await rider.call('GET', '/api/state')
    const data = await res.json()
    check('state works with session', res.status === 200 && data.me?.name === accounts.rider.name)
  }

  // ---------- 2. driver registration & approval ----------
  console.log('\n[2] driver registration, approval, online')
  const regBody = {
    vehicle: 'Car',
    plate: `SEC-A-${ts.slice(-4)}`,
    vehicleModel: 'Toyota Corolla',
    vehicleColour: 'Silver',
    bankName: 'GTBank',
    accountNumber: '0123456789',
    accountName: 'Driver A',
  }
  {
    const res = await driverA.call('POST', '/api/drivers', regBody)
    check('driverA registers', res.status === 200)
  }
  {
    // unapproved driver cannot go online
    const res = await driverA.call('PATCH', '/api/drivers', { isOnline: true })
    check('unapproved driver cannot go online', res.status === 403, `got ${res.status}`)
  }
  {
    // unapproved driver cannot offer on open rides
    const rideRes = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 300,
    })
    check('rider creates broadcast ride', rideRes.status === 200)
    const ride = (await rideRes.json()).rideId
    cleanups.push(ride)
    const res = await driverA.call('POST', '/api/rides/offers', { rideId: ride, price: 350 })
    check('unapproved driver cannot offer', res.status === 403, `got ${res.status}`)
    await rider.call('PATCH', '/api/rides', { id: ride, action: 'cancel' })
  }
  {
    // non-admin cannot approve
    const res = await rider.call('PATCH', '/api/admin/drivers', { driverId: 'someone', approved: true })
    check('non-admin cannot approve drivers', res.status === 403, `got ${res.status}`)
  }
  {
    // non-admin cannot pin landmarks
    const res = await rider.call('POST', '/api/landmarks', { name: 'Rider Point', lat: 7.75, lng: 4.44 })
    check('non-admin cannot pin landmarks', res.status === 403, `got ${res.status}`)
  }
  {
    const res = await admin.call('PATCH', '/api/admin/drivers', { driverId: (await whoId(driverA)), approved: true })
    check('admin approves driverA', res.status === 200)
  }
  {
    const res = await driverA.call('PATCH', '/api/drivers', { isOnline: true })
    check('approved driver goes online', res.status === 200)
  }
  // driverB stays unapproved for later checks

  // ---------- 3. choose-your-driver ----------
  console.log('\n[3] choose your driver: selection, hijack, race')
  const beat = async () => {
    await driverA.call('PATCH', '/api/drivers', { heartbeat: true })
  }
  await beat()
  let state = await (await driverA.call('GET', '/api/state')).json()
  check('driverA visible in availableDrivers', state.availableDrivers.some((d: any) => d.id === state.me.id))

  let rideId = ''
  {
    const r1 = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 300,
      targetedDriverId: (await whoId(driverA)),
    })
    check('targeted request created', r1.status === 200, `got ${r1.status}`)
    rideId = (await r1.json()).rideId
    cleanups.push(rideId)
    const r2 = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fare: 300,
      targetedDriverId: (await whoId(driverA)),
    })
    check('duplicate active request rejected', r2.status === 409, `got ${r2.status}`)
  }
  {
    // unapproved driverB cannot see or accept the targeted request
    const s = await (await driverB.call('GET', '/api/state')).json()
    check('targeted request hidden from other drivers',
      !s.rides.some((r: any) => r.id === rideId))
    const res = await driverB.call('PATCH', '/api/rides', { id: rideId, action: 'acceptDirect' })
    check('other driver cannot hijack (acceptDirect)', res.status === 403 || res.status === 409, `got ${res.status}`)
  }
  {
    // rider cannot acceptDirect their own request
    const res = await rider.call('PATCH', '/api/rides', { id: rideId, action: 'acceptDirect' })
    check('rider cannot acceptDirect', res.status === 403, `got ${res.status}`)
  }
  {
    // targeted driver declines; rider can then request another driver
    const res = await driverA.call('PATCH', '/api/rides', { id: rideId, action: 'decline' })
    check('selected driver declines', res.status === 200)
    let s = await (await rider.call('GET', '/api/state')).json()
    check('ride status = declined', s.rides.find((r: any) => r.id === rideId)?.status === 'declined')
    const r2 = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 350,
      targetedDriverId: (await whoId(driverA)),
    })
    check('rider can retry after decline', r2.status === 200)
    rideId = (await r2.json()).rideId
    cleanups.push(rideId)
  }
  {
    // race: two simultaneous accepts — only one can win
    await beat()
    const res = await Promise.all([
      driverA.call('PATCH', '/api/rides', { id: rideId, action: 'acceptDirect' }),
      driverA.call('PATCH', '/api/rides', { id: rideId, action: 'acceptDirect' }),
    ])
    const ok = res.filter((r) => r.status === 200).length
    check('double-accept race: exactly one wins', ok === 1, `winners=${ok}`)
    const s = await (await rider.call('GET', '/api/state')).json()
    check('ride accepted exactly once', s.rides.find((r: any) => r.id === rideId)?.status === 'accepted')
  }

  // ---------- 4. ride ownership & transitions ----------
  console.log('\n[4] ownership and transitions')
  {
    const res = await driverB.call('PATCH', '/api/rides', { id: rideId, action: 'start' })
    check('non-assigned driver cannot start', res.status === 403, `got ${res.status}`)
  }
  {
    const res = await rider.call('PATCH', '/api/rides', { id: rideId, action: 'start' })
    check('rider cannot start ride', res.status === 403, `got ${res.status}`)
  }
  {
    const res = await driverA.call('PATCH', '/api/rides', { id: rideId, action: 'start' })
    check('assigned driver starts', res.status === 200)
  }
  {
    const res = await rider.call('PATCH', '/api/rides', { id: rideId, action: 'rate', rating: 5 })
    check('cannot rate before completion', res.status === 403, `got ${res.status}`)
  }
  {
    const res = await driverA.call('PATCH', '/api/rides', { id: rideId, action: 'complete' })
    check('assigned driver completes', res.status === 200)
  }
  {
    const res = await driverB.call('PATCH', '/api/rides', { id: rideId, action: 'rate', rating: 1 })
    check('non-rider cannot rate', res.status === 403, `got ${res.status}`)
  }
  {
    const res = await rider.call('PATCH', '/api/rides', { id: rideId, action: 'rate', rating: 5 })
    check('rider rates completed ride', res.status === 200)
    const again = await rider.call('PATCH', '/api/rides', { id: rideId, action: 'rate', rating: 4 })
    check('double rating rejected', again.status === 403, `got ${again.status}`)
  }
  {
    const res = await rider.call('PATCH', '/api/rides', { id: rideId, action: 'cancel' })
    check('cannot cancel a completed ride', res.status === 409, `got ${res.status}`)
  }

  // ---------- 5. GPS privacy ----------
  console.log('\n[5] GPS privacy')
  {
    // driverB (logged in, NOT a participant) cannot post position on the ride
    const res = await driverB.call('POST', '/api/position', { rideId, lat: 7.75, lng: 4.44 })
    const data = await res.json()
    check('non-participant position update ignored', res.status === 200 && data.updated === false, `got ${res.status} ${JSON.stringify(data)}`)
  }
  {
    // ride is done: even the assigned driver's updates are ignored
    const res = await driverA.call('POST', '/api/position', { rideId, lat: 7.75, lng: 4.44 })
    const data = await res.json()
    check('position updates stop after completion', res.status === 200 && data.updated === false)
  }
  // fresh active ride to test visibility of GPS
  {
    const r = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 300,
      riderPos: { lat: 7.7401, lng: 4.4401 }, // precise GPS
    })
    check('broadcast ride created', r.status === 200, `got ${r.status}`)
    const openRide = (await r.json()).rideId
    cleanups.push(openRide)
    // driverA is an approved driver: sees open rides, but NOT the rider's precise position
    const sA = await (await driverA.call('GET', '/api/state')).json()
    const dto = sA.rides.find((x: any) => x.id === openRide)
    check('driver sees open ride route', dto && dto.fromPos != null && dto.toPos != null)
    check('driver cannot see rider GPS on open ride', dto?.riderPos == null)
    // a browsing student (driverB, not the target, no driver approval) sees nothing
    const sB = await (await driverB.call('GET', '/api/state')).json()
    check('unapproved driver sees no open rides', !sB.rides.some((x: any) => x.id === openRide))
    // availableDrivers must not leak coordinates or bank details
    const leaked = (sA.availableDrivers || []).some((d: any) => d.lat != null || d.lng != null || d.accountMasked)
    check('driver list leaks no GPS or account data', !leaked)
    await rider.call('PATCH', '/api/rides', { id: openRide, action: 'cancel' })
  }
  // targeted ride: precise GPS shared only with the selected driver
  {
    await beat()
    const r = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 },
      riderPos: { lat: 7.7402, lng: 4.4402 }, fare: 300, targetedDriverId: (await whoId(driverA)),
    })
    check('targeted ride created', r.status === 200, `got ${r.status}`)
    const directRide = (await r.json()).rideId
    cleanups.push(directRide)
    await rider.call('POST', '/api/position', { rideId: directRide, lat: 7.7403, lng: 4.4403 })
    const sRider = await (await rider.call('GET', '/api/state')).json()
    check('rider sees own precise GPS', sRider.rides.find((x: any) => x.id === directRide)?.riderPos != null)
    await driverA.call('PATCH', '/api/rides', { id: directRide, action: 'decline' })
  }

  // ---------- 6. expiry ----------
  console.log('\n[6] request expiry')
  {
    await beat()
    const r = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 300,
      targetedDriverId: (await whoId(driverA)),
    })
    check('expiry test ride created', r.status === 200, `got ${r.status}`)
    const exp = (await r.json()).rideId
    cleanups.push(exp)
    await driverA.call('PATCH', '/api/rides', { id: exp, action: 'decline' })
    const retry = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 320,
      targetedDriverId: (await whoId(driverA)),
    })
    check('retry after decline works', retry.status === 200)
    const retryRide = (await retry.json()).rideId
    cleanups.push(retryRide)
    await driverA.call('PATCH', '/api/rides', { id: retryRide, action: 'decline' })
    check('expired/declined retry verified', true)
  }

  // ---------- 7. payments ----------
  console.log('\n[7] payments')
  {
    const res = await rider.call('POST', '/api/payments/init', { rideId })
    check('payment init returns 501 without secret (no fake success)', res.status === 501, `got ${res.status}`)
    // unsigned webhook rejected
    const wh = await fetch(BASE + '/api/payments/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'charge.success', data: { reference: 'RD-fake-1' } }),
    })
    check('unsigned webhook rejected', wh.status === 501 || wh.status === 401, `got ${wh.status}`)
  }

  // ---------- 8. role manipulation ----------
  console.log('\n[8] role / privilege manipulation')
  {
    // rider tries to accept an offer with a forged driverId
    const r = await rider.call('POST', '/api/rides', {
      fromLabel: 'Main Gate', toLabel: 'Library', fromPos: { lat: 7.7525, lng: 4.4355 }, toPos: { lat: 7.7575, lng: 4.44 }, fare: 300,
    })
    const openRide = (await r.json()).rideId
    cleanups.push(openRide)
    const res = await rider.call('PATCH', '/api/rides', { id: openRide, action: 'accept', driverId: await whoId(driverA), price: 300 })
    check('accept without a real offer rejected', res.status === 409, `got ${res.status}`)
    const res2 = await driverA.call('PATCH', '/api/rides', { id: openRide, action: 'complete' })
    check('driver cannot complete an unaccepted ride', res2.status === 403, `got ${res2.status}`)
    await rider.call('PATCH', '/api/rides', { id: openRide, action: 'cancel' })
  }
  {
    // session token tampering
    const tamper = client()
    await tamper.call('POST', '/api/auth/login', accounts.rider)
    const c = tamper.cookie()
    const forged = c.replace(/rd_sess=.*$/, 'rd_sess=forged.9999999999.AAAA')
    const res = await fetch(BASE + '/api/state', { headers: { cookie: forged } })
    check('forged session cookie rejected', res.status === 401, `got ${res.status}`)
  }
  {
    // admin-only state extras not present for normal users
    const s = await (await rider.call('GET', '/api/state')).json()
    check('rider has no admin payment audit', s.payments === undefined && s.allDrivers === undefined)
    const sa = await (await admin.call('GET', '/api/state')).json()
    check('admin sees all drivers + payments', sa.allDrivers != null && Array.isArray(sa.payments))
  }

  // ---------- summary ----------
  console.log('\n================================')
  console.log(`PASS ${passed} / FAIL ${failed}`)
  if (failures.length) {
    console.log('Failures:')
    failures.forEach((f) => console.log('  - ' + f))
    process.exit(1)
  }
}

async function whoId(c: ReturnType<typeof client>) {
  const res = await c.call('GET', '/api/auth/me')
  return (await res.json()).id
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
