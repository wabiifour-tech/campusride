// Centralized notification gateway for CampusRide — Resend (email) + Termii (SMS).
//
// EVERY outbound message in the app goes through this file. No route or
// component may talk to a provider directly, so every send is templated,
// rate-limited, de-duplicated, retried and logged exactly once.
//
// Modes:
//   live    — messages really go out (requires RESEND_API_KEY / TERMII_API_KEY
//             in server env; a channel without its key silently falls back
//             to dry-run for that channel).
//   dry-run  — nothing is sent. The send is simulated, logged, and (for OTP
//             only) the code is returned to the caller so the dev UI can
//             show it. This is the default and the safe state.
//
// Security: API keys only ever live in server-side env vars — they never
// reach the client, the URL, or the database. Message bodies containing OTP
// codes are NEVER stored in notification logs (templates flagged `redacted`).
import { db } from '@/lib/db'
import { validContact } from './otp'

// ---------------------------------------------------------------------------
// Types & defaults

export type Channel = 'email' | 'sms'
export type SendStatus =
  | 'sent' | 'delivered' | 'failed' | 'skipped' | 'duplicate' | 'rate_limited'

export type TemplateDef = {
  key: string
  channel: Channel
  subject: string
  body: string
  purpose: string
  redacted?: boolean // body carries an OTP — never log it
}

// Built-in templates. The admin dashboard can edit these in the DB
// (NotificationTemplate rows override the defaults below key-by-key).
export const DEFAULT_TEMPLATES: TemplateDef[] = [
  // ---- Transactional email (Resend) ----
  {
    key: 'signup_rider',
    channel: 'email',
    subject: 'Welcome to CampusRide, {{name}}',
    body: 'Hi {{name}},\n\nYour CampusRide rider account is ready. Name your fare, watch drivers accept live, and ride safely on campus.\n\n— The CampusRide Transport Team',
    purpose: 'Passenger registration confirmation',
  },
  {
    key: 'signup_driver',
    channel: 'email',
    subject: 'Your CampusRide driver profile is registered, {{name}}',
    body: 'Hi {{name}},\n\nWe have your driver profile ({{vehicle}}, plate {{plate}}). The transport office reviews new drivers before you can go online — you will see the approval in your dashboard.\n\n— The CampusRide Transport Team',
    purpose: 'Driver registration confirmation',
  },
  {
    key: 'ride_booked',
    channel: 'email',
    subject: 'CampusRide: your ride request is live',
    body: 'Hi {{name}},\n\nYour ride request ({{from}} → {{to}} at ₦{{fare}}) is now live. We will email you the moment a driver accepts.\n\n— CampusRide',
    purpose: 'Ride booking confirmation',
  },
  {
    key: 'ride_accepted',
    channel: 'email',
    subject: 'CampusRide: {{driver}} accepted your ride',
    body: 'Hi {{name}},\n\n{{driver}} accepted your ride ({{from}} → {{to}}) for ₦{{price}}. Head to your pickup point.\n\n— CampusRide',
    purpose: 'Driver acceptance notification',
  },
  {
    key: 'ride_completed',
    channel: 'email',
    subject: 'CampusRide: trip completed — ₦{{price}}',
    body: 'Hi {{name}},\n\nYour trip ({{from}} → {{to}}) is completed at ₦{{price}} with {{driver}}. Rate your driver in the app.\n\nThank you for riding CampusRide.',
    purpose: 'Ride completion notification',
  },
  {
    key: 'password_reset_otp',
    channel: 'email',
    subject: 'Your CampusRide password reset code',
    body: 'Hi {{name}},\n\nYour CampusRide password reset code is: {{code}}\n\nIt expires in 10 minutes. If you did not ask for this, ignore this email — your password stays unchanged.',
    purpose: 'Password reset code',
    redacted: true,
  },
  {
    key: 'password_changed',
    channel: 'email',
    subject: 'Your CampusRide password was changed',
    body: 'Hi {{name}},\n\nYour CampusRide password was just changed. If this was not you, reset it immediately with the "Forgot password?" link.\n\n— CampusRide account security',
    purpose: 'Account security notification',
  },
  {
    key: 'otp_email',
    channel: 'email',
    subject: 'Your CampusRide verification code',
    body: 'Hi {{name}},\n\nYour CampusRide account verification code is: {{code}}\n\nIt expires in 10 minutes.',
    purpose: 'Account creation verification code',
    redacted: true,
  },
  // ---- SMS (Termii) ----
  {
    key: 'otp_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide: your verification code is {{code}}. It expires in 10 minutes. Never share this code.',
    purpose: 'Phone number OTP verification',
    redacted: true,
  },
  {
    key: 'password_reset_otp_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide: your password reset code is {{code}}. It expires in 10 min. If this was not you, ignore this.',
    purpose: 'Password reset code (SMS)',
    redacted: true,
  },
  {
    key: 'ride_request_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide: {{rider}} requests a ride {{from}} → {{to}} for ₦{{fare}}. Open your CampusRide dashboard to accept.',
    purpose: 'Ride request notification',
  },
  {
    key: 'ride_accepted_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide: {{driver}} accepted your ride ({{from}} → {{to}}, ₦{{price}}). Meet at your pickup point.',
    purpose: 'Driver acceptance notification',
  },
  {
    key: 'driver_arrival_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide: your driver has arrived and the trip {{from}} → {{to}} has started. Enjoy the ride!',
    purpose: 'Driver arrival notification',
  },
  {
    key: 'ride_cancelled_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide: the ride {{from}} → {{to}} was cancelled by the rider. It is no longer waiting for you.',
    purpose: 'Ride cancellation notification',
  },
  {
    key: 'security_alert_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide security: your password was just changed. If this was not you, reset it now with "Forgot password?".',
    purpose: 'Account security alert',
  },
  // ---- Admin test sends ----
  {
    key: 'test_email',
    channel: 'email',
    subject: 'CampusRide test message',
    body: 'Hi {{name}},\n\nThis is a test message from the CampusRide notification gateway. If you can read this, the email pipeline works end to end.\n\n— CampusRide',
    purpose: 'Admin test email',
  },
  {
    key: 'test_sms',
    channel: 'sms',
    subject: '',
    body: 'CampusRide test: the SMS pipeline works end to end, {{name}}.',
    purpose: 'Admin test SMS',
  },
]

