// Automatic driver payouts — Flutterwave Subaccounts (Split Payments).
//
// Until a driver is registered here, 100% of every rider payment settles to
// the PLATFORM's Flutterwave account and the owner pays drivers manually
// (Owner Console → settlements). Once a subaccount exists for a driver:
//
//   1. the staff member enters the driver's bank details ONCE in the Admin
//      dashboard (Payouts tab);
//   2. this module creates a Flutterwave subaccount for that bank account
//      (POST /v3/subaccounts) — nothing is done by hand in the dashboard;
//   3. every subsequent /api/payments/init for that driver's ride carries the
//      subaccount in the payment request, so Flutterwave splits the money at
//      settlement: the rider is charged the FULL fare, the driver's share
//      (fare − platform fee) settles DIRECTLY to the driver's bank account,
//      and the platform fee settles to the platform's Flutterwave balance.
//      No manual transfers, ever.
//
// Split semantics (Flutterwave Split Payments guide):
//   · subaccount creation: split_type 'percentage' + split_value 1 (= 100%
//     as a DECIMAL fraction — Flutterwave rejects whole-number percentages
//     like 100 with "split_value should be in decimal") → by
//     default the subaccount (driver) receives 100% of a transaction. This is
//     the SAFE default: a payment that somehow loses its per-transaction
//     override sends everything to the driver, never the reverse.
//   · payment request override: transaction_charge_type 'flat_subaccount' +
//     transaction_charge <platform fee> → "the subaccount is charged a fixed
//     fee, and you receive the remainder" — the platform takes the fee, the
//     driver gets fare − fee. The charge ALWAYS equals the platform fee
//     recorded on the local Payment row (same fee tiers as System Settings),
//     so the books match the bank movement exactly.
//
// Storage: the Setting key/value table under 'fw_subacct:<driverId>' — an
// additive, migration-free registry that works identically on SQLite (dev)
// and the production Postgres (whose Vercel build deliberately never runs
// prisma db push). Never put secrets here; the Flutterwave secret key stays
// in the environment and only ever touches the server.
import { db } from '@/lib/db'

export type DriverSubaccount = {
  id: string // Flutterwave subaccount_id (RS_…) — the value payments reference
  numericId: number | null // Flutterwave data.id, kept for dashboard lookups
  bankCode: string // e.g. 044
  bankName: string // display name, e.g. Access Bank
  accountNumber: string // 10-digit NUBAN
  accountName: string // name on the account
  email: string // business email on the subaccount
  phone: string // business mobile
  createdAt: number // registered at (ms)
}

const key = (driverId: string) => `fw_subacct:${driverId}`

export function readSubaccount(driverId: string): Promise<DriverSubaccount | null> {
  return db.setting
    .findUnique({ where: { key: key(driverId) } })
    .then((row) => {
      if (!row) return null
      try {
        const v = JSON.parse(row.value) as DriverSubaccount
        return v && typeof v.id === 'string' && v.id ? v : null
      } catch {
        return null
      }
    })
    .catch(() => null)
}

export async function saveSubaccount(driverId: string, v: DriverSubaccount): Promise<void> {
  await db.setting.upsert({
    where: { key: key(driverId) },
    update: { value: JSON.stringify(v) },
    create: { key: key(driverId), value: JSON.stringify(v) },
  })
}

export async function removeSubaccountRecord(driverId: string): Promise<void> {
  await db.setting.deleteMany({ where: { key: key(driverId) } }).catch(() => null)
}

// All registered payout accounts, for the admin dashboard.
export async function listSubaccounts(): Promise<Record<string, DriverSubaccount>> {
  const rows = await db.setting
    .findMany({ where: { key: { startsWith: 'fw_subacct:' } } })
    .catch(() => [])
  const out: Record<string, DriverSubaccount> = {}
  for (const row of rows) {
    try {
      const v = JSON.parse(row.value) as DriverSubaccount
      if (v && typeof v.id === 'string' && v.id) {
        out[row.key.slice('fw_subacct:'.length)] = v
      }
    } catch {
      /* skip corrupt rows */
    }
  }
  return out
}

// ---- Flutterwave API helpers (secret key never leaves the server) ----

const flw = () => {
  const secret = process.env.FLUTTERWAVE_SECRET_KEY
  if (!secret) throw new Error('FLUTTERWAVE_SECRET_KEY is not configured')
  return { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }
}

// Gateway response with full error transparency — the same diagnosis-first
// pattern as gateway.ts (a Flutterwave rejection body often names the exact
// offending field).
type FlwResult<T> = { ok: true; data: T } | { ok: false; error: string }

