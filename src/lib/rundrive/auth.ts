// Server-side session authentication for CampusRide.
//
// Identity comes from a signed session token, delivered as an httpOnly
// cookie (primary) or an Authorization bearer header (fallback for
// cookie-blocked iframe contexts). The payload is
// `${userId}.${expiresAtMs}.${hmac}` so tokens cannot be forged or
// tampered with without the server secret (AUTH_SECRET in .env) — a
// client can never claim to be another user.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { cookies, headers } from 'next/headers'
import { db } from '@/lib/db'
import type { Driver, User } from '@prisma/client'

export const SESSION_COOKIE = 'rd_sess'
// Persistent sign-in: the app is installed as a PWA and should stay signed
// in until the user explicitly signs out. 180 days, renewable on every
// request that re-issues a token window via normal usage.
const SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000 // 180 days

function secret(): string {
  const s = process.env.AUTH_SECRET
  if (!s || s.length < 16) {
    throw new Error('AUTH_SECRET missing: set it in .env (scripts/migrate-security.ts generates one)')
  }
  return s
}

// ---- PIN hashing (scrypt) ----

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(pin, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

export function verifyPin(pin: string, stored: string | null): boolean {
  if (!stored) return false
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  const expect = Buffer.from(hash, 'hex')
  const got = scryptSync(pin, salt, expect.length)
  return expect.length === got.length && timingSafeEqual(expect, got)
}

export function validPin(pin: unknown): pin is string {
  return typeof pin === 'string' && pin.length >= 4 && pin.length <= 64
}

// ---- Matriculation numbers (rider sign-in) ----
// Riders sign in with their matriculation number instead of a display
// name. The value is normalized to ONE canonical form before it is stored
// or looked up — ALL whitespace stripped (surrounding AND accidental
// interior spaces) and casing folded to upper — so " ab/123 ", "ab/123"
// and "AB / 123" all resolve to the same account instead of registering
// near-duplicates.
export function normalizeMatric(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, '').toUpperCase().slice(0, 40) : ''
}

// Campus matriculation number: RUN/<department>/<year>/<serial> — but the
// exact shape varies by intake year, programme and level (diploma, direct
// entry, postgraduate): RUN/ACC/23/12345, RUN/CSC/2023/00123,
// RUN/MTHS/23/12A and RUN/PGD/CSC/23/004 all exist on campus. The pattern
// accepts the whole family: the RUN prefix, a 2-6 letter department /
// programme code, then 1-4 further segments (year, serial, extras) of
// letters, digits or hyphens. It still rejects everything that is not a
// slashed matric handle (names, matric-less strings).
// (The capture group extracts the department code — see deptFromMatric.)
export const MATRIC_RE = /^RUN\/([A-Z]{2,6})(?:\/[A-Z0-9-]{1,10}){1,4}$/
export const MATRIC_EXAMPLE = 'RUN/ACC/23/12345'

// REQUIRED format for every NEW rider registration (and for legacy
// accounts adding their number). Enforced on the SERVER — the frontend
// hint is convenience only. Accounts that already carry a matriculation
// number keep signing in with it exactly as stored (grandfathered), so
// existing students are never locked out.
export function validMatricFormat(m: string): boolean {
  return MATRIC_RE.test(m)
}

// Department code of a matriculation number (RUN/ACC/23/12345 → ACC).
// Derived from the stored number — never entered or edited separately, so
// it can never disagree with the matriculation number itself. Returns null
// for legacy numbers that predate the format.
export function deptFromMatric(m: string | null | undefined): string | null {
  if (!m) return null
  const match = MATRIC_RE.exec(m)
  return match ? match[1] : null
}

// ---- Session tokens ----

const sign = (data: string) => createHmac('sha256', secret()).update(data).digest('base64url')

export function createSessionToken(userId: string): string {
  const exp = Date.now() + SESSION_TTL_MS
  const payload = `${userId}.${exp}`
  return `${payload}.${sign(payload)}`
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [userId, exp, sig] = parts
  const payload = `${userId}.${exp}`
  const expect = sign(payload)
  const a = Buffer.from(sig)
  const b = Buffer.from(expect)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return null
  return userId
}

// ---- Request helpers ----

export type Session = { user: User; driver: Driver | null }

