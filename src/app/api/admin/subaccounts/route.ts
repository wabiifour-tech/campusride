import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import { logAudit } from '@/lib/rundrive/records'
import { activeGateway } from '@/lib/rundrive/gateway'
import {
  deleteFlutterwaveSubaccount,
  flutterwaveBanks,
  flutterwaveBanksDetailed,
  listSubaccounts,
  readSubaccount,
  removeSubaccountRecord,
  saveSubaccount,
  upsertFlutterwaveSubaccount,
  verifyBankAccount,
  type DriverSubaccount,
} from '@/lib/rundrive/subaccounts'

// /api/admin/subaccounts — ADMIN ONLY management of automatic driver payouts
// (Flutterwave Subaccounts / Split Payments).
//
//   GET    → the live Nigerian bank list + every driver with their payout
//            registration state, for the Admin dashboard "Payouts" tab.
//   POST   → register (or update) a driver's payout bank account: verifies
//            the NUBAN against the bank FIRST, then creates/updates the
//            Flutterwave subaccount and stores its RS_… id. After this every
//            rider payment on that driver's trips splits automatically —
//            the driver's share settles straight to their bank account and
//            the platform fee settles to the platform's Flutterwave balance.
//   DELETE → unregister a driver (best-effort removal on Flutterwave, the
//            local record always goes; payments revert to the platform
//            account until they are registered again).
async function requireAdmin() {
  const session = await getSession()
  if (!session) return { error: NextResponse.json({ error: 'sign in first' }, { status: 401 }) }
  if (!session.user.isAdmin && !session.user.isOwner) {
    return { error: NextResponse.json({ error: 'administrators only' }, { status: 403 }) }
  }
  return { session }
}

export async function GET() {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  try {
    const [drivers, users, subs] = await Promise.all([
      db.driver.findMany(),
      db.user.findMany({ select: { id: true, name: true } }),
      listSubaccounts(),
    ])
    const names: Record<string, string> = {}
    for (const u of users) names[u.id] = u.name
    const banks = await flutterwaveBanksDetailed()
    return NextResponse.json({
      gateway: activeGateway(),
      banks: banks.banks,
      banksSource: banks.source,
      banksError: banks.error ?? null,
      drivers: drivers
        .map((d) => ({
          id: d.id,
          name: names[d.id] || 'Driver',
          vehicle: d.vehicle,
          plate: d.plate,
          approved: d.approved,
          suspended: d.suspended,
          bankName: d.bankName,
          accountNumber: d.accountNumber,
          accountName: d.accountName,
          subaccount: subs[d.id] || null,
        }))
        .sort((a, b) => {
          const reg = Number(Boolean(b.subaccount)) - Number(Boolean(a.subaccount))
          if (reg !== 0) return reg
          return (names[a.id] || '').localeCompare(names[b.id] || '')
        }),
    })
  } catch {
    return NextResponse.json({ error: 'failed to load payout accounts' }, { status: 500 })
  }
}