// ---------------------------------------------------------------------------
// Config & capabilities

export type GatewayConfig = {
  mode: 'dry-run' | 'live'
  fromEmail: string
  smsSender: string
  retries: number
  ratePerHour: number
  emailReady: boolean // live email possible (mode live + RESEND_API_KEY set)
  smsReady: boolean
}

export async function getGatewayConfig(): Promise<GatewayConfig> {
  let row = await db.notificationConfig.findUnique({ where: { id: 'main' } })
  if (!row) {
    row = await db.notificationConfig.create({ data: { id: 'main' } })
  }
  const mode = row.mode === 'live' ? 'live' : 'dry-run'
  return {
    mode,
    fromEmail: row.fromEmail,
    smsSender: row.smsSender,
    retries: Math.max(0, Math.min(5, row.retries)),
    ratePerHour: Math.max(1, Math.min(60, row.ratePerHour)),
    emailReady: mode === 'live' && !!process.env.RESEND_API_KEY,
    smsReady: mode === 'live' && !!process.env.TERMII_API_KEY,
  }
}

// ---------------------------------------------------------------------------
// Template rendering

function render(tpl: string, vars: Record<string, unknown>): string {
  return tpl.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => String(vars[k] ?? ''))
}

async function getTemplate(key: string): Promise<TemplateDef | null> {
  const row = await db.notificationTemplate.findUnique({ where: { key } })
  if (row) {
    if (!row.enabled) return null
    return {
      key: row.key,
      channel: row.channel as Channel,
      subject: row.subject,
      body: row.body,
      purpose: key,
      redacted: row.redacted,
    }
  }
  return DEFAULT_TEMPLATES.find((t) => t.key === key) ?? null
}

// ---------------------------------------------------------------------------
// Recipient helpers

const maskEmail = (v: string) => v.replace(/^(.).*(@.*)$/, (_, a, b) => `${a}•••${b}`)
const maskPhone = (v: string) =>
  v.length > 4 ? `${'•'.repeat(Math.max(0, v.length - 4))}${v.slice(-4)}` : v

export function maskRecipient(contact: string): string {
  return contact.includes('@') ? maskEmail(contact) : maskPhone(contact)
}

// ---------------------------------------------------------------------------
// Rate limiting (in-memory sliding window, per recipient)

type Bucket = number[]
const g = globalThis as unknown as { __rd_notify_buckets?: Map<string, Bucket> }
g.__rd_notify_buckets ||= new Map<string, Bucket>()
const buckets = g.__rd_notify_buckets

function rateLimited(recipient: string, perHour: number): boolean {
  const now = Date.now()
  const arr = (buckets.get(recipient) ?? []).filter((t) => now - t < 3_600_000)
  if (arr.length >= perHour) {
    buckets.set(recipient, arr)
    return true
  }
  arr.push(now)
  buckets.set(recipient, arr)
  return false
}

