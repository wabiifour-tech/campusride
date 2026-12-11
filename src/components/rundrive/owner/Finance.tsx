'use client'

// §2 Financial Management + §3 Transactions — the platform-owner
// financial dashboard and the full transaction-level ledger view.
import { useMemo, useState } from 'react'
import { Hint, Panel, naira } from '../ui'
import { Box, Chip, Loading, SectionHead, fmtTime, useApi } from './parts'

export type FinanceRow = {
  paymentId: string
  reference: string
  riderId: string
  riderName: string
  riderMatric: string | null
  driverId: string | null
  driverName: string
  rideId: string
  bookingRef: string | null
  vehicleType: string | null
  vehicleReg: string | null
  tripType: string
  grossFare: number
  platformFee: number
  processingFee: number
  netDriver: number
  paymentStatus: string
  gatewayStatus: string | null
  settlementStatus: 'settled' | 'settlement-pending' | 'unsettled'
  settlementRef: string | null
  createdAt: number
}

export type PlatformFinancials = {
  totalPassengerPayments: number
  grossRevenue: number
  totalPlatformDeductions: number
  totalProcessingFees: number
  driverEarnings: number
  pendingSettlements: number
  completedSettlements: number
  pendingSettlementCount: number
  completedSettlementCount: number
  failedTransactions: number
  failedTransactionsTotal: number
  refundsTotal: number
  refundCount: number
  reversalTotal: number
  adjustmentsTotal: number
  transactionCount: number
  successCount: number
  platformRevenue: number
}

export type FinanceResponse = { financials: PlatformFinancials; transactions: FinanceRow[] }

export function useFinance() {
  return useApi<FinanceResponse>('/api/owner/finance', 20000)
}

// ---- §2 dashboard ----
export function FinancialManagement() {
  const { data, error } = useFinance()
  if (error) return <Panel><Hint>{error}</Hint></Panel>
  if (!data) return <Panel><Loading what="financial records" /></Panel>
  const f = data.financials
  const unsettled = f.driverEarnings + f.adjustmentsTotal + f.reversalTotal - f.completedSettlements - f.pendingSettlements
  return (
    <>
      <Panel>
        <SectionHead title="Financial Management" />
        <Hint>
          Every naira that moves through the platform. All figures derive from the live payment
          records — nothing here is a projection.
        </Hint>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <Box label="passenger payments" value={naira(f.totalPassengerPayments)} accent />
          <Box label="gross revenue" value={naira(f.grossRevenue)} />
          <Box label="platform deductions" value={naira(f.totalPlatformDeductions)} />
          <Box label="processing fees" value={naira(f.totalProcessingFees)} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <Box label="driver earnings" value={naira(f.driverEarnings)} />
          <Box label={`pending settlements (${f.pendingSettlementCount})`} value={naira(f.pendingSettlements)} />
          <Box label={`completed settlements (${f.completedSettlementCount})`} value={naira(f.completedSettlements)} />
          <Box label="unsettled driver balance" value={naira(unsettled)} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <Box label={`failed transactions (${f.failedTransactions})`} value={naira(f.failedTransactionsTotal)} />
          <Box label={`refunds (${f.refundCount})`} value={naira(f.refundsTotal)} />
          <Box label="reversals (driver view)" value={naira(f.reversalTotal)} />
          <Box label="signed adjustments" value={naira(f.adjustmentsTotal)} />
        </div>
      </Panel>
      <Panel>
        <SectionHead title="Funds separation" />
        <Hint>
          Collected funds {naira(f.totalPassengerPayments)} · driver liabilities{' '}
          {naira(f.driverEarnings + f.adjustmentsTotal + f.reversalTotal)} · platform revenue{' '}
          {naira(f.platformRevenue)} · actual confirmed settlements {naira(f.completedSettlements)}.
          A driver balance is only described as paid out once a settlement has been CONFIRMED —
          pending settlements stay liabilities.
        </Hint>
      </Panel>
    </>
  )
}

// ---- §2 transaction-level view ----
const STATUS_TONE: Record<string, 'ok' | 'bad' | 'mut' | 'acc'> = {
  success: 'ok',
  failed: 'bad',
  refunded: 'acc',
  pending: 'mut',
}

