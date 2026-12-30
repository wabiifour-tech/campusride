// One-time-passcode verification for CampusRide accounts.
//
// Account creation and password resets are confirmed with a 6-digit code
// sent to the account's email or phone. Codes live in the database (so they
// survive dev-server recompiles and restarts), expire after 10 minutes, and
// allow at most 5 wrong attempts. Codes are keyed by the (lower-cased)
// account name and bound to a purpose ('signup' or 'reset'), so a code
// issued for one flow cannot be replayed in another.
import { randomInt } from 'crypto'
import { db } from '@/lib/db'

export type OtpPurpose = 'signup' | 'reset'

const TTL_MS = 10 * 60 * 1000
const MAX_ATTEMPTS = 5

const key = (name: string) => name.trim().toLowerCase()

// A contact is either a plausible email or a phone number. Phone is anything
// from 10 to 15 digits once spaces/dashes/brackets are stripped, with an
// optional leading + (Nigerian 080… and +234… both fit).
export function validContact(raw: unknown): { value: string; channel: 'email' | 'phone' } | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v || v.length > 80) return null
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { value: v.toLowerCase(), channel: 'email' }
  const digits = v.replace(/[\s\-()]/g, '')
  if (/^\+?\d{10,15}$/.test(digits)) return { value: digits, channel: 'phone' }
  return null
}

export async function issueOtp(name: string, contact: string, purpose: OtpPurpose): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  // One live code per (name, purpose): replacing an old one invalidates it.
  await db.otpCode.deleteMany({ where: { name: key(name), purpose } })
  await db.otpCode.create({
    data: {
      name: key(name),
      code,
      contact,
      purpose,
      expiresAt: new Date(Date.now() + TTL_MS),
    },
  })
  return code
}

// Returns true and consumes the code on success. Wrong attempts are counted;
// too many attempts (or expiry) burns the code.
export async function verifyOtp(name: string, purpose: OtpPurpose, code: unknown): Promise<boolean> {
  const p = await db.otpCode.findFirst({
    where: { name: key(name), purpose },
    orderBy: { createdAt: 'desc' },
  })
  if (!p) return false
  if (p.expiresAt.getTime() < Date.now() || p.attempts >= MAX_ATTEMPTS) {
    await db.otpCode.delete({ where: { id: p.id } }).catch(() => {})
    return false
  }
  if (typeof code !== 'string' || code.trim() !== p.code) {
    await db.otpCode.update({ where: { id: p.id }, data: { attempts: p.attempts + 1 } })
    return false
  }
  await db.otpCode.delete({ where: { id: p.id } })
  return true
}