// ---------------------------------------------------------------------------
// Providers (the ONLY network calls; both honour retry with backoff)

type ProviderResult = { ok: true; ref: string } | { ok: false; error: string }

async function postJSON(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  attempt: number
): Promise<Response> {
  // small backoff: 400ms, 800ms, 1600ms ... between retries
  if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * 2 ** (attempt - 1)))
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function sendViaResend(
  cfg: GatewayConfig,
  to: string,
  subject: string,
  text: string
): Promise<ProviderResult> {
  const key = process.env.RESEND_API_KEY!
  let lastErr = 'unknown error'
  for (let attempt = 0; attempt <= cfg.retries; attempt++) {
    try {
      const res = await postJSON(
        'https://api.resend.com/emails',
        { from: cfg.fromEmail, to: [to], subject, text },
        { authorization: `Bearer ${key}` },
        attempt
      )
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { id?: string }
        return { ok: true, ref: data.id ?? 'resend-no-id' }
      }
      lastErr = `HTTP ${res.status}`
      // 4xx (except 429) means the request itself is bad — do not retry.
      if (res.status < 500 && res.status !== 429) break
    } catch (e) {
      lastErr = e instanceof Error ? e.message : 'network error'
    }
  }
  return { ok: false, error: `resend: ${lastErr}` }
}

async function sendViaTermii(
  cfg: GatewayConfig,
  to: string,
  text: string
): Promise<ProviderResult> {
  const key = process.env.TERMII_API_KEY!
  let lastErr = 'unknown error'
  for (let attempt = 0; attempt <= cfg.retries; attempt++) {
    try {
      const res = await postJSON(
        'https://api.ng.termii.com/api/sms/send',
        {
          to,
          from: cfg.smsSender,
          sms: text,
          type: 'plain',
          channel: 'generic',
          api_key: key,
        },
        {},
        attempt
      )
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          message_id?: string
          messageId?: string
        }
        return { ok: true, ref: data.message_id ?? data.messageId ?? 'termii-no-id' }
      }
      lastErr = `HTTP ${res.status}`
      if (res.status < 500 && res.status !== 429) break
    } catch (e) {
      lastErr = e instanceof Error ? e.message : 'network error'
    }
  }
  return { ok: false, error: `termii: ${lastErr}` }
}

// ---------------------------------------------------------------------------
// Core send — every message in the app funnels through here

export type SendArgs = {
  templateKey: string
  to: string // email address or phone number
  userId?: string
  vars?: Record<string, unknown>
  dedupeKey?: string // e.g. `ride_accepted:<rideId>` — second send is skipped
  meta?: Record<string, unknown>
}

export type SendResult = {
  status: SendStatus
  logId?: string
  reason?: string
}

