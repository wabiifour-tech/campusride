'use client'

// §3 Driver Earnings — individual driver financial accounts, and §4/§5
// Driver Settlements — pending/completed payout batches.
import { useState } from 'react'
import { Hint, Panel, SmallBtn, naira } from '../ui'
import {
  AuthorizeBox,
  Chip,
  Loading,
  SectionHead,
  apiPostJson,
  fmtTime,
  useApi,
  useStepUp,
} from './parts'
import type { FinanceRow } from './Finance'
// Type-only import (erased at compile time — pulls nothing from the server
// module into the client bundle).
import type { PayoutResult } from '@/lib/rundrive/payout'

type DriverRow = {
  id: string
  name: string
  vehicle: string
  plate: string
  approved: boolean
  suspended: boolean
  online: boolean
  journeys: number
  completedJourneys: number
}

type DriverAccount = {
  driverId: string
  totalEarnings: number
  pendingBalance: number
  availableBalance: number
  settledEarnings: number
  adjustmentsTotal: number
  grossCollected: number
  directSettled?: number
  transactions: FinanceRow[]
  ledger: {
    id: string
    type: string
    amount: number
    reason: string
    paymentRef: string | null
    actorId: string
    createdAt: number
  }[]
}

const LEDGER_TEXT: Record<string, string> = {
  collection: 'Fare collected',
  refund: 'Refund',
  reversal: 'Reversal',
  adjustment: 'Adjustment',
  settlement: 'Settlement confirmed',
  'settlement-cancel': 'Settlement cancelled',
}

