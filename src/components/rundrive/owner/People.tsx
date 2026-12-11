'use client'

// §6 Rider Management · §7 Driver Management · §8 Vehicle Management.
import { useMemo, useState } from 'react'
import { Hint, Panel, naira } from '../ui'
import { Chip, Loading, SectionHead, fmtTime, useApi } from './parts'

type RiderRow = {
  id: string
  name: string
  matricNo: string | null
  department: string | null
  accountStatus: string
  createdAt: number
  bookings: number
  completedJourneys: number
}

type DriverRow = {
  id: string
  name: string
  vehicle: string
  plate: string
  vehicleModel: string | null
  vehicleColour: string | null
  approved: boolean
  suspended: boolean
  online: boolean
  lastSeenAt: number | null
  bankName: string | null
  accountNumberMasked: string | null
  accountName: string | null
  createdAt: number
  journeys: number
  completedJourneys: number
}

type VehicleRow = {
  driverId: string
  driverName: string
  vehicleType: string
  plate: string
  model: string | null
  colour: string | null
  approved: boolean
  suspended: boolean
  journeys: number
  completedJourneys: number
}

type PeopleResponse = { riders: RiderRow[]; drivers: DriverRow[]; vehicles: VehicleRow[] }

function usePeople() {
  return useApi<PeopleResponse>('/api/owner/people', 20000)
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full rounded-lg px-2.5 py-1.5 text-[12.5px] mt-2"
      style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
    />
  )
}

// ---- §6 riders ----
export function RiderManagement() {
  const { data, error } = usePeople()
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const all = data?.riders ?? []
    if (!q) return all
    const t = q.toLowerCase()
    return all.filter((r) => `${r.name} ${r.matricNo ?? ''} ${r.department ?? ''}`.toLowerCase().includes(t))
  }, [data, q])
  if (error) return <Panel><Hint>{error}</Hint></Panel>
  if (!data) return <Panel><Loading what="rider accounts" /></Panel>
  return (
    <Panel>
      <SectionHead title="Rider Management"><Hint>{rows.length} account(s)</Hint></SectionHead>
      <Hint>
        Registered rider accounts with their verified matriculation numbers. Matric numbers are
        visible only inside this console and the authorised school dashboards — never in public
        interfaces.
      </Hint>
      <SearchBox value={q} onChange={setQ} placeholder="Search name, matric number, department…" />
      {rows.slice(0, 100).map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-2 py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
          <div className="min-w-0">
            <div className="font-semibold text-[13.5px] truncate">{r.name}</div>
            <Hint>
              {r.matricNo ?? 'no matric number'} · {r.department ? `dept ${r.department} · ` : ''}
              joined {fmtTime(r.createdAt)}
            </Hint>
          </div>
          <div className="text-right shrink-0 flex flex-col items-end gap-1">
            <Chip tone={r.accountStatus === 'active' ? 'ok' : 'brand'}>{r.accountStatus}</Chip>
            <Hint>{r.completedJourneys} completed · {r.bookings} booking(s)</Hint>
          </div>
        </div>
      ))}
      {rows.length === 0 && <Hint>No rider accounts match.</Hint>}
    </Panel>
  )
}

// ---- §7 drivers ----
export function DriverManagement() {
  const { data, error } = usePeople()
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const all = data?.drivers ?? []
    if (!q) return all
    const t = q.toLowerCase()
    return all.filter((d) => `${d.name} ${d.plate} ${d.vehicle}`.toLowerCase().includes(t))
  }, [data, q])
  if (error) return <Panel><Hint>{error}</Hint></Panel>
  if (!data) return <Panel><Loading what="drivers" /></Panel>
  return (
    <Panel>
      <SectionHead title="Driver Management"><Hint>{rows.length} driver(s)</Hint></SectionHead>
      <Hint>
        Bank account numbers are masked — full details never leave the server. Driver approval
        and suspension actions live in the School Administrator dashboard; this view is oversight.
      </Hint>
      <SearchBox value={q} onChange={setQ} placeholder="Search name, plate, vehicle type…" />
      {rows.map((d) => (
        <div key={d.id} className="flex items-center justify-between gap-2 py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
          <div className="min-w-0">
            <div className="font-semibold text-[13.5px] truncate">
              {d.name} <span style={{ color: 'var(--rd-mut)' }}>· {d.vehicle} · {d.plate}</span>
            </div>
            <Hint>
              {[d.vehicleModel, d.vehicleColour].filter(Boolean).join(' · ') || 'no model details'} ·{' '}
              {d.bankName ? `${d.bankName} ${d.accountNumberMasked ?? ''}` : 'no bank details'} ·
              last seen {fmtTime(d.lastSeenAt)}
            </Hint>
          </div>
          <div className="text-right shrink-0 flex flex-col items-end gap-1">
            <div className="flex gap-1">
              <Chip tone={d.approved ? 'ok' : 'acc'}>{d.approved ? 'approved' : 'unapproved'}</Chip>
              {d.suspended && <Chip tone="bad">suspended</Chip>}
              {d.online && <Chip tone="brand">online</Chip>}
            </div>
            <Hint>{d.completedJourneys} completed · {d.journeys} total</Hint>
          </div>
        </div>
      ))}
      {rows.length === 0 && <Hint>No drivers match.</Hint>}
    </Panel>
  )
}

// ---- §8 vehicles ----
export function VehicleManagement() {
  const { data, error } = usePeople()
  if (error) return <Panel><Hint>{error}</Hint></Panel>
  if (!data) return <Panel><Loading what="vehicles" /></Panel>
  const byType = new Map<string, VehicleRow[]>()
  for (const v of data.vehicles) {
    byType.set(v.vehicleType, [...(byType.get(v.vehicleType) ?? []), v])
  }
  return (
    <Panel>
      <SectionHead title="Vehicle Management"><Hint>{data.vehicles.length} registered vehicle(s)</Hint></SectionHead>
      <Hint>
        Every registered vehicle with its operator and journey record. Keke · Car · Shuttle
        capacity limits and matching rules are unchanged.
      </Hint>
      {[...byType.entries()].map(([type, list]) => (
        <div key={type} className="mt-3">
          <div className="font-bold text-[14px]">
            {type} <span style={{ color: 'var(--rd-mut)' }}>· {list.length}</span>
          </div>
          {list.map((v) => (
            <div key={v.driverId} className="flex items-center justify-between gap-2 py-1.5 border-t" style={{ borderColor: 'var(--rd-line)' }}>
              <div className="min-w-0">
                <div className="font-semibold text-[13px] truncate">
                  {v.plate} <span style={{ color: 'var(--rd-mut)' }}>· {v.driverName}</span>
                </div>
                <Hint>{[v.model, v.colour].filter(Boolean).join(' · ') || 'no model details'}</Hint>
              </div>
              <div className="text-right shrink-0 flex flex-col items-end gap-1">
                <div className="flex gap-1">
                  <Chip tone={v.approved ? 'ok' : 'acc'}>{v.approved ? 'approved' : 'unapproved'}</Chip>
                  {v.suspended && <Chip tone="bad">suspended</Chip>}
                </div>
                <Hint>{v.completedJourneys} completed journeys</Hint>
              </div>
            </div>
          ))}
        </div>
      ))}
      {data.vehicles.length === 0 && <Hint>No vehicles registered yet.</Hint>}
    </Panel>
  )
}
