// Grants browser-level permissions (e.g. notifications) to an origin via the
// Chrome DevTools Protocol. Test tooling only.
//   PORT=9223 node scripts/cdp-grant.mjs <origin> notifications
const PORT = process.env.PORT || '9222'
const [, , origin, perms] = process.argv
if (!origin || !perms) {
  console.error(`usage: PORT=${PORT} node cdp-grant.mjs <origin> <perm1,perm2>`)
  process.exit(1)
}

const watchdog = setTimeout(() => {
  console.error('cdp-grant: timed out')
  process.exit(1)
}, 10000)

const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
const v = await res.json()
const ws = new WebSocket(v.webSocketDebuggerUrl)
let mid = 0

ws.onopen = () => {
  mid++
  ws.send(
    JSON.stringify({
      id: mid,
      method: 'Browser.grantPermissions',
      params: { origin, permissions: perms.split(',') },
    })
  )
}
ws.onerror = (e) => {
  console.error('ws error', e.message || e.type)
  process.exit(1)
}
ws.onmessage = (ev) => {
  const msg = JSON.parse(String(ev.data))
  if (msg.id === mid) {
    if (msg.error) {
      console.error('cdp error:', msg.error.message)
      process.exit(1)
    }
    console.log(`granted [${perms}] to ${origin} (port ${PORT})`)
    clearTimeout(watchdog)
    process.exit(0)
  }
}