async function flwFetch<T>(url: string, init?: RequestInit): Promise<FlwResult<T>> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: flw(),
      cache: 'no-store',
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok || body?.status !== 'success') {
      const detail = JSON.stringify(body).slice(0, 500)
      console.error('[subaccounts] Flutterwave rejected:', url, res.status, detail)
      return { ok: false, error: `Flutterwave rejected the request (HTTP ${res.status}): ${detail}` }
    }
    return { ok: true, data: (body?.data ?? null) as T }
  } catch (e) {
    return { ok: false, error: 'Flutterwave unreachable: ' + (e instanceof Error ? e.message : String(e)) }
  }
}

export type BankOption = { code: string; name: string }

// Curated Nigerian bank list (NIBSS codes — the SAME codes lib/rundrive/
// payout.ts uses for transfers). Used ONLY when the live Flutterwave bank
// list is unreachable, so driver onboarding is never blocked; the admin
// API reports banksSource: 'fallback' when this happens.
const BANKS_FALLBACK: BankOption[] = [
  { code: '044', name: 'Access Bank' },
  { code: '023', name: 'Citibank' },
  { code: '050', name: 'Ecobank' },
  { code: '070', name: 'Fidelity Bank' },
  { code: '011', name: 'First Bank of Nigeria' },
  { code: '214', name: 'FCMB' },
  { code: '001', name: 'Globus Bank' },
  { code: '058', name: 'GTBank' },
  { code: '030', name: 'Heritage Bank' },
  { code: '301', name: 'Jaiz Bank' },
  { code: '082', name: 'Keystone Bank' },
  { code: '50215', name: 'Kuda MFB' },
  { code: '50515', name: 'Moniepoint MFB' },
  { code: '999992', name: 'OPay' },
  { code: '999991', name: 'Palmpay' },
  { code: '076', name: 'Polaris Bank' },
  { code: '101', name: 'Providus Bank' },
  { code: '221', name: 'Stanbic IBTC' },
  { code: '068', name: 'Standard Chartered' },
  { code: '232', name: 'Sterling Bank' },
  { code: '100', name: 'Suntrust Bank' },
  { code: '102', name: 'Titan Trust Bank' },
  { code: '032', name: 'Union Bank' },
  { code: '033', name: 'UBA' },
  { code: '215', name: 'Unity Bank' },
  { code: '035', name: 'Wema Bank' },
  { code: '057', name: 'Zenith Bank' },
]

export type BanksResult = {
  banks: BankOption[]
  source: 'live' | 'fallback'
  error?: string // why the live list failed (surfaced to the admin dashboard)
}

// Nigerian bank list (code + display name) for the payout form's dropdown.
// Cached for an hour — the list is effectively static and the admin
// dashboard re-fetches it on every section open.
let bankCache: { at: number; result: BanksResult } | null = null

