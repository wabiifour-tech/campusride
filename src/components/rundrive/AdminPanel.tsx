'use client'

import { useState } from 'react'
import { Hint, Panel, SmallBtn, Avatar, naira } from './ui'
import { VEHICLE_ICONS } from '@/lib/rundrive/geo'
import { StudentLookup, Monitoring, Reports } from './Accountability'
import DirectorySection from './DirectorySection'
import PayoutAccounts from './PayoutAccounts'
import type { DriverDTO, RideDTO } from '@/lib/rundrive/types'

// Administrator dashboard sections. The accountability sections
// (Student Journey Lookup / Monitoring / Reports) are ADMIN ONLY — the
// server enforces this on every request; the tabs are just navigation.
type Section = 'overview' | 'payouts' | 'directory' | 'lookup' | 'monitoring' | 'reports'

// One driver's completed transactions: every transported student listed
// separately under their common journey — full name AND matriculation
// number (the state route includes passenger matrics for administrators).
function DriverHistory({
  driverId,
  transactions,
  names,
}: {
  driverId: string
  transactions: RideDTO[]
  names: Record<string, string>
}) {
  const rides = transactions.filter((r) => r.driverId === driverId)
  const total = rides.reduce(
    (t, r) => t + r.passengers.filter((p) => p.paid).reduce((s, p) => s + p.fare, 0),
    0
  )
  return (
    <div
      className="rounded-xl border p-3 mt-2 mb-2"
      style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-bg)' }}
    >
      <div className="flex justify-between items-baseline">
        <div className="font-bold text-[14px]">Transactions with riders</div>
        <div className="font-bold text-[14px]">{naira(total)}</div>
      </div>
      <Hint>
        {rides.length
          ? `${rides.length} completed transaction${rides.length === 1 ? '' : 's'}, newest first — every transported student is listed with their matriculation number.`
          : 'No completed rides with riders yet.'}
      </Hint>
      {rides.map((r) => {
        const paid = r.passengers.filter((p) => p.paid)
        return (
          <div key={r.id} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[13.5px]">
                {r.tripType === 'charter' ? 'Charter journey' : 'Shared journey'}
                {paid.length > 1 ? ` · ${paid.length} students` : ''}
              </div>
              <div className="font-bold text-[13.5px] shrink-0">
                {naira(paid.reduce((s, p) => s + p.fare, 0))}
              </div>
            </div>
            <Hint>
              {r.fromLabel} to {r.toLabel} · {new Date(r.at).toLocaleString('en-NG')}
              {r.completedAt ? ` · completed ${new Date(r.completedAt).toLocaleString('en-NG')}` : ''}
              {r.rating != null ? ` · rated ★${r.rating}` : ''}
            </Hint>
            {paid.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 py-1"
                style={{ borderTop: '1px dashed var(--rd-line)' }}
              >
                <div className="min-w-0 text-[12.5px]">
                  <span className="font-semibold">{names[p.riderId] || 'Student'}</span>
                  <span style={{ color: 'var(--rd-mut)' }}> · {p.matric ?? 'no matric number'}</span>
                </div>
                <div className="text-[12.5px] font-semibold shrink-0">{naira(p.fare)}</div>
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}

type Payment = {
  id: string
  reference: string
  rideId: string
  amount: number
  status: string
  platformFee: number
  processingFee: number
  driverPayout: number
  at: number
}
type Stats = { users: number; drivers: number; pending: number; rides: number; platformRevenue?: number }

function StatBox({ label, value }: { label: string; value: string | number }) {
  return (
    <div
      className="rounded-xl px-3 py-2.5 text-center"
      style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}
    >
      <div className="rd-serif font-extrabold text-[19px] leading-none">{value}</div>
      <div className="text-[11px] mt-1" style={{ color: 'var(--rd-mut)' }}>
        {label}
      </div>
    </div>
  )
}

// Administrator dashboard: the ONLY place driver approval and suspension
// change. Rendered only when the server session says this user is an admin
// (transport staff signed up with the server's admin code).
export default function AdminPanel({
  drivers,
  names,
  payments,
  stats,
  transactions,
  setStatus,
  deleteDriver,
}: {
  drivers: Record<string, DriverDTO>
  names: Record<string, string>
  payments: Payment[]
  stats?: Stats
  transactions: RideDTO[] // every completed rider<->driver transaction
  setStatus: (driverId: string, patch: Record<string, boolean>) => void
  deleteDriver: (driverId: string) => void
}) {
  // Which driver's transaction history is expanded (the History button).
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  // Which dashboard section is active.
  const [section, setSection] = useState<Section>('overview')
  // Toast channel shared with the directory manager (add/edit/merge notes).
  const [dirNote, setDirNote] = useState('')
  const dirNoteFn = (msg: string) => setDirNote(msg)
  // Unapproved drivers first — they are the ones waiting to be reviewed.
  const list = Object.values(drivers).sort((a, b) => {
    const pend = Number(b.approved) - Number(a.approved)
    return pend !== 0 ? pend : a.id.localeCompare(b.id)
  })
  const pendingList = list.filter((d) => !d.approved)
  const pending = stats?.pending ?? pendingList.length

  return (
    <>
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">Admin dashboard</h2>
        {/* Section navigation — driver administration vs. the Student
            Transportation Accountability sections (§5 / §6 / §7). */}
        <div
          className="flex rounded-full border p-[3px] mt-2 mb-1"
          style={{ background: 'var(--rd-bg)', borderColor: 'var(--rd-line)' }}
        >
          {([
            ['overview', 'Overview'],
            ['payouts', 'Payouts'],
            ['directory', 'Directory'],
            ['lookup', 'Journey Lookup'],
            ['monitoring', 'Monitoring'],
            ['reports', 'Reports'],
          ] as const).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setSection(v)}
              className="flex-1 rounded-full px-2 py-1.5 text-[12px] font-semibold cursor-pointer"
              style={
                section === v
                  ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                  : { color: 'var(--rd-mut)' }
              }
            >
              {label}
            </button>
          ))}
        </div>
        {section === 'overview' && (
          <>
            <Hint>
              Approve new drivers, suspend troublemakers, and audit payments below. Payouts to
              drivers are automatic for registered accounts (Payouts tab) — the platform fee
              settles to your Flutterwave balance and the rest goes straight to the driver's bank.
            </Hint>
            <div className="grid grid-cols-4 gap-2 mt-3">
              <StatBox label="Riders" value={stats?.users ?? '—'} />
              <StatBox label="Drivers" value={stats?.drivers ?? '—'} />
              <StatBox label="Pending" value={pending} />
              <StatBox label="Rides" value={stats?.rides ?? '—'} />
            </div>
            {stats?.platformRevenue != null && stats.platformRevenue > 0 && (
              <Hint>
                Platform revenue from completed trips: {naira(stats.platformRevenue)} (shared fees per
                passenger, charter fees per booking; the rest is settled to drivers).
              </Hint>
            )}
            <a
              href="/admin/notifications"
              className="block rounded-xl px-4 py-3 font-bold text-[14px] no-underline text-center mt-3"
              style={{
                background: 'var(--rd-brand)',
                color: 'var(--rd-onbrand)',
                border: '1.5px solid transparent',
              }}
            >
              Notification Gateway →
            </a>
            <Hint>
              Email &amp; SMS message centre: delivery history, templates, OTP audit and the
              dry-run/live switch for Resend and Termii.
            </Hint>
          </>
        )}
      </Panel>

      {/* ---- Automatic driver payouts (Flutterwave split payments) ---- */}
      {section === 'payouts' && <PayoutAccounts />}

      {/* ---- Student Transportation Accountability sections ---- */}
      {section === 'directory' && <DirectorySection note={dirNoteFn} />}
      {section === 'directory' && dirNote && (
        <Panel>
          <Hint>{dirNote}</Hint>
        </Panel>
      )}
      {section === 'lookup' && <StudentLookup />}
      {section === 'monitoring' && <Monitoring />}
      {section === 'reports' && <Reports />}

      {section === 'overview' && (
        <>
      {/* Pending driver approvals — unmissable. New drivers CANNOT be seen
          by riders until an administrator approves them here, so this banner
          sits at the very top of the admin dashboard. */}
      {pendingList.length > 0 && (
        <Panel>
          <div
            className="rounded-xl px-3 py-2.5"
            style={{ background: 'var(--rd-acc)', color: '#1a1a1a' }}
          >
            <div className="font-bold text-[15px]">
              {pendingList.length} driver{pendingList.length === 1 ? '' : 's'} waiting for your approval
            </div>
            <div className="text-[12px]">
              Riders cannot see or select these drivers until you approve them.
            </div>
          </div>
          {pendingList.map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between gap-2 py-2.5 border-t mt-1"
              style={{ borderColor: 'var(--rd-line)' }}
            >
              <div className="min-w-0">
                <div className="font-bold text-[14px] truncate">
                  {names[d.id] || 'Driver'} · {d.vehicle} · {d.plate}
                </div>
                <Hint>registered and waiting — approve to make {names[d.id] || 'them'} visible to riders</Hint>
              </div>
              <div className="shrink-0">
                <SmallBtn onClick={() => setStatus(d.id, { approved: true })}>Approve</SmallBtn>
              </div>
            </div>
          ))}
        </Panel>
      )}

      <Panel>
        <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
          Driver approval{pending ? ` · ${pending} waiting` : ''}
        </h3>
        {list.length ? (
          list.map((d) => (
            <div key={d.id}>
              <div
                className="flex items-center gap-2.5 py-3 border-t"
                style={{ borderColor: 'var(--rd-line)' }}
              >
                <Avatar>{VEHICLE_ICONS[d.vehicle] || '🚗'}</Avatar>
                <div className="flex-1 min-w-0">
                  <div className="font-bold">
                    {names[d.id] || 'Driver'}
                    {d.suspended ? ' · suspended' : !d.approved ? ' · unapproved' : ''}
                  </div>
                  <Hint>
                    {d.vehicle}
                    {d.vehicleModel ? ` · ${d.vehicleModel}` : ''} · {d.plate} ·{' '}
                    {d.isOnline ? 'online' : 'offline'} · {d.completedRides} rides
                    {d.rating != null ? ` · ★ ${d.rating.toFixed(1)}` : ''}
                    {d.accountMasked ? ` · ${d.bankName ?? ''} ${d.accountMasked}` : ''}
                  </Hint>
                  <div className="flex gap-1.5 mt-1.5 flex-wrap">
                    {d.approved ? (
                      <SmallBtn ghost onClick={() => setStatus(d.id, { approved: false })}>
                        Unapprove
                      </SmallBtn>
                    ) : (
                      <SmallBtn onClick={() => setStatus(d.id, { approved: true })}>
                        Approve
                      </SmallBtn>
                    )}
                    {d.suspended ? (
                      <SmallBtn onClick={() => setStatus(d.id, { suspended: false })}>
                        Reinstate
                      </SmallBtn>
                    ) : (
                      <SmallBtn ghost onClick={() => setStatus(d.id, { suspended: true })}>
                        Suspend
                      </SmallBtn>
                    )}
                    <SmallBtn
                      ghost={historyFor !== d.id}
                      onClick={() => setHistoryFor(historyFor === d.id ? null : d.id)}
                    >
                      History
                    </SmallBtn>
                    <SmallBtn
                      ghost
                      onClick={() => {
                        if (
                          window.confirm(
                            `Delete driver ${names[d.id] || ''} (${d.plate}) for good? Their driver profile and rides will be removed. This cannot be undone.`
                          )
                        )
                          deleteDriver(d.id)
                      }}
                    >
                      Delete
                    </SmallBtn>
                  </div>
                </div>
              </div>
              {historyFor === d.id && (
                <DriverHistory driverId={d.id} transactions={transactions} names={names} />
              )}
            </div>
          ))
        ) : (
          <Hint>
            <span className="block py-2">No drivers registered yet.</span>
          </Hint>
        )}
      </Panel>

      <Panel>
        <h3 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">Payments</h3>
        {payments.length ? (
          <div className="mt-1">
            {payments.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 py-2 border-t"
                style={{ borderColor: 'var(--rd-line)' }}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[14px] truncate">{p.reference}</div>
                  <Hint>{new Date(p.at).toLocaleString('en-NG')}</Hint>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-bold text-[14px]">{naira(p.amount)}</div>
                  {p.status === 'success' ? (
                    <Hint>
                      fee {naira(p.platformFee)} · payout {naira(p.driverPayout)}
                    </Hint>
                  ) : (
                    <Hint>{p.status}</Hint>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Hint>
            <span className="block py-2">No payments recorded yet.</span>
          </Hint>
        )}
      </Panel>
        </>
      )}
    </>
  )
}
