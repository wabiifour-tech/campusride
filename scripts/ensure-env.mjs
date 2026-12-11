// Ensures AUTH_SECRET and the VAPID Web Push keys exist before the server
// starts. The sandbox platform occasionally regenerates .env from its
// template on recycle, which silently drops AUTH_SECRET — every login then
// 500s. The secrets are persisted next to the database (which survives
// recycles) and restored into .env automatically whenever they go missing.
// VAPID keys MUST stay stable: if the keypair changed after a recycle, every
// stored push subscription would become undeliverable.
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'fs'
import { randomBytes } from 'crypto'
import { join } from 'path'
import { fileURLToPath } from 'url'
import { generateVAPIDKeys } from 'web-push'

// Project root (this script lives in <root>/scripts). Works from any
// checkout location — no hardcoded home paths.
const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const ENV = join(ROOT, '.env')
const KEYFILE = join(ROOT, 'db/.auth_secret')
const VAPID_PUB_FILE = join(ROOT, 'db/.vapid_public')
const VAPID_PRIV_FILE = join(ROOT, 'db/.vapid_private')
const OWNER_CODE_FILE = join(ROOT, 'db/.owner_code')

let secret = ''
if (existsSync(KEYFILE)) {
  secret = readFileSync(KEYFILE, 'utf8').trim()
}
if (!secret || secret.length < 16) {
  secret = randomBytes(32).toString('hex')
  writeFileSync(KEYFILE, secret + '\n', { mode: 0o600 })
}

const env = existsSync(ENV) ? readFileSync(ENV, 'utf8') : ''
if (!/^AUTH_SECRET=/m.test(env)) {
  appendFileSync(ENV, `AUTH_SECRET=${secret}\n`)
  console.log('[ensure-env] AUTH_SECRET restored into .env')
} else if (!env.includes(`AUTH_SECRET=${secret}`)) {
  // .env carries a different secret than the persisted one — keep .env's
  // (it may have been set intentionally) and sync it to the keyfile.
  const current = env.match(/^AUTH_SECRET=(.+)$/m)[1].trim()
  if (current.length >= 16) {
    writeFileSync(KEYFILE, current + '\n', { mode: 0o600 })
  } else {
    const fixed = env.replace(/^AUTH_SECRET=.*$/m, `AUTH_SECRET=${secret}`)
    writeFileSync(ENV, fixed)
    console.log('[ensure-env] AUTH_SECRET fixed in .env')
  }
}

// ---- VAPID keys for Web Push (background notifications) ----
// Generated once, persisted in db/ (survives recycles), mirrored into .env.
// The private key NEVER leaves the server: it is only read by the backend
// push helper (src/lib/rundrive/push.ts) when signing deliveries.
function ensureVapid() {
  let pub = existsSync(VAPID_PUB_FILE) ? readFileSync(VAPID_PUB_FILE, 'utf8').trim() : ''
  let priv = existsSync(VAPID_PRIV_FILE) ? readFileSync(VAPID_PRIV_FILE, 'utf8').trim() : ''
  if (!pub || !priv) {
    const keys = generateVAPIDKeys()
    pub = keys.publicKey
    priv = keys.privateKey
    writeFileSync(VAPID_PUB_FILE, pub + '\n', { mode: 0o600 })
    writeFileSync(VAPID_PRIV_FILE, priv + '\n', { mode: 0o600 })
    console.log('[ensure-env] generated new VAPID keypair for Web Push')
  }
  let e = readFileSync(ENV, 'utf8')
  if (!/^VAPID_PUBLIC_KEY=/m.test(e)) {
    appendFileSync(ENV, `VAPID_PUBLIC_KEY=${pub}\n`)
    console.log('[ensure-env] VAPID_PUBLIC_KEY restored into .env')
  } else if (!e.includes(`VAPID_PUBLIC_KEY=${pub}`)) {
    e = e.replace(/^VAPID_PUBLIC_KEY=.*$/m, `VAPID_PUBLIC_KEY=${pub}`)
    writeFileSync(ENV, e)
    console.log('[ensure-env] VAPID_PUBLIC_KEY fixed in .env')
  }
  if (!/^VAPID_PRIVATE_KEY=/m.test(e)) {
    appendFileSync(ENV, `VAPID_PRIVATE_KEY=${priv}\n`)
    console.log('[ensure-env] VAPID_PRIVATE_KEY restored into .env')
  } else if (!e.includes(`VAPID_PRIVATE_KEY=${priv}`)) {
    e = e.replace(/^VAPID_PRIVATE_KEY=.*$/m, `VAPID_PRIVATE_KEY=${priv}`)
    writeFileSync(ENV, e)
    console.log('[ensure-env] VAPID_PRIVATE_KEY fixed in .env')
  }
}
ensureVapid()

// ---- Owner & Developer Console code ----
// Generated once, persisted in db/ (survives recycles), mirrored into .env
// as RD_OWNER_CODE. NEVER sent to any client — it is only compared
// server-side (constant-time) when someone claims owner access.
;(() => {
  let code = existsSync(OWNER_CODE_FILE) ? readFileSync(OWNER_CODE_FILE, 'utf8').trim() : ''
  if (!code || code.length < 16) {
    code = randomBytes(24).toString('hex')
    writeFileSync(OWNER_CODE_FILE, code + '\n', { mode: 0o600 })
    console.log('[ensure-env] generated new owner code (RD_OWNER_CODE)')
  }
  let e = readFileSync(ENV, 'utf8')
  if (!/^RD_OWNER_CODE=/m.test(e)) {
    appendFileSync(ENV, `RD_OWNER_CODE=${code}\n`)
    console.log('[ensure-env] RD_OWNER_CODE restored into .env')
  } else if (!e.includes(`RD_OWNER_CODE=${code}`)) {
    e = e.replace(/^RD_OWNER_CODE=.*$/m, `RD_OWNER_CODE=${code}`)
    writeFileSync(ENV, e)
    console.log('[ensure-env] RD_OWNER_CODE fixed in .env')
  }
})()
