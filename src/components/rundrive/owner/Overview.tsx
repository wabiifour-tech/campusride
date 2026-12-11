'use client'

// §1 Overview — platform-owner snapshot: operations, finances, integrity
// and the latest administrative activity, all from the live records.
import { Hint, Panel, naira } from '../ui'
import { Box, Chip, Loading, SectionHead, fmtTime, useApi } from './parts'
import type { FinanceResponse } from './Finance'

type ConsoleData = {
  totals: {
    riderAccounts: number
    ridersWithMatric: number
    registeredDrivers: number
    schoolAdministrators: number
    journeys: number
    completedJourneys: number
    activeJourneys: number
    cancelledJourneys: number
    sharedJourneys: number
    charterJourneys: number
    bookingRecords: number
    studentsTransported: number
    grossFares: number
    driverPayouts: number
    platformRevenue: number
  }
  driverSummaries: {
    driverId: string
    driverName: string
    journeys: number
    studentsTransported: number
    grossFares: number
  }[]
  integrity: {
    completedJourneyRecordsWithoutConfirmedPassenger: number
    confirmedSeatsWithUnsuccessfulPayment: number
    orphanBookings: number
  }
  auditLog: {
    id: string
    actorId: string
    actorName: string
    action: string
    detail: string
    at: number
  }[]
  retentionDays: number
}

export function Overview({ go }: { go: (section: string) => void }) {
  const console_ = useApi<ConsoleData>('/api/owner/console', 15000)
  const finance = useApi<FinanceResponse>('/api/owner/finance', 20000)
  if (console_.error) return <Panel><Hint>{console_.error}</Hint></Panel>
  if (!console_.data) return <Panel><Loading what="console overview" /></Panel>
  const t = console_.data.totals
  const f = finance.data?.financials
  const integrityOk =
    console_.data.integrity.completedJourneyRecordsWithoutConfirmedPassenger === 0 &&
    console_.data.integrity.confirmedSeatsWithUnsuccessfulPayment === 0 &&
    console_.data.integrity.orphanBookings === 0
  return (
    <>
      <Panel>
        <SectionHead title="Overview" />
        <Hint>
          Platform-owner oversight across accounts, journeys, finances and administrative
          activity. Every figure is computed from the live records — nothing is projected or
          cached.
        </Hint>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <Box label="rider accounts" value={t.riderAccounts} />
          <Box label="with matric no" value={t.ridersWithMatric} />
          <Box label="drivers" value={t.registeredDrivers} />
          <Box label="school admins" value={t.schoolAdministrators} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <Box label="completed journeys" value={t.completedJourneys} />
          <Box label="active journeys" value={t.activeJourneys} />
          <Box label="cancelled journeys" value={t.cancelledJourneys} />
          <Box label="students transported" value={t.studentsTransported} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          <Box label="passenger payments" value={f ? naira(f.totalPassengerPayments) : '…'} accent />
          <Box label="platform deductions" value={f ? naira(f.totalPlatformDeductions) : '…'} />
          <Box label="pending settlements" value={f ? naira(f.pendingSettlements) : '…'} />
          <Box label="confirmed settlements" value={f ? naira(f.completedSettlements) : '…'} />
        </div>
      </Panel>

      <Panel>
        <SectionHead title="Record integrity">
          <Chip tone={integrityOk ? 'ok' : 'bad'}>{integrityOk ? 'all consistent' : 'check needed'}</Chip>
        </SectionHead>
        <Hint>
          {integrityOk
            ? 'Every completed journey has confirmed passengers, every confirmed seat has a successful payment, and no orphan bookings exist.'
            : 'Inconsistencies detected — investigate below.'}{' '}
          Completed journeys without a confirmed passenger:{' '}
          {console_.data.integrity.completedJourneyRecordsWithoutConfirmedPassenger} · confirmed
          seats without successful payment:{' '}
          {console_.data.integrity.confirmedSeatsWithUnsuccessfulPayment} · orphan bookings:{' '}
          {console_.data.integrity.orphanBookings}.
        </Hint>
      </Panel>

      <Panel>
        <SectionHead title="Driver summaries" />
        {console_.data.driverSummaries.length ? (
          console_.data.driverSummaries.slice(0, 10).map((d) => (
            <div key={d.driverId} className="flex items-center justify-between gap-2 py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
              <div className="min-w-0">
                <div className="font-semibold text-[13.5px] truncate">{d.driverName}</div>
                <Hint>{d.journeys} journey(s) · {d.studentsTransported} student(s) transported</Hint>
              </div>
              <div className="font-bold text-[13.5px] shrink-0">{naira(d.grossFares)}</div>
            </div>
          ))
        ) : (
          <Hint>No driver journeys recorded yet.</Hint>
        )}
        <Hint>
          <button type="button" onClick={() => go('earnings')} className="underline cursor-pointer">
            Open Driver Earnings for per-driver balances and settlements →
          </button>
        </Hint>
      </Panel>

      <Panel>
        <SectionHead title="Latest administrative activity" />
        {console_.data.auditLog.slice(0, 6).map((a) => (
          <div key={a.id} className="py-1.5 border-t" style={{ borderColor: 'var(--rd-line)' }}>
            <div className="font-semibold text-[12.5px]">
              {a.action} <span style={{ color: 'var(--rd-mut)' }}>· {a.actorName}</span>
            </div>
            <Hint>{a.detail || '—'} · {fmtTime(a.at)}</Hint>
          </div>
        ))}
        {console_.data.auditLog.length === 0 && <Hint>No administrative access recorded yet.</Hint>}
        <Hint>
          <button type="button" onClick={() => go('security')} className="underline cursor-pointer">
            See the full audit log →
          </button>
        </Hint>
      </Panel>
    </>
  )
}
