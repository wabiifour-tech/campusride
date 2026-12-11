'use client'

import { useState } from 'react'
import { Hint, Panel, SmallBtn, naira } from './ui'
import { apiFetch, apiGetJson } from '@/lib/rundrive/client'
import { VEHICLES } from '@/lib/rundrive/geo'

// Client-side mirror of the server's JourneyRecord (the server module
// stays server-only — it imports the database).
export type JourneyRecordClient = {
  transactionRef: string | null
  journeyRef: string
  bookingRef: string
  studentId: string
  studentName: string
  studentMatric: string | null
  department: string | null
  driverId: string | null
  driverName: string
  vehicleType: string | null
  vehicleReg: string | null
  category: 'shared' | 'charter'
  pickup: string
  destination: string
  bookedAt: number
  departedAt: number | null
  completedAt: number | null
  fare: number
  paymentStatus: string
  paymentRef: string | null
  journeyStatus: string
  journeyStatusLabel: string
  bookingStatus: string
  rating: number | null
}

const fmt = (t: number | null) => (t ? new Date(t).toLocaleString('en-NG') : '—')

export const inputStyle = {
  borderColor: 'var(--rd-line)',
  background: 'var(--rd-bg)',
  color: 'var(--rd-ink)',
}

const fieldCls = 'w-full py-2.5 px-3 rounded-[10px] border'

const paymentLabel = (s: string) =>
  s === 'success'
    ? 'Paid'
    : s === 'awaiting-payment'
      ? 'Awaiting payment'
      : s === 'refunded'
        ? 'Refunded'
        : s === 'failed'
          ? 'Failed'
          : s === 'pending'
            ? 'Pending'
            : 'Not paid'

const paymentColor = (s: string) =>
  s === 'success'
    ? 'var(--rd-ok)'
    : s === 'refunded' || s === 'failed'
      ? 'var(--rd-bad)'
      : 'var(--rd-mut)'

// One journey record; tap to expand the full accountability details
// (§5 — "open individual journey records for additional details").
export function JourneyRow({ r }: { r: JourneyRecordClient }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        style={{ background: 'none', border: 'none', padding: 0 }}
      >
        <div className="min-w-0">
          <div className="font-semibold text-[13.5px] truncate">
            {r.studentName}
            <span style={{ color: 'var(--rd-mut)' }}> · {r.studentMatric ?? 'no matric number'}</span>
          </div>
          <div className="text-[12px]" style={{ color: 'var(--rd-mut)' }}>
            {r.pickup} → {r.destination} · {r.driverName} · {r.vehicleType ?? '—'}
            {r.vehicleReg ? ` (${r.vehicleReg})` : ''} · {r.category} · {fmt(r.bookedAt)}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-bold text-[13.5px]">{naira(r.fare)}</div>
          <div className="text-[12px] font-semibold" style={{ color: paymentColor(r.paymentStatus) }}>
            {r.journeyStatusLabel} · {paymentLabel(r.paymentStatus).toLowerCase()}
          </div>
        </div>
      </button>
      {open && (
        <div
          className="mt-1.5 rounded-xl px-3 py-2 text-[12px] leading-relaxed"
          style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}
        >
          <div>Journey reference: {r.journeyRef}</div>
          <div>Booking reference: {r.bookingRef}</div>
          <div>Transaction reference: {r.transactionRef ?? 'no payment started'}</div>
          <div>
            Driver: {r.driverName} ({r.driverId ?? 'unassigned'}) · {r.vehicleType ?? '—'}
            {r.vehicleReg ? ` · ${r.vehicleReg}` : ''}
          </div>
          <div>Booked: {fmt(r.bookedAt)}</div>
          <div>Departed: {fmt(r.departedAt)}</div>
          <div>Completed: {fmt(r.completedAt)}</div>
          <div>
            Fare: {naira(r.fare)} · payment {paymentLabel(r.paymentStatus).toLowerCase()} · journey{' '}
            {r.journeyStatusLabel.toLowerCase()} · booking {r.bookingStatus}
            {r.rating != null ? ` · rated ★${r.rating}` : ''}
          </div>
        </div>
      )}
    </div>
  )
}