// ---- §3 driver financial accounts ----
export function DriverEarnings() {
  const { data: people } = useApi<{ drivers: DriverRow[] }>('/api/owner/people')
  const [driverId, setDriverId] = useState<string | null>(null)
  const { data, error, reload } = useApi<{ account: DriverAccount }>(
    driverId ? `/api/owner/finance?driverId=${driverId}` : null
  )
  const { stepUp } = useStepUp()
  const [adjAmount, setAdjAmount] = useState('')
  const [adjReason, setAdjReason] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const drivers = people?.drivers ?? []

  const adjust = async () => {
    setMsg(null)
    const r = await apiPostJson('/api/owner/finance', {
      action: 'adjustment',
      driverId,
      amount: Number(adjAmount),
      reason: adjReason,
    }, stepUp)
    setMsg(r.ok ? 'Adjustment recorded in the immutable ledger.' : r.error || 'failed')
    if (r.ok) {
      setAdjAmount('')
      setAdjReason('')
      reload()
    }
  }

  return (
    <>
      <Panel>
        <SectionHead title="Driver Earnings" />
        <Hint>
          Individual financial accounts per driver. There is no arbitrary balance modification —
          an authorised adjustment always requires a reason, records the owner's identity and
          creates an immutable ledger entry.
        </Hint>
        {!drivers.length && <Loading what="drivers" />}
        <div className="flex flex-wrap gap-1.5 mt-2">
          {drivers.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                setDriverId(d.id)
                setMsg(null)
              }}
              className="rounded-full px-3 py-1.5 text-[12px] font-semibold cursor-pointer"
              style={
                driverId === d.id
                  ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                  : { background: 'var(--rd-bg)', color: 'var(--rd-mut)', border: '1px solid var(--rd-line)' }
              }
            >
              {d.name} · {d.vehicle}
            </button>
          ))}
        </div>
      </Panel>
      {driverId && (
        <Panel>
          {!data && (error ? <Hint>{error}</Hint> : <Loading what="driver account" />)}
          {data && (
            <>
              <SectionHead title={`Account · ${drivers.find((d) => d.id === driverId)?.name ?? driverId.slice(0, 8)}`} />
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2">
                <div className="rounded-xl px-2 py-2 text-center" style={{ background: 'var(--rd-acc)', color: 'var(--rd-onacc)' }}>
                  <div className="rd-serif font-extrabold text-[17px]">{naira(data.account.availableBalance)}</div>
                  <div className="text-[10.5px]">available balance</div>
                </div>
                <Stat label="total earnings" value={naira(data.account.totalEarnings)} />
                <Stat label="pending balance" value={naira(data.account.pendingBalance)} />
                <Stat label="settled earnings" value={naira(data.account.settledEarnings)} />
                <Stat label="signed adjustments" value={naira(data.account.adjustmentsTotal)} />
              </div>
              <Hint>
                Pending balance = payouts on journeys not yet completed. Available balance = pay
                able now (completed journeys + adjustments − confirmed and pending settlements).
                Gross collected through this driver: {naira(data.account.grossCollected)}.
                {data.account.directSettled ? (
                  <>
                    {' '}Paid automatically to their bank by Flutterwave (split payments):{' '}
                    <strong>{naira(data.account.directSettled)}</strong> — never part of the balances
                    above and excluded from settlement batches (no double payout).
                  </>
                ) : null}
              </Hint>

              <div className="mt-3"><AuthorizeBox note="Required before recording a financial adjustment." /></div>
              <div className="flex flex-wrap gap-2 mt-2">
                <input
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  placeholder="Amount ₦ (signed, e.g. 500 or -200)"
                  className="rounded-lg px-2.5 py-1.5 text-[12.5px] w-[200px]"
                  style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
                />
                <input
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Reason (min 10 characters — kept in the audit ledger)"
                  className="flex-1 min-w-[220px] rounded-lg px-2.5 py-1.5 text-[12.5px]"
                  style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
                />
                <SmallBtn onClick={adjust} >Record adjustment</SmallBtn>
              </div>
              {msg && <Hint>{msg}</Hint>}

              <h4 className="rd-serif font-bold text-[15px] mt-4 mb-1">Ledger history</h4>
              {data.account.ledger.length ? (
                data.account.ledger.map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-2 py-1.5 border-t" style={{ borderColor: 'var(--rd-line)' }}>
                    <div className="min-w-0">
                      <div className="font-semibold text-[12.5px]">
                        {LEDGER_TEXT[l.type] ?? l.type} {l.paymentRef ? `· ${l.paymentRef}` : ''}
                      </div>
                      <Hint>{l.reason || '—'} · {fmtTime(l.createdAt)}</Hint>
                    </div>
                    <div className="font-bold text-[13px] shrink-0" style={{ color: l.amount < 0 ? 'var(--rd-bad)' : 'var(--rd-ok)' }}>
                      {l.amount >= 0 ? '+' : ''}{naira(l.amount)}
                    </div>
                  </div>
                ))
              ) : (
                <Hint>No ledger entries for this driver yet.</Hint>
              )}

              <h4 className="rd-serif font-bold text-[15px] mt-4 mb-1">Transaction history</h4>
              {data.account.transactions.slice(0, 50).map((t) => (
                <div key={t.paymentId} className="flex items-center justify-between gap-2 py-1.5 border-t" style={{ borderColor: 'var(--rd-line)' }}>
                  <div className="min-w-0">
                    <div className="font-semibold text-[12.5px] truncate">{t.reference} · {t.riderName}</div>
                    <Hint>{t.tripType} · {fmtTime(t.createdAt)}</Hint>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-[12.5px]">{naira(t.netDriver)}</div>
                    <Chip tone={t.paymentStatus === 'success' ? 'ok' : t.paymentStatus === 'refunded' ? 'acc' : 'mut'}>{t.paymentStatus}</Chip>
                  </div>
                </div>
              ))}
              {data.account.transactions.length === 0 && <Hint>No payments through this driver yet.</Hint>}
            </>
          )}
        </Panel>
      )}
    </>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl px-2 py-2 text-center" style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}>
      <div className="rd-serif font-extrabold text-[16px] leading-none">{value}</div>
      <div className="text-[10.5px] mt-1" style={{ color: 'var(--rd-mut)' }}>{label}</div>
    </div>
  )
}

// ---- §4 settlements ----
type SettlementRow = {
  id: string
  driverId: string
  driverName: string
  amount: number
  status: string
  paymentCount: number
  note: string
  createdByName: string
  createdAt: number
  completedAt: number | null
  completedByName: string | null
  cancelledAt: number | null
}

