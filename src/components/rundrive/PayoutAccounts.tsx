'use client'

// Admin dashboard section — AUTOMATIC DRIVER PAYOUTS (Flutterwave
// Subaccounts / Split Payments).
//
// Staff enter a driver's bank details ONCE here; the server creates the
// driver's Flutterwave subaccount and every following rider payment on that
// driver's trips is split automatically at settlement:
//
//   rider pays the full fare (e.g. ₦150)
//     → platform fee (System Settings tiers, e.g. ₦10) settles to the
//       platform's Flutterwave balance
//     → the rest (₦140) settles DIRECTLY to the driver's bank account
//
// No manual transfers per driver. Unregistered drivers keep the legacy
// behaviour (the full fare settles to the platform account, settled through
// the Owner Console until registered).
import { useCallback, useEffect, useState } from 'react'
import { FieldLabel, Hint, Panel, SmallBtn } from './ui'
import { VEHICLE_ICONS } from '@/lib/rundrive/geo'
import { apiFetch, apiGetJson } from '@/lib/rundrive/client'

type BankOption = { code: string; name: string }
type Subaccount = {
  id: string
  bankCode: string
  bankName: string
  accountNumber: string
  accountName: string
  email: string
  phone: string
  createdAt: number
}
type PayoutDriver = {
  id: string
  name: string
  vehicle: string
  plate: string
  approved: boolean
  suspended: boolean
  bankName: string | null
  accountNumber: string | null
  accountName: string | null
  subaccount: Subaccount | null
}
type Payload = {
  gateway: string | null
  banks: BankOption[]
  banksSource?: 'live' | 'fallback'
  banksError?: string | null
  drivers: PayoutDriver[]
}

const inputStyle = {
  borderColor: 'var(--rd-line)',
  background: 'var(--rd-bg)',
  color: 'var(--rd-ink)',
}
const fieldCls = 'w-full py-2.5 px-3 rounded-[10px] border'

// Best-effort preselect of the driver's registered bank display name from
// the live Flutterwave bank list ("GTBank" → "GTBank PLC").
function guessBankCode(banks: BankOption[], name: string | null | undefined): string {
  if (!name) return ''
  const n = name.toUpperCase()
  const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const target = norm(n)
  const byWord = n.split(/\s+/)[0]
  return (
    banks.find((b) => norm(b.name) === target)?.code ||
    banks.find((b) => norm(b.name).includes(target))?.code ||
    banks.find((b) => norm(b.name).startsWith(norm(byWord)))?.code ||
    ''
  )
}