// ---- §5: STUDENT JOURNEY LOOKUP ----
type LookupResult = {
  profile: {
    studentId: string
    name: string
    matricNo: string | null
    department: string | null
    accountStatus: string
    registeredAt: number
    completedJourneys: number
    cancelledJourneys: number
    mostRecentJourney: {
      journeyRef: string
      driverName: string
      pickup: string
      destination: string
      completedAt: number | null
      category: string
    } | null
  }
  history: JourneyRecordClient[]
}

export function StudentLookup() {
  const [matric, setMatric] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<LookupResult | null>(null)

  const search = async () => {
    const q = matric.trim()
    if (!q) {
      setError('Enter a matriculation number, e.g. RUN/ACC/23/12345')
      return
    }
    setBusy(true)
    setError(null)
    setResult(null)
    const r = await apiGetJson<LookupResult>(`/api/admin/lookup?matric=${encodeURIComponent(q)}`)
    setBusy(false)
    if (!r.ok) {
      setError(r.error || 'Lookup failed')
      return
    }
    setResult(r.data ?? null)
  }

  const p = result?.profile
  return (
    <Panel>
      <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">
        Student Journey Lookup
      </h2>
      <Hint>
        Search a student by matriculation number (e.g. RUN/ACC/23/12345) to see their
        transportation profile and complete journey history. Searches are recorded in the
        administrative audit log.
      </Hint>
      <div className="flex gap-2 mt-2">
        <input
          aria-label="Matriculation number"
          value={matric}
          maxLength={40}
          placeholder="RUN/ACC/23/12345"
          autoCapitalize="characters"
          onChange={(e) => setMatric(e.target.value.toUpperCase())}
          onKeyDown={(e) => e.key === 'Enter' && search()}
          className={fieldCls}
          style={inputStyle}
        />
        <SmallBtn onClick={search} disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </SmallBtn>
      </div>
      {error && (
        <div className="mt-2 text-[13px] font-semibold" style={{ color: 'var(--rd-bad)' }}>
          {error}
        </div>
      )}
      {p && (
        <div className="mt-3">
          <div
            className="rounded-xl p-3"
            style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}
          >
            <div className="font-bold text-[15px]">{p.name}</div>
            <Hint>
              {p.matricNo ?? 'no matriculation number'}
              {p.department ? ` · department ${p.department}` : ''} · account {p.accountStatus.toLowerCase()} ·
              registered {new Date(p.registeredAt).toLocaleDateString('en-NG')}
            </Hint>
            <div className="grid grid-cols-2 gap-2 mt-2">
              <div className="rounded-xl px-3 py-2 text-center" style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}>
                <div className="rd-serif font-extrabold text-[18px] leading-none">{p.completedJourneys}</div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--rd-mut)' }}>completed journeys</div>
              </div>
              <div className="rounded-xl px-3 py-2 text-center" style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}>
                <div className="rd-serif font-extrabold text-[18px] leading-none">{p.cancelledJourneys}</div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--rd-mut)' }}>cancelled journeys</div>
              </div>
            </div>
            {p.mostRecentJourney ? (
              <Hint>
                Most recent recorded journey: {p.mostRecentJourney.pickup} →{' '}
                {p.mostRecentJourney.destination} with {p.mostRecentJourney.driverName} (
                {p.mostRecentJourney.category}), completed{' '}
                {p.mostRecentJourney.completedAt
                  ? new Date(p.mostRecentJourney.completedAt).toLocaleString('en-NG')
                  : '—'}
                .
              </Hint>
            ) : (
              <Hint>No completed journeys recorded yet.</Hint>
            )}
          </div>
          <div className="font-bold text-[15px] mt-3">
            Transportation history ({result!.history.length} record{result!.history.length === 1 ? '' : 's'})
          </div>
          <Hint>Chronological, newest first — tap a record for full details.</Hint>
          {result!.history.map((r) => (
            <JourneyRow key={r.bookingRef} r={r} />
          ))}
        </div>
      )}
    </Panel>
  )
}

