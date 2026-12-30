// Automatic driver payouts via the Flutterwave Transfers API.
//
// Money model: every rider payment is collected in FULL into the platform's
// Flutterwave account. At settlement time the platform's cut (platformFee)
// has already been recorded per payment (see lib/rundrive/settle.ts) and the
// remainder belongs to the driver. When an owner CONFIRMS a settlement this
// module attempts the bank transfer programmatically — from the platform's
// Flutterwave balance straight to the driver's bank account — so nobody has
// to visit a bank or transfer manually per driver.
//
//   POST https://api.flutterwave.com/v3/transfers
//     account_bank / account_number  ← driver profile (bankName → bank code)
//     amount                          ← settlement amount (the driver's share)
//     reference                       ← unique per settlement (idempotency:
//                                       Flutterwave refuses a reused
//                                       reference, so a retried confirm can
//                                       never double-pay)
//     currency/debit_currency         ← NGN
//
// Bank codes: Flutterwave identifies banks by NIBSS code (Access 044,
// GTBank 058, Zenith 057…). Driver profiles store the bank NAME, so the
// code is resolved against the live GET /v3/banks list (cached 24h) with a
// built-in fallback for the common Nigerian banks when the API is
// unreachable.
import { db } from '@/lib/db'
import { appendLedger } from '@/lib/rundrive/ledger'
import type { Settlement } from '@prisma/client'

export type PayoutResult = {
  attempted: boolean
  ok: boolean
  transferId?: number
  transferStatus?: string
  reference?: string
  bank?: string
  error?: string
  skipped?: string
}

// NIBSS bank codes for the most common Nigerian banks — fallback only, the
// live /v3/banks list (fetched below) is authoritative.
const BANK_FALLBACK: Record<string, string> = {
  'access bank': '044',
  citibank: '023',
  'eco bank': '050',
  ecobank: '050',
  'fidelity bank': '070',
  'first bank': '011',
  'first bank of nigeria': '011',
  fcmb: '214',
  'first city monument bank': '214',
  globus: '001',
  'guaranty trust bank': '058',
  gtbank: '058',
  gtb: '058',
  heritage: '030',
  jaiz: '301',
  keystone: '082',
  kuda: '50215',
  'kuda microfinance bank': '50215',
  moniepoint: '50515',
  'moniepoint microfinance bank': '50515',
  opay: '999992',
  'opay digital services': '999992',
  palmpay: '999991',
  'palm pay': '999991',
  polaris: '076',
  'polaris bank': '076',
  'skye bank': '076',
  providus: '101',
  stanbic: '221',
  'stanbic ibtc bank': '221',
  'stanbic ibtc': '221',
  'standard chartered': '068',
  sterling: '232',
  'sterling bank': '232',
  suntrust: '100',
  'titan trust bank': '102',
  titan: '102',
  'union bank': '032',
  'united bank for africa': '033',
  uba: '033',
  unity: '215',
  wema: '035',
  'wema bank': '035',
  zenith: '057',
  'zenith bank': '057',
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/bank|plc|nigeria|limited|ltd|microfinance|digital|services|mfb/g, '')
    .replace(/[^a-z0-9]/g, '')

// Live bank list cache (24h) — { normalized name → code }
let bankCache: { at: number; map: Record<string, string> } | null = null
const BANK_CACHE_MS = 24 * 60 * 60 * 1000

async function bankMap(): Promise<Record<string, string>> {
  const out: Record<string, string> = { ...BANK_FALLBACK }
  const secret = process.env.FLUTTERWAVE_SECRET_KEY
  if (secret && (!bankCache || Date.now() - bankCache.at > BANK_CACHE_MS)) {
    try {
      // Current API shape: country is a PATH parameter (GET /v3/banks/NG).
      // The legacy query form /v3/banks?country=NG returns HTTP 404.
      const res = await fetch('https://api.flutterwave.com/v3/banks/NG', {
        headers: { authorization: `Bearer ${secret}` },
      })
      const data = await res.json()
      if (res.ok && data?.status === 'success' && Array.isArray(data.data)) {
        for (const b of data.data as { name?: string; code?: string }[]) {
          if (b.name && b.code) out[norm(b.name)] = String(b.code)
        }
        bankCache = { at: Date.now(), map: out }
        return out
      }
    } catch {
      /* fall back to the static list */
    }
  }
  if (bankCache) return bankCache.map
  return out
}