export function DriverSettlements() {
  const { data, error, reload } = useApi<{
    settlements: SettlementRow[]
    eligible: Record<string, { reference: string; payout: number; createdAt: number }[]>
  }>('/api/owner/settlements', 0)
  const { data: people } = useApi<{ drivers: DriverRow[] }>('/api/owner/people')
  const { stepUp } = useStepUp()
  const [driverId, setDriverId] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const act = async (body: Record<string, unknown>) => {
    setMsg(null)
    const r = await apiPostJson('/api/owner/settlements', body, stepUp)
    if (r.ok) {
      // Surface the automatic Flutterwave bank transfer that follows a
      // settlement confirmation (see /api/owner/settlements).
      const p = (r.data as { payout?: PayoutResult } | undefined)?.payout
      if (body.action === 'confirm' && p) {
        if (p.attempted && p.ok) {
          setMsg(
            `Settlement confirmed — automatic transfer ${p.transferId} (${p.transferStatus}) sent to ${p.bank}.`
          )
        } else if (p.attempted) {
          setMsg(
            `Settlement confirmed, but the AUTOMATIC TRANSFER FAILED: ${p.error ?? 'unknown error'} — pay the driver manually and note it.`
          )
        } else {
          setMsg(`Settlement confirmed — auto-payout skipped: ${p.skipped ?? 'not attempted'}.`)
        }
      } else {
        setMsg('Done.')
      }
      reload()
    } else {
      setMsg(r.error || 'failed')
    }
  }

  if (error) return <Panel><Hint>{error}</Hint></Panel>
  return (
    <>
      <Panel>
        <SectionHead title="Driver Settlements" />
        <Hint>
          A settlement batch is created PENDING (not paid out), then CONFIRMED once the payout is
          made — only then is the amount described as settled. Only successful payments on
          COMPLETED journeys can be settled, and each payment can be settled at most once.
        </Hint>
        <div className="mt-3"><AuthorizeBox note="Required to create, confirm or cancel settlements." /></div>
        <div className="flex flex-wrap gap-2 mt-2 items-center">
          <select
            value={driverId}
            onChange={(e) => setDriverId(e.target.value)}
            className="rounded-lg px-2.5 py-1.5 text-[12.5px]"
            style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
          >
            <option value="">Select driver…</option>
            {(people?.drivers ?? []).map((d) => (
              <option key={d.id} value={d.id}>{d.name} · {d.vehicle}</option>
            ))}
          </select>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (e.g. weekly bank transfer)"
            className="flex-1 min-w-[180px] rounded-lg px-2.5 py-1.5 text-[12.5px]"
            style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
          />
          <SmallBtn
            onClick={() => driverId && act({ action: 'create', driverId, note })}
          >
            Create settlement
          </SmallBtn>
        </div>
        {msg && <Hint>{msg}</Hint>}
        {driverId && data?.eligible?.[driverId]?.length ? (
          <Hint>
            {data.eligible[driverId].length} eligible payment(s) totalling{' '}
            {naira(data.eligible[driverId].reduce((t, p) => t + p.payout, 0))} will be attached.
          </Hint>
        ) : null}
      </Panel>
      <Panel>
        <SectionHead title="Settlement history" />
        {!data && <Loading what="settlements" />}
        {data && data.settlements.length === 0 && <Hint>No settlements recorded yet.</Hint>}
        {data?.settlements.map((s) => (
          <div key={s.id} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold text-[13.5px]">
                  {s.driverName} <span style={{ color: 'var(--rd-mut)' }}>· {s.paymentCount} payment(s)</span>
                </div>
                <Hint>
                  {s.note || 'no note'} · created {fmtTime(s.createdAt)} by {s.createdByName}
                  {s.completedAt ? ` · confirmed ${fmtTime(s.completedAt)} by ${s.completedByName}` : ''}
                  {s.cancelledAt ? ` · cancelled ${fmtTime(s.cancelledAt)}` : ''}
                </Hint>
              </div>
              <div className="text-right shrink-0 flex flex-col items-end gap-1">
                <div className="font-bold text-[14px]">{naira(s.amount)}</div>
                <div className="flex gap-1 items-center">
                  <Chip tone={s.status === 'completed' ? 'ok' : s.status === 'pending' ? 'acc' : 'bad'}>{s.status}</Chip>
                  {s.status === 'pending' && (
                    <>
                      <SmallBtn onClick={() => act({ action: 'confirm', id: s.id })}>Confirm</SmallBtn>
                      <SmallBtn ghost onClick={() => act({ action: 'cancel', id: s.id, reason: 'owner decision' })}>Cancel</SmallBtn>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
      </Panel>
    </>
  )
}