export async function sendNotification(args: SendArgs): Promise<SendResult> {
  const cfg = await getGatewayConfig()
  const tpl = await getTemplate(args.templateKey)
  if (!tpl) return { status: 'skipped', reason: 'template disabled or missing' }

  const contact = validContact(args.to)
  if (!contact) return { status: 'skipped', reason: 'invalid recipient' }
  // string (not the narrow union) so later `channel === 'sms'` checks are not
  // over-narrowed away by the email/phone comparison above.
  const channel: string = tpl.channel === 'email' ? 'email' : 'sms'
  // A phone channel must get a phone and an email channel an email — never
  // leak an OTP to whatever address the template did not target. (Contact
  // channels are 'email' | 'phone'; message channels 'email' | 'sms'.)
  const contactIsEmail = contact.channel === 'email'
  if ((channel === 'email') !== contactIsEmail) {
    return { status: 'skipped', reason: `recipient is not a ${channel} address` }
  }

  // Preferences: an account may have switched a channel off.
  if (args.userId) {
    const pref = await db.notificationPreference.findUnique({ where: { userId: args.userId } })
    if (pref && !(channel === 'email' ? pref.email : pref.sms)) {
      return { status: 'skipped', reason: 'recipient preference off' }
    }
  }

  const vars = { ...args.vars }
  const subject = render(tpl.subject, vars)
  const body = render(tpl.body, vars)

  // Duplicate prevention: a unique dedupeKey makes the second send a no-op.
  const log = await db.notificationLog
    .create({
      data: {
        channel,
        recipient: contact.value, // full recipient recorded per spec; shown only to admins
        userId: args.userId ?? null,
        templateKey: args.templateKey,
        purpose: tpl.purpose,
        status: 'queued',
        subject: channel === 'email' ? subject.slice(0, 200) : null,
        dedupeKey: args.dedupeKey ?? null,
        meta: args.meta ? JSON.stringify(args.meta).slice(0, 500) : null,
      },
    })
    .catch((e: unknown) => {
      // A unique violation on dedupeKey = this exact event was already sent.
      if (typeof e === 'object' && e && 'code' in e && (e as { code: string }).code === 'P2002') {
        return null
      }
      throw e
    })
  if (!log) return { status: 'duplicate', reason: 'already sent for this event' }

  if (rateLimited(contact.value, cfg.ratePerHour)) {
    await db.notificationLog.update({
      where: { id: log.id },
      data: { status: 'rate_limited', error: `over ${cfg.ratePerHour}/hour` },
    })
    return { status: 'rate_limited', reason: 'too many messages to this recipient' }
  }

  const live = channel === 'email' ? cfg.emailReady : cfg.smsReady
  if (!live) {
    // DRY-RUN: simulate a successful send. No network call, no real message.
    await db.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'sent',
        provider: 'dry-run',
        providerRef: `dry-${log.id.slice(0, 8)}`,
      },
    })
    return { status: 'sent', logId: log.id, reason: 'dry-run (simulated)' }
  }

  const result =
    channel === 'email'
      ? await sendViaResend(cfg, contact.value, subject, body)
      : await sendViaTermii(cfg, contact.value, body)

  if (result.ok) {
    await db.notificationLog.update({
      where: { id: log.id },
      data: { status: 'sent', provider: channel === 'email' ? 'resend' : 'termii', providerRef: result.ref },
    })
    return { status: 'sent', logId: log.id }
  }
  await db.notificationLog.update({
    where: { id: log.id },
    data: {
      status: 'failed',
      provider: channel === 'email' ? 'resend' : 'termii',
      error: result.error.slice(0, 300),
    },
  })
  return { status: 'failed', logId: log.id, reason: result.error }
}

// ---------------------------------------------------------------------------
// Public API — the five reusable functions

// 1. sendEmail — transactional email through Resend
export function sendEmail(args: SendArgs): Promise<SendResult> {
  return sendNotification({ ...args, templateKey: args.templateKey })
}

// 2. sendSMS — transactional SMS through Termii
export function sendSMS(args: SendArgs): Promise<SendResult> {
  return sendNotification(args)
}

// 3. sendOTP — deliver a 6-digit code over the recipient's channel.
//    The code itself is passed straight into the (redacted) template and is
//    never written to any log.
export async function sendOTP(opts: {
  name: string
  contact: string
  code: string
  purpose: 'signup' | 'reset'
}): Promise<SendResult> {
  const contact = validContact(opts.contact)
  if (!contact) return { status: 'skipped', reason: 'invalid recipient' }
  const tplKey =
    contact.channel === 'email'
      ? opts.purpose === 'reset'
        ? 'password_reset_otp'
        : 'otp_email'
      : opts.purpose === 'reset'
        ? 'password_reset_otp_sms'
        : 'otp_sms'
  return sendNotification({
    templateKey: tplKey,
    to: contact.value,
    vars: { name: opts.name, code: opts.code },
    dedupeKey: `otp:${opts.purpose}:${opts.name}:${Math.floor(Date.now() / 60_000)}`, // 1/minute per name+purpose
    meta: { purpose: opts.purpose, channel: contact.channel },
  })
}

// 4. sendRideNotification — one call covers every ride-lifecycle event.
//    Only sends to contacts that actually exist; anything else is skipped.
export type RideEvent =
  | 'ride_booked' | 'ride_requested' | 'ride_accepted'
  | 'driver_arrived' | 'ride_completed' | 'ride_cancelled'

export type RideNotifyCtx = {
  rideId: string
  event: RideEvent
  fromLabel: string
  toLabel: string
  fare: number
  price?: number | null
  riderName?: string
  riderContact?: string | null
  riderId?: string
  driverName?: string
  driverContact?: string | null
  driverId?: string
}