// Loose Nigerian name comparison: after stripping spacing/punctuation, the
// entered name must be contained in (or contain) what the bank reports —
// "OJO ADEWALE" matches "OJO ADEWALE JOHN" but never "BOLA TINUBU".
function namesMatch(entered: string, resolved: string): boolean {
  const norm = (s: string) =>
    s
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .trim()
  const a = norm(entered)
  const b = norm(resolved)
  if (!a || !b) return true
  return a.includes(b) || b.includes(a)
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  try {
    const b = await req.json()
    const driverId = String(b.driverId ?? '')
    const bankCode = String(b.bankCode ?? '').trim()
    const accountNumber = String(b.accountNumber ?? '').replace(/\s+/g, '')
    const accountName = String(b.accountName ?? '').trim().slice(0, 100)
    const phone = String(b.phone ?? '').replace(/[^\d+]/g, '')
    const emailRaw = String(b.email ?? '').trim()

    if (!driverId) return NextResponse.json({ error: 'driverId required' }, { status: 400 })
    const driver = await db.driver.findUnique({ where: { id: driverId } })
    if (!driver) return NextResponse.json({ error: 'driver not found' }, { status: 404 })
    if (!/^\d{10}$/.test(accountNumber)) {
      return NextResponse.json({ error: 'account number must be exactly 10 digits' }, { status: 400 })
    }
    if (accountName.length < 3) {
      return NextResponse.json(
        { error: 'account name (name on the bank account) is required' },
        { status: 400 }
      )
    }
    if (!/^\d{10,15}$/.test(phone.replace(/^\+?234/, '0'))) {
      return NextResponse.json(
        { error: 'driver phone number is required (e.g. 08012345678)' },
        { status: 400 }
      )
    }

    // The bank must come from the live Flutterwave bank list — a wrong bank
    // code sends a driver's money to the void. Without the list (gateway not
    // configured / unreachable) registration is impossible, not guessed.
    if (activeGateway() !== 'flutterwave') {
      return NextResponse.json(
        { error: 'the Flutterwave payment gateway is not configured on this server' },
        { status: 501 }
      )
    }
    const banks = await flutterwaveBanks()
    const bank = banks.find((x) => x.code === bankCode)
    if (!bank) {
      return NextResponse.json({ error: 'select a bank from the list' }, { status: 400 })
    }
    // NUBAN check first: reject a typo BEFORE anything is created, and show
    // staff the name the bank actually reports for this number.
    const resolved = await verifyBankAccount(bankCode, accountNumber)
    if (resolved && !namesMatch(accountName, resolved)) {
      return NextResponse.json(
        {
          error: `the name you entered does not match this account. The bank reports this account number as "${resolved}" — correct the account name or number and try again.`,
        },
        { status: 409 }
      )
    }

    // business_email must be a valid, resolvable-looking address (the same
    // domain trick as rider checkout emails — synthetic TLDs are rejected).
    let email = emailRaw
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      const host = (
        req.headers.get('x-forwarded-host') ||
        req.headers.get('host') ||
        'campusrideng.name.ng'
      )
        .split(',')[0]
        .trim()
        .replace(/:\d+$/, '')
      const user = await db.user.findUnique({ where: { id: driverId } })
      const slug = (user?.name || driverId)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '.')
        .replace(/\.+/g, '.')
        .replace(/^\.+|\.+$/g, '')
      email = `${slug || 'driver'}@${host}`
    }

    const existing = await readSubaccount(driverId)
    const up = await upsertFlutterwaveSubaccount(
      { bankCode, accountNumber, accountName, email, phone },
      existing ? { id: existing.id } : undefined
    )
    if (!up.ok) {
      return NextResponse.json({ error: up.error }, { status: 502 })
    }

    const record: DriverSubaccount = {
      id: up.id,
      numericId: up.numericId,
      bankCode,
      bankName: bank.name,
      accountNumber,
      accountName,
      email,
      phone,
      createdAt: existing?.createdAt ?? Date.now(),
    }
    await saveSubaccount(driverId, record)
    // Keep the driver profile's display bank details in sync.
    await db.driver
      .update({ where: { id: driverId }, data: { bankName: bank.name, accountNumber, accountName } })
      .catch(() => null)
    await logAudit(
      gate.session.user.id,
      'admin-subaccount',
      `${existing ? 'updated' : 'enabled'} automatic payouts for ${record.accountName} (${bank.name} •••${accountNumber.slice(-4)})`
    )
    return NextResponse.json({ ok: true, subaccountId: up.id, updated: Boolean(existing) })
  } catch {
    return NextResponse.json({ error: 'failed to register the payout account' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error
  try {
    const b = await req.json()
    const driverId = String(b.driverId ?? '')
    if (!driverId) return NextResponse.json({ error: 'driverId required' }, { status: 400 })
    const existing = await readSubaccount(driverId)
    if (!existing) return NextResponse.json({ ok: true, removed: false })
    const gatewayDeleted = await deleteFlutterwaveSubaccount(existing.id)
    await removeSubaccountRecord(driverId)
    await logAudit(
      gate.session.user.id,
      'admin-subaccount',
      `disabled automatic payouts for ${existing.accountName} (${existing.bankName} •••${existing.accountNumber.slice(-4)})`
    )
    return NextResponse.json({ ok: true, removed: true, gatewayDeleted })
  } catch {
    return NextResponse.json({ error: 'failed to remove the payout account' }, { status: 500 })
  }
}