// Sessions travel TWO ways, and both carry the same signed token:
//   1. httpOnly `rd_sess` cookie — preferred (immune to XSS).
//   2. `Authorization: Bearer <token>` header — fallback for embedded
//      contexts (iframes / webviews) where browsers block third-party
//      cookies entirely, so the cookie never reaches the server.
// Either way the token is HMAC-signed server-side; a client can never
// claim to be another user.
export async function getSession(): Promise<Session | null> {
  const store = await cookies()
  let userId = verifySessionToken(store.get(SESSION_COOKIE)?.value)
  if (!userId) {
    const h = await headers()
    const auth = h.get('authorization')
    if (auth?.startsWith('Bearer ')) {
      userId = verifySessionToken(auth.slice(7).trim())
    }
  }
  if (!userId) return null
  const user = await db.user.findUnique({ where: { id: userId } })
  if (!user) return null
  const driver = await db.driver.findUnique({ where: { id: userId } })
  return { user, driver }
}

// SameSite=None is required for the session cookie to survive inside
// cross-site iframes (the chat preview embeds the app). None requires
// Secure; on plain http origins where the cookie is dropped, the bearer
// fallback above still authenticates every request.
export function sessionCookie(token: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'none' as const,
    secure: true,
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  }
}

export function clearedSessionCookie() {
  return { ...sessionCookie(''), maxAge: 0 }
}

// ---- Step-up authorisation (Owner & Developer Console, §7) ----
//
// Multi-factor where supported: sensitive owner operations (financial
// adjustments, settlements, administrator management, database backups,
// system settings) require a FRESH proof of the account PIN in addition to
// the session token. A successful proof returns a short-lived signed
// step-up token (10 minutes, memory-only on the client) that the owner API
// routes verify server-side — a stolen session cookie alone can never
// perform a financial or destructive operation.
const STEPUP_TTL_MS = 10 * 60 * 1000

export const STEPUP_HEADER = 'x-owner-stepup'

const signStepUp = (data: string) =>
  createHmac('sha256', secret() + ':stepup').update(data).digest('base64url')

export function createStepUpToken(userId: string): string {
  const exp = Date.now() + STEPUP_TTL_MS
  const payload = `${userId}.${exp}`
  return `${payload}.${signStepUp(payload)}`
}

export function verifyStepUpToken(token: string | null | undefined, userId: string): boolean {
  if (!token) return false
  const parts = token.split('.')
  if (parts.length !== 3) return false
  const [uid, exp, sig] = parts
  if (uid !== userId) return false
  const payload = `${uid}.${exp}`
  const expect = signStepUp(payload)
  const a = Buffer.from(sig)
  const b = Buffer.from(expect)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false
  return true
}

// ---- Owner-code claim throttling (§7: protect owner account recovery) ----
// In-memory sliding window: 5 wrong owner codes per account, then a
// 10-minute lockout. Every attempt is audit-logged by the caller.
const CLAIM_WINDOW_MS = 10 * 60 * 1000
const CLAIM_MAX_FAILS = 5
const claimFails = new Map<string, number[]>()

export function claimThrottled(userId: string): boolean {
  const now = Date.now()
  const fails = (claimFails.get(userId) ?? []).filter((t) => now - t < CLAIM_WINDOW_MS)
  return fails.length >= CLAIM_MAX_FAILS
}

export function claimFailed(userId: string): void {
  const now = Date.now()
  const fails = (claimFails.get(userId) ?? []).filter((t) => now - t < CLAIM_WINDOW_MS)
  fails.push(now)
  claimFails.set(userId, fails)
}

export function claimSucceeded(userId: string): void {
  claimFails.delete(userId)
}

// ---- Driver eligibility checks (single source of truth) ----

export const ONLINE_STALE_MS = 45_000 // heartbeats must be fresher than this
export const PENDING_TTL_MS = Number(process.env.RD_PENDING_TTL_MS || 90_000) // Choose-Your-Driver request expiry

export function driverIsEffectivelyOnline(d: Driver): boolean {
  if (!d.approved || d.suspended || !d.isOnline) return false
  if (!d.lastSeenAt) return false
  return Date.now() - d.lastSeenAt.getTime() < ONLINE_STALE_MS
}