// ---- §6: University Transportation Monitoring ----
type MonitoringResult = {
  stats: {
    studentsTransported: number
    completedJourneys: number
    activeJourneys: number
    cancelledJourneys: number
    registeredDrivers: number
    journeysByVehicle: { vehicle: string; journeys: number }[]
    popularPickups: { label: string; count: number }[]
    popularDestinations: { label: string; count: number }[]
    sharedJourneys: number
    charterJourneys: number
    sharedPassengers: number
    charterPassengers: number
  }
  records: JourneyRecordClient[]
}

const STATUSES = [
  ['Requested', 'open'],
  ['Accepted', 'accepted'],
  ['In progress', 'started'],
  ['Completed', 'done'],
  ['Cancelled', 'cancelled'],
  ['Declined', 'declined'],
  ['Expired', 'expired'],
] as const

function StatBox({ label, value }: { label: string; value: string | number }) {
  return (
    <div
      className="rounded-xl px-2 py-2 text-center"
      style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}
    >
      <div className="rd-serif font-extrabold text-[17px] leading-none">{value}</div>
      <div className="text-[10.5px] mt-1" style={{ color: 'var(--rd-mut)' }}>
        {label}
      </div>
    </div>
  )
}

export function Monitoring() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [matric, setMatric] = useState('')
  const [dept, setDept] = useState('')
  const [driverName, setDriverName] = useState('')
  const [destination, setDestination] = useState('')
  const [vehicle, setVehicle] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<MonitoringResult | null>(null)

  const apply = async () => {
    setBusy(true)
    setError(null)
    const sp = new URLSearchParams()
    if (from) sp.set('from', new Date(`${from}T00:00:00.000Z`).toISOString())
    if (to) sp.set('to', new Date(`${to}T00:00:00.000Z`).toISOString())
    if (matric.trim()) sp.set('matric', matric.trim().toUpperCase())
    if (dept.trim()) sp.set('dept', dept.trim().toUpperCase())
    if (driverName.trim()) sp.set('driverName', driverName.trim())
    if (destination.trim()) sp.set('destination', destination.trim())
    if (vehicle) sp.set('vehicle', vehicle)
    if (category) sp.set('category', category)
    if (status) sp.set('status', status)
    const r = await apiGetJson<MonitoringResult>(`/api/admin/monitoring?${sp.toString()}`)
    setBusy(false)
    if (!r.ok) {
      setError(r.error || 'Monitoring failed')
      return
    }
    setData(r.data ?? null)
  }

  const s = data?.stats
  return (
    <>
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">
          Transportation monitoring
        </h2>
        <Hint>
          University-wide transportation statistics computed from the actual booking and journey
          records. Filter by period, student, department, driver, destination, vehicle, category
          or status.
        </Hint>
        <div className="grid grid-cols-2 gap-2 mt-2">
          <input aria-label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={fieldCls} style={inputStyle} />
          <input aria-label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} className={fieldCls} style={inputStyle} />
          <input aria-label="Matriculation number" value={matric} maxLength={40} placeholder="Matric no (RUN/…)" onChange={(e) => setMatric(e.target.value.toUpperCase())} className={fieldCls} style={inputStyle} />
          <input aria-label="Department code" value={dept} maxLength={3} placeholder="Dept code (e.g. ACC)" onChange={(e) => setDept(e.target.value.toUpperCase())} className={fieldCls} style={inputStyle} />
          <input aria-label="Driver name" value={driverName} maxLength={60} placeholder="Driver name" onChange={(e) => setDriverName(e.target.value)} className={fieldCls} style={inputStyle} />
          <input aria-label="Destination" value={destination} maxLength={60} placeholder="Destination" onChange={(e) => setDestination(e.target.value)} className={fieldCls} style={inputStyle} />
          <select aria-label="Vehicle type" value={vehicle} onChange={(e) => setVehicle(e.target.value)} className={fieldCls} style={{ ...inputStyle, cursor: 'pointer' }}>
            <option value="">Any vehicle</option>
            {VEHICLES.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <select aria-label="Booking category" value={category} onChange={(e) => setCategory(e.target.value)} className={fieldCls} style={{ ...inputStyle, cursor: 'pointer' }}>
            <option value="">Any category</option>
            <option value="shared">Shared</option>
            <option value="charter">Charter</option>
          </select>
          <select aria-label="Journey status" value={status} onChange={(e) => setStatus(e.target.value)} className={fieldCls} style={{ ...inputStyle, cursor: 'pointer' }}>
            <option value="">Any status</option>
            {STATUSES.map(([label, value]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-2.5">
          <SmallBtn onClick={apply} disabled={busy}>
            {busy ? 'Loading…' : 'Apply filters'}
          </SmallBtn>
        </div>
        {error && (
          <div className="mt-2 text-[13px] font-semibold" style={{ color: 'var(--rd-bad)' }}>
            {error}
          </div>
        )}
      </Panel>

      {s && (
        <>
          <Panel>
            <div className="grid grid-cols-4 gap-2">
              <StatBox label="students transported" value={s.studentsTransported} />
              <StatBox label="completed journeys" value={s.completedJourneys} />
              <StatBox label="active journeys" value={s.activeJourneys} />
              <StatBox label="registered drivers" value={s.registeredDrivers} />
            </div>
            <div className="grid grid-cols-4 gap-2 mt-2">
              <StatBox label="shared journeys" value={s.sharedJourneys} />
              <StatBox label="charter journeys" value={s.charterJourneys} />
              <StatBox label="shared seats" value={s.sharedPassengers} />
              <StatBox label="charter seats" value={s.charterPassengers} />
            </div>
            {s.journeysByVehicle.length > 0 && (
              <div className="mt-3">
                <div className="font-bold text-[14px]">Journeys by vehicle type</div>
                <Hint>
                  {s.journeysByVehicle.map((v) => `${v.vehicle}: ${v.journeys}`).join(' · ')}
                </Hint>
              </div>
            )}
            {s.popularPickups.length > 0 && (
              <div className="mt-2">
                <div className="font-bold text-[14px]">Popular pickup locations</div>
                <Hint>
                  {s.popularPickups.map((p) => `${p.label} (${p.count})`).join(' · ')}
                </Hint>
              </div>
            )}
            {s.popularDestinations.length > 0 && (
              <div className="mt-2">
                <div className="font-bold text-[14px]">Popular destinations</div>
                <Hint>
                  {s.popularDestinations.map((p) => `${p.label} (${p.count})`).join(' · ')}
                </Hint>
              </div>
            )}
            {s.cancelledJourneys > 0 && (
              <Hint>Cancelled / terminated journeys in this selection: {s.cancelledJourneys}.</Hint>
            )}
          </Panel>
          <Panel>
            <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
              Journey records ({data!.records.length})
            </h3>
            <Hint>
              Every student booking in the filtered selection — tap for full details. Cancelled
              journeys stay listed and are never counted as completed.
            </Hint>
            {data!.records.slice(0, 100).map((r) => (
              <JourneyRow key={r.bookingRef} r={r} />
            ))}
            {data!.records.length > 100 && (
              <Hint>Showing the newest 100 records — export a report for the full selection.</Hint>
            )}
          </Panel>
        </>
      )}
    </>
  )
}

// ---- §7: reports + CSV/PDF export ----
type ReportResult = {
  type: string
  title: string
  summary: {
    period: { from: string; to: string }
    bookings: number
    completedJourneys: number
    studentsTransported: number
    cancelledJourneys: number
    sharedJourneys: number
    charterJourneys: number
    grossFares: number
  }
  records: JourneyRecordClient[]
}

export function Reports() {
  const [type, setType] = useState<'daily' | 'weekly' | 'monthly' | 'department'>('daily')
  const [date, setDate] = useState('')
  const [month, setMonth] = useState('')
  const [dept, setDept] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<ReportResult | null>(null)

  const params = () => {
    const sp = new URLSearchParams({ type })
    if (type === 'daily' || type === 'weekly') {
      if (date) sp.set('date', date)
    } else if (type === 'monthly') {
      if (month) sp.set('month', month)
    } else {
      sp.set('dept', dept.trim().toUpperCase())
    }
    return sp
  }

  const generate = async () => {
    if (type === 'department' && !/^[A-Z]{3}$/.test(dept.trim().toUpperCase())) {
      setError('Enter a 3-letter department code (e.g. ACC).')
      return
    }
    setBusy(true)
    setError(null)
    const r = await apiGetJson<ReportResult>(`/api/admin/reports?${params().toString()}`)
    setBusy(false)
    if (!r.ok) {
      setError(r.error || 'Report failed')
      return
    }
    setData(r.data ?? null)
  }

  // Authenticated download: fetch with the session token, then hand the
  // blob to the browser — works even where cookies are blocked.
  const download = async (format: 'csv' | 'pdf') => {
    if (type === 'department' && !/^[A-Z]{3}$/.test(dept.trim().toUpperCase())) {
      setError('Enter a 3-letter department code (e.g. ACC).')
      return
    }
    setBusy(true)
    try {
      const sp = params()
      sp.set('format', format)
      const res = await apiFetch(`/api/admin/reports?${sp.toString()}`)
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        setError((d as { error?: string }).error || 'Export failed')
        return
      }
      const blob = await res.blob()
      const disposition = res.headers.get('content-disposition') || ''
      const m = /filename="([^"]+)"/.exec(disposition)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = m ? m[1] : `rundrive-report.${format}`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } finally {
      setBusy(false)
    }
  }

  const s = data?.summary
  return (
    <>
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">
          Transportation reports
        </h2>
        <Hint>
          Daily, weekly, monthly and department-based transportation reports from the actual
          journey records. Exports (CSV / PDF) carry the student, driver and journey
          identification of every record; every export is audit-logged.
        </Hint>
        <div
          className="flex rounded-full border p-[3px] mt-2 mb-2"
          style={{ background: 'var(--rd-bg)', borderColor: 'var(--rd-line)' }}
        >
          {(['daily', 'weekly', 'monthly', 'department'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setType(t)
                setData(null)
                setError(null)
              }}
              className="flex-1 rounded-full px-2 py-1.5 text-[12px] font-semibold cursor-pointer capitalize"
              style={
                type === t
                  ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                  : { color: 'var(--rd-mut)' }
              }
            >
              {t}
            </button>
          ))}
        </div>
        {(type === 'daily' || type === 'weekly') && (
          <input aria-label="Anchor date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldCls} style={inputStyle} />
        )}
        {type === 'monthly' && (
          <input aria-label="Month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={fieldCls} style={inputStyle} />
        )}
        {type === 'department' && (
          <input
            aria-label="Department code"
            value={dept}
            maxLength={3}
            placeholder="Department code (e.g. ACC)"
            onChange={(e) => setDept(e.target.value.toUpperCase())}
            className={fieldCls}
            style={inputStyle}
          />
        )}
        <div className="flex gap-1.5 mt-2.5 flex-wrap">
          <SmallBtn onClick={generate} disabled={busy}>
            {busy ? 'Working…' : 'Generate report'}
          </SmallBtn>
          <SmallBtn ghost onClick={() => download('csv')} disabled={busy}>
            Export CSV
          </SmallBtn>
          <SmallBtn ghost onClick={() => download('pdf')} disabled={busy}>
            Export PDF
          </SmallBtn>
        </div>
        {error && (
          <div className="mt-2 text-[13px] font-semibold" style={{ color: 'var(--rd-bad)' }}>
            {error}
          </div>
        )}
      </Panel>
      {s && data && (
        <Panel>
          <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">{data.title}</h3>
          <Hint>
            {new Date(s.period.from).toLocaleString('en-NG')} – {new Date(s.period.to).toLocaleString('en-NG')} ·{' '}
            {s.bookings} booking record(s) · {s.completedJourneys} completed journey(s) ·{' '}
            {s.studentsTransported} student(s) transported · {s.cancelledJourneys} cancelled ·{' '}
            {s.sharedJourneys} shared / {s.charterJourneys} charter · {naira(s.grossFares)} in completed fares.
          </Hint>
          {data.records.slice(0, 60).map((r) => (
            <JourneyRow key={r.bookingRef} r={r} />
          ))}
          {data.records.length === 0 && <Hint>No journeys recorded in this period.</Hint>}
          {data.records.length > 60 && (
            <Hint>Showing the newest 60 records — the CSV/PDF export contains all of them.</Hint>
          )}
        </Panel>
      )}
    </>
  )
}
