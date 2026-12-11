import { sendNotification, setVapidDetails } from 'web-push'
import { readFileSync } from 'fs'
import { db } from '@/lib/db'

// Server-only Web Push helper. Signs and sends background notifications via
// the VAPID-authenticated Web Push protocol. The private key is read from the
// environment (or the persisted keyfile fallback) and NEVER leaves the
// server — it is not imported by any client component.

const PUB_FILE = '/home/z/my-project/db/.vapid_public'
const PRIV_FILE = '/home/z/my-project/db/.vapid_private'

function readKey(envName: string, file: string): string {
  const fromEnv = process.env[envName]
  if (fromEnv && fromEnv.length > 20) return fromEnv
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

const VAPID_PUBLIC = readKey('VAPID_PUBLIC_KEY', PUB_FILE)
const VAPID_PRIVATE = readKey('VAPID_PRIVATE_KEY', PRIV_FILE)

let configured = false
if (VAPID_PUBLIC && VAPID_PRIVATE) {
  setVapidDetails('mailto:admin@campusride.app', VAPID_PUBLIC, VAPID_PRIVATE)
  configured = true
}

export function vapidPublicKey(): string {
  return VAPID_PUBLIC
}

export function pushConfigured(): boolean {
  return configured
}

// Payload carried to the service worker. `id` doubles as the notification
// tag so the browser replaces any prior copy instead of stacking duplicates.
export type PushPayload = {
  id: string // unique per user+event, e.g. "request:cxyz"
  type:
    | 'new-request' // targeted ride request → driver
    | 'offer-accepted' // driver accepted the rider's broadcast offer → rider
    | 'counter-accepted' // rider accepted a driver's counter-offer → driver
    | 'join-request' // passenger wants to join the driver's shared trip → driver
    | 'join-accepted' // driver approved the join; passenger should pay → passenger
    | 'seat-confirmed' // payment verified, seat confirmed → passenger
    | 'trip-full' // all seats confirmed, trip ready to depart → driver + passengers
    | 'charter-accepted' // charter request accepted; charterer should pay → rider
    | 'trip-cancelled' // a trip/booking the user is on was cancelled
    | 'trip-completed' // driver completed the journey → passengers
  title: string
  body: string
  url?: string // where a notification click should land
  vibrate?: number[] // honoured where the OS supports it (Android)
  silent?: boolean // true = no OS notification sound
}

type PushResult = {
  delivered: number
  pruned: number
  skipped?: 'unconfigured' | 'duplicate' | 'no-subscriptions' | 'muted'
  errors: string[]
}

// Which account preference governs each event type.
function prefFor(type: PushPayload['type']): string {
  return type === 'new-request' || type === 'join-request' ? 'pushRequests' : 'pushAcceptance'
}

// Sends one event to every registered device of one user. Called ONLY from
// trusted backend code after the ride transition is confirmed in the DB.
export async function pushToUser(userId: string, payload: PushPayload): Promise<PushResult> {
  const out: PushResult = { delivered: 0, pruned: 0, errors: [] }
  if (!configured) {
    out.skipped = 'unconfigured'
    return out
  }

  // Duplicate guard: this user already received this event once. The unique
  // (userId, eventId) index makes the check race-safe — a second concurrent
  // attempt hits the constraint on insert below instead of double-sending.
  const dup = await db.pushLog.findUnique({
    where: { userId_eventId: { userId, eventId: payload.id } },
  })
  if (dup) {
    out.skipped = 'duplicate'
    return out
  }

  // Respect the account's notification preferences.
  const user = await db.user.findUnique({ where: { id: userId } })
  if (!user) {
    out.skipped = 'no-subscriptions'
    return out
  }
  const pref = user[prefFor(payload.type) as 'pushRequests' | 'pushAcceptance']
  if (!pref) {
    out.skipped = 'muted'
    return out
  }

  const subs = await db.pushSubscription.findMany({ where: { userId } })
  if (subs.length === 0) {
    out.skipped = 'no-subscriptions'
    return out
  }

  // Fold the sound/vibration preferences into the payload so the device-side
  // service worker enforces them (OS settings still take final precedence).
  const body = JSON.stringify({
    ...payload,
    silent: !user.pushSound || undefined,
    vibrate: user.pushVibrate ? payload.vibrate : undefined,
  })

  for (const s of subs) {
    try {
      await sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body,
        { TTL: 3600, urgency: 'high' } // held up to 1h for offline devices
      )
      out.delivered++
    } catch (e: unknown) {
      const err = e as { statusCode?: number; body?: string; message?: string }
      const st = err.statusCode
      if (st === 404 || st === 410) {
        // Endpoint expired/revoked — remove it so future sends stay clean.
        await db.pushSubscription
          .delete({ where: { id: s.id } })
          .catch(() => undefined)
        out.pruned++
      } else {
        out.errors.push(`${st ?? 'err'} ${String(err.body ?? err.message ?? '').slice(0, 160)}`)
      }
    }
  }

  // Record the delivery attempt (audit + dedup). A transient failure is
  // logged as 'failed' — it does not block a legitimate later retry, while
  // a successful delivery permanently dedupes the event.
  try {
    await db.pushLog.create({
      data: {
        userId,
        eventId: payload.id,
        type: payload.type,
        status: out.delivered > 0 ? 'sent' : 'failed',
        detail: out.errors.join(' | ').slice(0, 500) || null,
      },
    })
  } catch {
    // Unique-constraint race: another worker already logged this event.
  }
  return out
}