export async function sendRideNotification(ctx: RideNotifyCtx): Promise<SendResult[]> {
  const price = ctx.price ?? ctx.fare
  const out: SendResult[] = []

  const toRider = async (templateKey: string, extra: Record<string, unknown> = {}) => {
    if (!ctx.riderContact) return { status: 'skipped' as SendStatus, reason: 'no contact on file' }
    return sendNotification({
      templateKey,
      to: ctx.riderContact,
      userId: ctx.riderId,
      dedupeKey: `${ctx.event}:${templateKey}:${ctx.rideId}`,
      vars: {
        name: ctx.riderName ?? 'there',
        driver: ctx.driverName ?? 'Your driver',
        from: ctx.fromLabel,
        to: ctx.toLabel,
        fare: ctx.fare,
        price,
        ...extra,
      },
      meta: { rideId: ctx.rideId, event: ctx.event, to: 'rider' },
    })
  }
  const toDriver = async (templateKey: string, extra: Record<string, unknown> = {}) => {
    if (!ctx.driverContact) return { status: 'skipped' as SendStatus, reason: 'no contact on file' }
    return sendNotification({
      templateKey,
      to: ctx.driverContact,
      userId: ctx.driverId,
      dedupeKey: `${ctx.event}:${templateKey}:${ctx.rideId}`,
      vars: {
        rider: ctx.riderName ?? 'A rider',
        driver: ctx.driverName ?? 'Driver',
        from: ctx.fromLabel,
        to: ctx.toLabel,
        fare: ctx.fare,
        price,
        ...extra,
      },
      meta: { rideId: ctx.rideId, event: ctx.event, to: 'driver' },
    })
  }

  switch (ctx.event) {
    case 'ride_booked':
      out.push(await toRider('ride_booked'))
      break
    case 'ride_requested': // Choose-Your-Driver: SMS to that driver
      out.push(await toDriver('ride_request_sms'))
      break
    case 'ride_accepted':
      out.push(await toRider('ride_accepted'))
      out.push(await toDriver('ride_accepted_sms'))
      break
    case 'driver_arrived':
      out.push(await toRider('driver_arrival_sms'))
      break
    case 'ride_completed':
      out.push(await toRider('ride_completed'))
      break
    case 'ride_cancelled':
      out.push(await toDriver('ride_cancelled_sms'))
      break
  }
  return out
}

// 5. sendSecurityNotification — password changes and other security events,
//    over every channel the account has on file.
export async function sendSecurityNotification(opts: {
  name: string
  userId?: string
  email?: string | null
  phone?: string | null
  templateEmail?: string
  templateSms?: string
  event?: string
}): Promise<SendResult[]> {
  const out: SendResult[] = []
  if (opts.email) {
    out.push(
      await sendNotification({
        templateKey: opts.templateEmail ?? 'password_changed',
        to: opts.email,
        userId: opts.userId,
        dedupeKey: `security:${opts.event ?? 'password_changed'}:${opts.userId ?? opts.email}:${Math.floor(Date.now() / 60_000)}`,
        vars: { name: opts.name },
        meta: { event: opts.event ?? 'password_changed' },
      })
    )
  }
  if (opts.phone) {
    out.push(
      await sendNotification({
        templateKey: opts.templateSms ?? 'security_alert_sms',
        to: opts.phone,
        userId: opts.userId,
        dedupeKey: `security-sms:${opts.event ?? 'password_changed'}:${opts.userId ?? opts.phone}:${Math.floor(Date.now() / 60_000)}`,
        vars: { name: opts.name },
        meta: { event: opts.event ?? 'password_changed' },
      })
    )
  }
  return out
}

// ---------------------------------------------------------------------------
// notifyAsync — fire-and-forget wrapper. Ride booking NEVER blocks on a
// notification provider: any error is logged on the log row itself.

export function notifyAsync(p: Promise<unknown>): void {
  void p.catch((e) => {
    console.error('[notify] background send failed:', e instanceof Error ? e.message : e)
  })
}

// Convenience for ride routes: loads rider/driver accounts from the DB and
// fans the notification out over whatever contact each has on file. Routes
// call this inside notifyAsync(...) so it never blocks the ride itself.
export async function rideNotifyFromDb(
  ride: {
    id: string
    riderId: string
    driverId: string | null
    targetedDriverId?: string | null
    fromLabel: string
    toLabel: string
    fare: number
    price: number | null
  },
  event: RideEvent
): Promise<SendResult[]> {
  const driverId = event === 'ride_cancelled' || event === 'ride_requested'
    ? (ride.driverId ?? ride.targetedDriverId)
    : ride.driverId
  const [rider, driver] = await Promise.all([
    db.user.findUnique({ where: { id: ride.riderId } }),
    driverId ? db.user.findUnique({ where: { id: driverId } }) : Promise.resolve(null),
  ])
  return sendRideNotification({
    rideId: ride.id,
    event,
    fromLabel: ride.fromLabel,
    toLabel: ride.toLabel,
    fare: ride.fare,
    price: ride.price,
    riderId: ride.riderId,
    riderName: rider?.name,
    riderContact: rider?.contact,
    driverId: driver?.id,
    driverName: driver?.name,
    driverContact: driver?.contact,
  })
}