export async function flutterwaveBanksDetailed(): Promise<BanksResult> {
  if (bankCache && Date.now() - bankCache.at < 60 * 60 * 1000) return bankCache.result
  // Current API shape: the country is a PATH parameter (GET /v3/banks/NG).
  // The legacy query form /v3/banks?country=NG returns HTTP 404 with an
  // empty body — verified against production 2026-12.
  const r = await flwFetch<Array<{ code: string | number; name: string }>>(
    'https://api.flutterwave.com/v3/banks/NG'
  )
  let result: BanksResult
  if (r.ok && Array.isArray(r.data) && r.data.length) {
    result = {
      banks: r.data
        .map((b) => ({ code: String(b.code), name: String(b.name) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      source: 'live',
    }
  } else {
    // Live list failed/unreachable — the curated fallback keeps onboarding
    // working; the exact gateway error travels to the admin UI.
    result = {
      banks: BANKS_FALLBACK,
      source: 'fallback',
      error: r.ok ? 'Flutterwave returned an empty bank list' : r.error,
    }
  }
  bankCache = { at: Date.now(), result }
  return result
}

export async function flutterwaveBanks(): Promise<BankOption[]> {
  return (await flutterwaveBanksDetailed()).banks
}

// Best-effort NUBAN name check (GET /v3/accounts/verify). Live accounts may
// restrict this endpoint, so a failure NEVER blocks registration — it simply
// returns null and the staff member relies on the entered account name.
export async function verifyBankAccount(
  bankCode: string,
  accountNumber: string
): Promise<string | null> {
  const r = await flwFetch<{ account_name?: string }>(
    `https://api.flutterwave.com/v3/accounts/verify?account_bank=${encodeURIComponent(
      bankCode
    )}&account_number=${encodeURIComponent(accountNumber)}`
  )
  if (!r.ok || !r.data?.account_name) return null
  return String(r.data.account_name).trim()
}

export type SubaccountInput = {
  bankCode: string
  accountNumber: string
  accountName: string
  email: string // must be a valid email — Flutterwave validates the domain
  phone: string
}

// Create (or, when updateFor holds an existing subaccount id, update) a
// driver's Flutterwave subaccount. Defaults: the driver receives 100% of a
// transaction unless the payment request overrides with the platform fee
// (see the module header — that override is what carries our commission).
// NOTE: for split_type 'percentage', Flutterwave expects the split_value as
// a DECIMAL fraction (0.18 = 18%), so "everything to the driver" is 1.
export async function upsertFlutterwaveSubaccount(
  input: SubaccountInput,
  updateFor?: { id: string }
): Promise<{ ok: true; id: string; numericId: number | null } | { ok: false; error: string }> {
  const body = {
    account_bank: input.bankCode,
    account_number: input.accountNumber,
    business_name: input.accountName,
    business_email: input.email,
    business_contact: input.accountName,
    business_contact_mobile: input.phone,
    business_mobile: input.phone,
    country: 'NG',
    split_type: 'percentage',
    split_value: 1, // decimal fraction: 1 = 100% to the driver
  }
  const r = updateFor
    ? await flwFetch<{ id?: number | string; subaccount_id?: string }>(
        `https://api.flutterwave.com/v3/subaccounts/${encodeURIComponent(updateFor.id)}`,
        { method: 'PUT', body: JSON.stringify(body) }
      )
    : await flwFetch<{ id?: number | string; subaccount_id?: string }>(
        'https://api.flutterwave.com/v3/subaccounts',
        { method: 'POST', body: JSON.stringify(body) }
      )
  if (!r.ok) return { ok: false, error: r.error }
  // Flutterwave returns both a numeric data.id and the RS_… subaccount_id
  // that payment requests must reference.
  const id = String(r.data?.subaccount_id ?? '').trim()
  if (!id) return { ok: false, error: 'Flutterwave did not return a subaccount id' }
  const numeric = Number(r.data?.id)
  return { ok: true, id, numericId: Number.isFinite(numeric) ? numeric : null }
}

// Remove a subaccount. Best-effort: Flutterwave may refuse when the
// subaccount already has settlements — the caller decides whether the local
// record is still removed (it always is; no future payment references an
// unregistered subaccount).
export async function deleteFlutterwaveSubaccount(id: string): Promise<boolean> {
  const r = await flwFetch<unknown>(
    `https://api.flutterwave.com/v3/subaccounts/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  )
  return r.ok
}

// The subaccounts array attached to a Flutterwave payment request. The
// transaction_charge ALWAYS mirrors the platform fee recorded locally for
// this exact payment, and the fee model is flat naira — so the charge type is
// always 'flat_subaccount' (a fixed commission deducted from the driver's
// share; the platform receives it). A zero/undefined fee sends the bare
// subaccount id, which falls back to the creation default (driver 100%).
export function splitForPayment(
  sub: DriverSubaccount,
  platformFee: number | undefined | null
): Array<Record<string, unknown>> {
  const fee = Math.max(0, Math.round(Number(platformFee) || 0))
  if (fee <= 0) return [{ id: sub.id }]
  return [{ id: sub.id, transaction_charge_type: 'flat_subaccount', transaction_charge: fee }]
}

// ---- per-payment split markers ----
// When /api/payments/init attaches a driver's subaccount, the payment is
// marked here: its driver share settles DIRECTLY to the driver's bank via
// the split, so it must never enter a settlement batch or an "available
// balance" later — the money never sits with the platform. Split payments
// are therefore excluded from eligibleSettlementPayments() and the driver
// account buckets in ledger.ts (prevents a double payout through the
// settlement-confirm auto-transfer).
const splitKey = (paymentId: string) => `fw_split:${paymentId}`

export async function markSplitPayment(paymentId: string, subaccountId: string): Promise<void> {
  await db.setting
    .upsert({
      where: { key: splitKey(paymentId) },
      update: { value: subaccountId },
      create: { key: splitKey(paymentId), value: subaccountId },
    })
    .catch(() => null)
}

// A payment that is re-initialised WITHOUT a split (e.g. the driver was
// unregistered while the seat was still held) must lose its stale marker —
// the actual gateway charge will not split, so the driver's share DOES sit
// with the platform and stays eligible for settlement.
export async function clearSplitPayment(paymentId: string): Promise<void> {
  await db.setting.deleteMany({ where: { key: splitKey(paymentId) } }).catch(() => null)
}

export async function splitPaymentIds(paymentIds: string[]): Promise<Set<string>> {
  if (!paymentIds.length) return new Set()
  const rows = await db.setting
    .findMany({ where: { key: { in: paymentIds.map(splitKey) } }, select: { key: true } })
    .catch(() => [])
  return new Set(rows.map((r) => r.key.slice('fw_split:'.length)))
}