// Resolve a free-text bank name (as stored on the driver profile) to a
// Flutterwave bank code: exact normalized match first, then substring
// matching both directions (e.g. "GTBank Plc" → "guaranty trust bank").
export async function resolveBankCode(bankName: string): Promise<string | null> {
  const map = await bankMap()
  const n = norm(bankName)
  if (!n) return null
  if (map[n]) return map[n]
  for (const [name, code] of Object.entries(map)) {
    if (name.includes(n) || n.includes(name)) return code
  }
  return null
}

// Attempt the automatic payout for a CONFIRMED settlement. Never throws:
// the result (including the exact gateway response) is returned, appended
// to the settlement note and recorded in the audit ledger, so the owner
// console and the finance view always show what happened.
export async function executeDriverPayout(settlement: Settlement): Promise<PayoutResult> {
  const secret = process.env.FLUTTERWAVE_SECRET_KEY
  if (!secret) {
    return { attempted: false, ok: false, skipped: 'auto-payout needs the Flutterwave gateway (FLUTTERWAVE_SECRET_KEY) — pay the driver manually' }
  }

  const driver = await db.driver.findUnique({ where: { id: settlement.driverId } })
  if (!driver) {
    return { attempted: false, ok: false, skipped: 'driver profile not found — pay manually' }
  }
  if (!driver.accountNumber || !driver.bankName) {
    return {
      attempted: false,
      ok: false,
      skipped: `driver bank details incomplete (${driver.bankName || 'no bank'}, ${
        driver.accountNumber ? 'account on file' : 'no account number'
      }) — pay manually and record it in the note`,
    }
  }

  const bankCode = await resolveBankCode(driver.bankName)
  if (!bankCode) {
    return { attempted: false, ok: false, skipped: `could not resolve a bank code for "${driver.bankName}" — pay manually` }
  }

  // Unique per settlement: Flutterwave refuses a reused reference, so a
  // retried confirm can never double-pay the same settlement.
  const reference = `RD-STL-${settlement.id}`
  const narration = `CampusRide payout — ${driver.accountName || 'driver'} · settlement ${settlement.id.slice(-8)}`

  try {
    const res = await fetch('https://api.flutterwave.com/v3/transfers', {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        account_bank: bankCode,
        account_number: driver.accountNumber,
        amount: settlement.amount,
        narration,
        currency: 'NGN',
        debit_currency: 'NGN',
        reference,
      }),
    })
    const data = await res.json().catch(() => ({}))
    const detail =
      data?.status === 'success'
        ? `transfer ${data.data?.id} (${data.data?.status ?? 'NEW'}) → ${driver.bankName} ••${driver.accountNumber.slice(-4)}`
        : JSON.stringify(data).slice(0, 300)

    if (!res.ok || data?.status !== 'success') {
      console.error('[payout] Flutterwave rejected the transfer:', res.status, detail)
      const skipped = `AUTO-PAYOUT FAILED: ${detail}`
      await db.settlement.update({
        where: { id: settlement.id },
        data: {
          note: `${settlement.note ? settlement.note + ' | ' : ''}${skipped}`.slice(0, 900),
        },
      })
      return { attempted: true, ok: false, error: `Flutterwave rejected the transfer: ${detail}` }
    }

    // Success — the transfer is queued with Flutterwave (it completes after
    // the bank processes it; live accounts may also require dashboard
    // approval if that security setting is enabled).
    const summary = `AUTO-PAYOUT OK: ${detail}`
    await db.settlement.update({
      where: { id: settlement.id },
      data: {
        note: `${settlement.note ? settlement.note + ' | ' : ''}${summary}`.slice(0, 900),
      },
    })
    await appendLedger({
      type: 'payout',
      driverId: settlement.driverId,
      amount: -settlement.amount,
      reason: `Automatic bank transfer ${data.data?.id ?? ''} — ${driver.bankName} ••${driver.accountNumber.slice(-4)} (${reference})`,
      actorId: 'flutterwave',
    })
    return {
      attempted: true,
      ok: true,
      transferId: data.data?.id,
      transferStatus: data.data?.status ?? 'NEW',
      reference,
      bank: `${driver.bankName} ••${driver.accountNumber.slice(-4)}`,
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[payout] Flutterwave unreachable:', msg)
    await db.settlement.update({
      where: { id: settlement.id },
      data: {
        note: `${settlement.note ? settlement.note + ' | ' : ''}AUTO-PAYOUT ERROR: ${msg}`.slice(0, 900),
      },
    })
    return { attempted: true, ok: false, error: `Flutterwave unreachable: ${msg}` }
  }
}
