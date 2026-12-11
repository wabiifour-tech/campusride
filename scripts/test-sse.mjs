// SSE realtime verification. Run: node scripts/test-sse.mjs http://localhost:13002
const BASE = process.argv[2] || 'http://localhost:13002'
const TO = 8000
const log = (...a) => console.log('[' + new Date().toISOString().slice(11, 23) + ']', ...a)

async function api(method, url, token, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TO),
  })
  let json = null
  try { json = await res.json() } catch {}
  return { status: res.status, json }
}

async function main() {
  log('step1: rider+driver signup')
  const rider = await api('POST', '/api/auth/login', null, {
    name: 'SSE Test Rider ' + Date.now(), pin: '1234', mode: 'signup',
  })
  log('rider signup:', rider.status, JSON.stringify(rider.json)?.slice(0, 120))
  if (!rider.json?.token) throw new Error('rider signup failed')
  const drv = await api('POST', '/api/auth/login', null, {
    name: 'SSE Test Driver ' + Date.now(), pin: '1234', mode: 'signup',
  })
  log('driver signup:', drv.status)
  if (!drv.json?.token) throw new Error('driver signup failed')

  log('step2: cookie session')
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'SSE Cookie Rider ' + Date.now(), pin: '1234', mode: 'signup' }),
    signal: AbortSignal.timeout(TO),
  })
  // collect every set-cookie; keep the app session (rd_sess) AND any
  // platform/WAF cookies (acw_tc) so the proxy accepts the stream.
  const setCookies = login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie') || '']
  const jar = setCookies.map((c) => c.split(';')[0]).filter(Boolean)
  log('set-cookie jar:', jar.join(' | ') || '(none)')
  const cookie = jar.join('; ')
  if (!jar.some((c) => c.startsWith('rd_sess='))) throw new Error('no session cookie: ' + jar.join(' | '))

  log('step3: open SSE')
  const ac = new AbortController()
  const res = await fetch(BASE + '/api/events', {
    headers: { cookie },
    signal: ac.signal,
  })
  log('SSE status:', res.status, res.headers.get('content-type'))
  if (res.status !== 200) throw new Error('SSE open failed ' + res.status)

  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const events = []
  ;(async () => {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, i); buf = buf.slice(i + 2)
        if (frame.includes('event: hello')) { events.push({ type: 'hello', at: Date.now() }); log('frame: hello') }
        if (frame.startsWith('data:') || frame.includes('event: hello')) { if (frame.startsWith('data:')) { events.push({ type: 'tick', at: Date.now() }); log('frame: tick') } }
      }
    }
  })()

  await new Promise((r) => setTimeout(r, 1000))
  if (!events.some((e) => e.type === 'hello')) throw new Error('no hello frame')

  // step4: a real rider booking (the true "new ride request" realtime event)
  log('step4: rider books a ride (broadcast)')
  const st = await api('GET', '/api/state', rider.json.token)
  const lm = Object.values(st.json.landmarks || {}).filter((l) => l.lat && l.lng)
  const PICKUP = lm[0], DEST = lm[1]
  const pos = (l) => ({ lat: l.lat, lng: l.lng })
  const t0 = Date.now()
  const bk = await api('POST', '/api/rides', rider.json.token, {
    fromLabel: PICKUP.name, toLabel: DEST.name,
    fromPos: pos(PICKUP), toPos: pos(DEST), riderPos: pos(PICKUP),
    tripType: 'shared',
  })
  log('booking:', bk.status, JSON.stringify(bk.json)?.slice(0, 100))

  const tick = await new Promise((resolve) => {
    const deadline = Date.now() + 5000
    const iv = setInterval(() => {
      const t = events.find((e) => e.type === 'tick' && e.at > t0)
      if (t) { clearInterval(iv); resolve(t) }
      else if (Date.now() > deadline) { clearInterval(iv); resolve(null) }
    }, 25)
  })
  ac.abort()
  if (!tick) throw new Error('NO TICK within 5s')
  console.log(`\nTICK received in ${tick.at - t0}ms — REALTIME OK`)
  process.exit(0)
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1) })