export function Transactions() {
  const { data, error } = useFinance()
  const [status, setStatus] = useState('')
  const [trip, setTrip] = useState('')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const rows = useMemo(() => {
    if (!data) return []
    return data.transactions.filter((r) => {
      if (status && r.paymentStatus !== status) return false
      if (trip && r.tripType !== trip) return false
      if (search) {
        const q = search.toLowerCase()
        const hay = `${r.reference} ${r.riderName} ${r.riderMatric ?? ''} ${r.driverName} ${r.vehicleReg ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [data, status, trip, search])
  if (error) return <Panel><Hint>{error}</Hint></Panel>
  if (!data) return <Panel><Loading what="transactions" /></Panel>
  return (
    <Panel>
      <SectionHead title="Transactions">
        <Hint>{rows.length} of {data.transactions.length} shown</Hint>
      </SectionHead>
      <Hint>
        Every platform payment with its booking chain: rider, driver, vehicle, booking type,
        gross fare, platform deduction, net driver earnings, payment and settlement status.
      </Hint>
      <div className="flex flex-wrap gap-2 mt-2">
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg px-2.5 py-1.5 text-[12.5px]"
          style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
        >
          <option value="">All payment statuses</option>
          <option value="success">Success</option>
          <option value="pending">Pending</option>
          <option value="failed">Failed</option>
          <option value="refunded">Refunded</option>
        </select>
        <select
          value={trip}
          onChange={(e) => setTrip(e.target.value)}
          className="rounded-lg px-2.5 py-1.5 text-[12.5px]"
          style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
        >
          <option value="">Shared + Charter</option>
          <option value="shared">Shared only</option>
          <option value="charter">Charter only</option>
        </select>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search reference, rider, driver, plate…"
          className="flex-1 min-w-[180px] rounded-lg px-2.5 py-1.5 text-[12.5px]"
          style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
        />
      </div>
      {rows.slice(0, 150).map((r) => (
        <div key={r.paymentId} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
          <button
            type="button"
            onClick={() => setOpen(open === r.paymentId ? null : r.paymentId)}
            className="w-full text-left flex items-center justify-between gap-2 cursor-pointer"
          >
            <div className="min-w-0">
              <div className="font-semibold text-[13.5px] truncate">
                {r.reference}
                <span style={{ color: 'var(--rd-mut)' }}> · {r.riderName}</span>
              </div>
              <Hint>
                {r.driverName} · {r.tripType === 'charter' ? 'Charter' : 'Shared'} ·{' '}
                {r.vehicleType ?? '—'} {r.vehicleReg ? `(${r.vehicleReg})` : ''} · {fmtTime(r.createdAt)}
              </Hint>
            </div>
            <div className="text-right shrink-0 flex flex-col items-end gap-1">
              <div className="font-bold text-[13.5px]">{naira(r.grossFare)}</div>
              <div className="flex gap-1">
                <Chip tone={STATUS_TONE[r.paymentStatus] ?? 'mut'}>{r.paymentStatus}</Chip>
                {r.paymentStatus === 'success' && (
                  <Chip tone={r.settlementStatus === 'settled' ? 'ok' : r.settlementStatus === 'settlement-pending' ? 'acc' : 'mut'}>
                    {r.settlementStatus === 'settled'
                      ? 'settled'
                      : r.settlementStatus === 'settlement-pending'
                        ? 'settlement pending'
                        : 'unsettled'}
                  </Chip>
                )}
              </div>
            </div>
          </button>
          {open === r.paymentId && (
            <div
              className="rounded-xl px-3 py-2.5 mt-2 text-[12.5px]"
              style={{ background: 'var(--rd-bg)' }}
            >
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-1">
                <span>Booking: <b>{r.bookingRef ?? '—'}</b></span>
                <span>Journey: <b>{r.rideId.slice(-10)}…</b></span>
                <span>Matric: <b>{r.riderMatric ?? 'no matric'}</b></span>
                <span>Gross fare: <b>{naira(r.grossFare)}</b></span>
                <span>Platform deduction: <b>{naira(r.platformFee)}</b></span>
                <span>Processing fee: <b>{naira(r.processingFee)}</b></span>
                <span>Net driver earnings: <b>{naira(r.netDriver)}</b></span>
                <span>Gateway: <b>{r.gatewayStatus ?? '—'}</b></span>
                <span>Settlement ref: <b>{r.settlementRef?.slice(-8) ?? '—'}</b></span>
              </div>
            </div>
          )}
        </div>
      ))}
      {rows.length === 0 && <Hint>No transactions match these filters.</Hint>}
      {rows.length > 150 && <Hint>Showing the newest 150 — refine the filters to see older records.</Hint>}
    </Panel>
  )
}