export default function PayoutAccounts() {
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<Payload | null>(null)
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)
  const [formFor, setFormFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [bankCode, setBankCode] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [accountName, setAccountName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')

  const load = useCallback(async () => {
    const r = await apiGetJson<Payload>('/api/admin/subaccounts')
    if (r.ok && r.data) setData(r.data)
    else setNote({ text: r.error || 'Could not load payout accounts.', bad: true })
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const openForm = (d: PayoutDriver) => {
    setFormFor(d.id)
    setNote(null)
    setBankCode(guessBankCode(data?.banks ?? [], d.subaccount?.bankName || d.bankName))
    setAccountNumber(d.subaccount?.accountNumber || d.accountNumber || '')
    setAccountName(d.subaccount?.accountName || d.accountName || '')
    setPhone(d.subaccount?.phone || '')
    setEmail(d.subaccount?.email || '')
  }

  const submit = async (d: PayoutDriver) => {
    if (!/^\d{10}$/.test(accountNumber.replace(/\s+/g, ''))) {
      setNote({ text: 'Account number must be exactly 10 digits.', bad: true })
      return
    }
    if (accountName.trim().length < 3) {
      setNote({ text: 'Enter the name on the driver’s bank account.', bad: true })
      return
    }
    if (!bankCode) {
      setNote({ text: 'Select the driver’s bank.', bad: true })
      return
    }
    setBusy(true)
    setNote(null)
    try {
      const res = await apiFetch('/api/admin/subaccounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          driverId: d.id,
          bankCode,
          accountNumber: accountNumber.replace(/\s+/g, ''),
          accountName: accountName.trim(),
          phone: phone.trim(),
          email: email.trim(),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setNote({ text: body?.error || 'Registration failed — try again.', bad: true })
      } else {
        setFormFor(null)
        setNote({
          text: body?.updated
            ? `Updated — payouts for ${d.name} go to ${accountName.trim()} automatically.`
            : `Done — payouts for ${d.name} now settle to their bank account automatically.`,
        })
        await load()
      }
    } catch {
      setNote({ text: 'Network error — try again.', bad: true })
    } finally {
      setBusy(false)
    }
  }

  const disable = async (d: PayoutDriver) => {
    if (!window.confirm(`Disable automatic payouts for ${d.name}? Their fares settle to the platform account until they are registered again.`))
      return
    setBusy(true)
    setNote(null)
    try {
      const res = await apiFetch('/api/admin/subaccounts', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ driverId: d.id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setNote({ text: body?.error || 'Could not disable payouts.', bad: true })
      } else {
        setNote({
          text: body?.gatewayDeleted
            ? `Automatic payouts disabled for ${d.name}.`
            : `Disabled for ${d.name} on the platform — note: Flutterwave could not delete the subaccount (it may have settlements); it is simply no longer used.`,
        })
        await load()
      }
    } catch {
      setNote({ text: 'Network error — try again.', bad: true })
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <Panel>
        <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">Payouts</h3>
        <Hint>Loading payout accounts…</Hint>
      </Panel>
    )
  }

  if (data && data.gateway !== 'flutterwave') {
    return (
      <Panel>
        <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">Payouts</h3>
        <Hint>
          Automatic payouts need the Flutterwave gateway. This server is{' '}
          {data.gateway ? `running ${data.gateway}` : 'not running a payment gateway'} — configure
          FLUTTERWAVE_SECRET_KEY to enable split payouts.
        </Hint>
      </Panel>
    )
  }

  return (
    <>
      <Panel>
        <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
          Automatic payouts
        </h3>
        <Hint>
          Register a driver once and every rider payment on their trips splits automatically: your
          platform fee (per System Settings) settles to your Flutterwave balance and the rest
          settles directly to the driver’s bank account. The rider still pays the full fare. No
          manual transfers.
        </Hint>
        {note && (
          <div
            className="rounded-xl px-3 py-2.5 mt-2 text-[13px]"
            style={{
              background: note.bad ? 'var(--rd-bg)' : 'var(--rd-acc)',
              color: note.bad ? 'var(--rd-err, #b3261e)' : '#1a1a1a',
              border: '1px solid var(--rd-line)',
            }}
          >
            {note.text}
          </div>
        )}
        {data?.banksSource === 'fallback' && (
          <Hint>
            The live Flutterwave bank list is unreachable right now — showing the built-in
            list of common Nigerian banks instead.
            {data.banksError ? ` (${data.banksError})` : ''} Driver registration still works
            normally.
          </Hint>
        )}
      </Panel>

      {(data?.drivers ?? []).map((d) => (
        <Panel key={d.id}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-[14.5px] truncate">
                {VEHICLE_ICONS[d.vehicle] || '🚗'} {d.name} · {d.plate}
              </div>
              <Hint>
                {d.suspended ? 'suspended · ' : !d.approved ? 'awaiting approval · ' : ''}
                {d.subaccount ? (
                  <>
                    {d.subaccount.bankName} · {d.subaccount.accountName} · •••
                    {d.subaccount.accountNumber.slice(-4)} · registered{' '}
                    {new Date(d.subaccount.createdAt).toLocaleDateString('en-NG')}
                  </>
                ) : d.bankName && d.accountNumber ? (
                  <>
                    {d.bankName} · •••{(d.accountNumber || '').slice(-4)} · not registered for
                    automatic payouts
                  </>
                ) : (
                  'no payout account yet'
                )}
              </Hint>
            </div>
            <div
              className="shrink-0 text-[11px] font-bold px-2 py-1 rounded-full"
              style={
                d.subaccount
                  ? { background: 'var(--rd-acc)', color: '#1a1a1a' }
                  : { background: 'var(--rd-bg)', color: 'var(--rd-mut)', border: '1px solid var(--rd-line)' }
              }
            >
              {d.subaccount ? 'AUTOMATIC' : 'MANUAL'}
            </div>
          </div>

          <div className="flex gap-1.5 mt-2 flex-wrap">
            {d.subaccount ? (
              <>
                <SmallBtn onClick={() => openForm(d)}>Update details</SmallBtn>
                <SmallBtn ghost onClick={() => disable(d)}>
                  Disable
                </SmallBtn>
              </>
            ) : (
              <SmallBtn onClick={() => openForm(d)}>Enable automatic payouts</SmallBtn>
            )}
          </div>

          {formFor === d.id && (
            <div
              className="rounded-xl border p-3 mt-2"
              style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-bg)' }}
            >
              <div className="font-semibold text-[13.5px] mb-2">
                Payout bank account for {d.name}
              </div>
              <FieldLabel htmlFor={`bank-${d.id}`}>Bank</FieldLabel>
              <select
                id={`bank-${d.id}`}
                value={bankCode}
                onChange={(e) => setBankCode(e.target.value)}
                className={fieldCls + ' cursor-pointer'}
                style={inputStyle}
              >
                <option value="">Select bank…</option>
                {(data?.banks ?? []).map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.name}
                  </option>
                ))}
              </select>
              <FieldLabel htmlFor={`acct-${d.id}`}>Account number (10 digits)</FieldLabel>
              <input
                id={`acct-${d.id}`}
                value={accountNumber}
                inputMode="numeric"
                maxLength={10}
                placeholder="0123456789"
                onChange={(e) => setAccountNumber(e.target.value.replace(/[^\d]/g, ''))}
                className={fieldCls}
                style={inputStyle}
              />
              <FieldLabel htmlFor={`acctname-${d.id}`}>Account name (as the bank reports it)</FieldLabel>
              <input
                id={`acctname-${d.id}`}
                value={accountName}
                maxLength={100}
                placeholder="e.g. OJO ADEWALE"
                onChange={(e) => setAccountName(e.target.value)}
                className={fieldCls}
                style={inputStyle}
              />
              <FieldLabel htmlFor={`phone-${d.id}`}>Driver phone (required by the bank)</FieldLabel>
              <input
                id={`phone-${d.id}`}
                value={phone}
                inputMode="tel"
                maxLength={15}
                placeholder="08012345678"
                onChange={(e) => setPhone(e.target.value)}
                className={fieldCls}
                style={inputStyle}
              />
              <FieldLabel htmlFor={`email-${d.id}`}>Email (optional — receipts)</FieldLabel>
              <input
                id={`email-${d.id}`}
                value={email}
                maxLength={100}
                placeholder="driver@example.com"
                onChange={(e) => setEmail(e.target.value)}
                className={fieldCls}
                style={inputStyle}
              />
              <Hint>
                The bank number is verified before anything is created — if the account name does
                not match what the bank reports, you will be shown the correct name.
              </Hint>
              <div className="flex gap-1.5 mt-2">
                <SmallBtn onClick={() => submit(d)}>{busy ? 'Saving…' : 'Save & enable'}</SmallBtn>
                <SmallBtn ghost onClick={() => setFormFor(null)}>
                  Cancel
                </SmallBtn>
              </div>
            </div>
          )}
        </Panel>
      ))}

      {data && data.drivers.length === 0 && (
        <Panel>
          <Hint>
            <span className="block py-2">No drivers registered yet.</span>
          </Hint>
        </Panel>
      )}
    </>
  )
}
