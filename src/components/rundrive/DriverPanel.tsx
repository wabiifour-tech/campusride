'use client'

import { useEffect, useMemo, useState } from 'react'
import { Avatar, Btn, FieldLabel, Hint, Panel, Price, SmallBtn, naira } from './ui'
import { km, VEHICLES } from '@/lib/rundrive/geo'
import { charterFare } from '@/lib/rundrive/fees'
import { apiGetJson } from '@/lib/rundrive/client'
import type { DriverDTO, RideDTO } from '@/lib/rundrive/types'

// One transported-student record in the driver's transaction history
// (mirror of the server's JourneyRecord — the server module is server-only).
type TxRecord = {
  transactionRef: string | null
  journeyRef: string
  bookingRef: string
  studentId: string
  studentName: string
  studentMatric: string | null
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
  journeyStatus: string
  journeyStatusLabel: string
  bookingStatus: string
  rating: number | null
}

const fmtTime = (t: number | null) =>
  t ? new Date(t).toLocaleString('en-NG') : 'not recorded'

const paymentLabel = (s: string) =>
  s === 'success'
    ? 'paid'
    : s === 'awaiting-payment'
      ? 'awaiting payment'
      : s === 'refunded'
        ? 'refunded'
        : s === 'failed'
          ? 'failed'
          : s

export const BANKS = [
  'Access Bank',
  'First Bank of Nigeria',
  'GTBank',
  'UBA',
  'Zenith Bank',
  'Union Bank',
  'Fidelity Bank',
  'Sterling Bank',
  'FCMB',
  'Ecobank',
  'Stanbic IBTC',
  'Wema Bank',
  'Kuda MFB',
  'OPay',
  'Palmpay',
  'Moniepoint MFB',
]

// Human-readable availability, derived server-side from the driver's active
// trip. Drives the status chip and the start-gate hint.
const AVAIL_TEXT: Record<DriverDTO['avail'], string> = {
  available: 'Online — available for new trips',
  'shared-open': 'Shared trip open for more passengers',
  full: 'Shared trip full — ready to depart',
  charter: 'Reserved for a charter booking',
  travelling: 'Travelling — trip in progress',
  offline: 'Offline',
}

function SeatStatus({ p }: { p: RideDTO['passengers'][number] }) {
  const color =
    p.status === 'confirmed' ? 'var(--rd-ok)' : p.status === 'hold' ? 'var(--rd-acc)' : 'var(--rd-mut)'
  const text =
    p.status === 'confirmed' ? 'paid' : p.status === 'hold' ? 'paying' : 'requested'
  return (
    <span className="text-[12px] font-semibold shrink-0" style={{ color }}>
      {text}
    </span>
  )
}

export default function DriverPanel({
  me,
  myDriver,
  activeRide,
  targetedRequest,
  openRides,
  earnings,
  names,
  pos,
  sentOffers,
  register,
  sendOffer,
  startTrip,
  completeTrip,
  acceptDirect,
  declineDirect,
  acceptPassenger,
  declinePassenger,
  cancelTrip,
  toggleOnline,
}: {
  me: string
  myDriver: DriverDTO | null
  activeRide: [string, RideDTO] | null
  targetedRequest: [string, RideDTO] | null
  openRides: [string, RideDTO][]
  earnings: { gross: number; payout: number } | null
  names: Record<string, string>
  pos: { lat: number; lng: number } | null
  sentOffers: Record<string, number>
  register: (
    vehicle: string,
    plate: string,
    vehicleModel: string,
    vehicleColour: string,
    bankName: string,
    accountNumber: string,
    accountName: string
  ) => void
  sendOffer: (rideId: string) => void
  startTrip: (rideId: string) => void
  completeTrip: (rideId: string) => void
  acceptDirect: (rideId: string) => void
  declineDirect: (rideId: string) => void
  acceptPassenger: (rideId: string, passengerId: string) => void
  declinePassenger: (rideId: string, passengerId: string) => void
  cancelTrip: (rideId: string) => void
  toggleOnline: (online: boolean) => void
}) {
  const [vehicle, setVehicle] = useState('Keke')
  const [plate, setPlate] = useState('')
  const [vehicleModel, setVehicleModel] = useState('')
  const [vehicleColour, setVehicleColour] = useState('')
  const [bankName, setBankName] = useState(BANKS[0])
  const [accountNumber, setAccountNumber] = useState('')
  const [accountName, setAccountName] = useState('')
  const nm = (id: string) => names[id] || 'Student'

  const inputStyle = {
    borderColor: 'var(--rd-line)',
    background: 'var(--rd-bg)',
    color: 'var(--rd-ink)',
  }

  // ---- transaction history (every transported student, with their
  // matriculation number) — fetched from the driver's own transactions
  // endpoint, refreshed as journeys complete. Hooks live ABOVE the
  // not-registered early return (Rules of Hooks). ----
  const [tx, setTx] = useState<TxRecord[] | null>(null)
  const activeKey = activeRide ? activeRide[0] : null
  useEffect(() => {
    let live = true
    const load = () =>
      apiGetJson<{ transactions: TxRecord[] }>('/api/driver/transactions').then((r) => {
        if (live && r.ok && r.data) setTx(r.data.transactions)
      })
    load()
    const t = setInterval(load, 10000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [activeKey])

  // Group the per-passenger records under their common journey.
  const journeys = useMemo(() => {
    const byJourney = new Map<string, TxRecord[]>()
    for (const r of tx ?? []) {
      const list = byJourney.get(r.journeyRef) || []
      list.push(r)
      byJourney.set(r.journeyRef, list)
    }
    return [...byJourney.entries()]
      .map(([ref, records]) => ({ ref, records }))
      .sort(
        (a, z) =>
          (z.records[0].completedAt ?? z.records[0].bookedAt) -
          (a.records[0].completedAt ?? a.records[0].bookedAt)
      )
  }, [tx])

  // Not registered yet.
  if (!myDriver) {
    return (
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0">Register as a driver</h2>
        <FieldLabel htmlFor="v">Vehicle</FieldLabel>
        <select
          id="v"
          value={vehicle}
          onChange={(e) => setVehicle(e.target.value)}
          className="w-full py-3 px-3 rounded-[10px] border cursor-pointer"
          style={inputStyle}
        >
          {VEHICLES.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <Hint>
          Keke carries 3 passengers, a car 6, a shuttle bus 8 and a bike 1 on shared trips —
          you will also receive charter requests for the whole vehicle.
        </Hint>
        <FieldLabel htmlFor="vm">Vehicle make &amp; model</FieldLabel>
        <input
          id="vm"
          value={vehicleModel}
          maxLength={60}
          placeholder="e.g. Toyota Corolla"
          onChange={(e) => setVehicleModel(e.target.value)}
          className="w-full py-3 px-3 rounded-[10px] border"
          style={inputStyle}
        />
        <FieldLabel htmlFor="vc">Vehicle colour</FieldLabel>
        <input
          id="vc"
          value={vehicleColour}
          maxLength={30}
          placeholder="e.g. Silver"
          onChange={(e) => setVehicleColour(e.target.value)}
          className="w-full py-3 px-3 rounded-[10px] border"
          style={inputStyle}
        />
        <FieldLabel htmlFor="pl8">Plate or ID</FieldLabel>
        <input
          id="pl8"
          value={plate}
          maxLength={16}
          placeholder="e.g. RU-214"
          onChange={(e) => setPlate(e.target.value)}
          className="w-full py-3 px-3 rounded-[10px] border"
          style={inputStyle}
        />

        <FieldLabel htmlFor="bnk">Bank (payout account)</FieldLabel>
        <select
          id="bnk"
          value={bankName}
          onChange={(e) => setBankName(e.target.value)}
          className="w-full py-3 px-3 rounded-[10px] border cursor-pointer"
          style={inputStyle}
        >
          {BANKS.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
        <FieldLabel htmlFor="acc">Account number</FieldLabel>
        <input
          id="acc"
          value={accountNumber}
          inputMode="numeric"
          maxLength={10}
          placeholder="10-digit NUBAN"
          onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
          className="w-full py-3 px-3 rounded-[10px] border"
          style={inputStyle}
        />
        <FieldLabel htmlFor="acn">Account name</FieldLabel>
        <input
          id="acn"
          value={accountName}
          maxLength={60}
          placeholder="Name on the account"
          onChange={(e) => setAccountName(e.target.value)}
          className="w-full py-3 px-3 rounded-[10px] border"
          style={inputStyle}
        />
        <Hint>
          Your payout account is where ride earnings are settled (fares minus the platform fee).
          Only the last 4 digits are ever shown to others. An administrator must approve you
          before you can accept rides.
        </Hint>
        <Btn
          onClick={() =>
            register(vehicle, plate, vehicleModel, vehicleColour, bankName, accountNumber, accountName)
          }
        >
          Register to drive
        </Btn>
      </Panel>
    )
  }

  const payout =
    myDriver.bankName && myDriver.accountMasked ? (
      <Hint>
        Payouts go to {myDriver.bankName} {myDriver.accountMasked}
        {myDriver.accountName ? ` (${myDriver.accountName})` : ''}.
      </Hint>
    ) : (
      <Hint>Add a payout account so your earnings can be settled to you.</Hint>
    )

  // Approval banner.
  const approval =
    myDriver.suspended ? (
      <div
        className="rounded-xl border-2 p-3 mt-2"
        style={{ borderColor: 'var(--rd-bad)' }}
      >
        <div className="font-bold text-[14px]" style={{ color: 'var(--rd-bad)' }}>
          Your driving access is suspended
        </div>
        <Hint>Contact a CampusRide administrator to be reinstated.</Hint>
      </div>
    ) : !myDriver.approved ? (
      <div className="rounded-xl border-2 p-3 mt-2" style={{ borderColor: 'var(--rd-acc)' }}>
        <div className="font-bold text-[14px]" style={{ color: 'var(--rd-acc)' }}>
          Awaiting admin approval
        </div>
        <Hint>
          You can finish your profile now; once an administrator approves you, go online to receive
          rides.
        </Hint>
      </div>
    ) : null

  // Completed trips ledger. Payout = fares minus platform + processing fees.
  const historyPanel = (
    <Panel>
      <div className="flex justify-between items-baseline">
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0">Transaction history</h2>
        <Price>{naira(earnings?.payout ?? 0)}</Price>
      </div>
      <Hint>
        {earnings && (tx?.length ?? 0) > 0
          ? `${naira(earnings.gross)} in fares · ${naira(earnings.payout)} after platform and processing fees. Every registered student you transported is listed with their matriculation number.`
          : (tx?.length ?? 0) > 0
            ? 'Every registered student you transported is listed with their matriculation number, newest journeys first.'
            : 'Completed journeys and the students you transported will appear here.'}
      </Hint>
      {journeys.map(({ ref, records }) => {
        const head = records[0]
        const transported = records.filter((r) => r.journeyStatus === 'done' && r.bookingStatus === 'confirmed')
        const total = transported.reduce((t, r) => t + r.fare, 0)
        return (
          <div
            key={ref}
            className="py-2.5 border-t"
            style={{ borderColor: 'var(--rd-line)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[14px]">
                {head.category === 'charter' ? 'Charter journey' : 'Shared journey'}
                {transported.length > 1 ? ` · ${transported.length} students` : ''}
              </div>
              <div className="font-bold text-[14px] shrink-0">{naira(total)}</div>
            </div>
            <Hint>
              {head.pickup} to {head.destination} · {head.vehicleType ?? 'vehicle'}
              {head.vehicleReg ? ` · ${head.vehicleReg}` : ''} · departed {fmtTime(head.departedAt)} ·
              completed {fmtTime(head.completedAt)} · journey ref {ref.slice(-8)}
            </Hint>
            {/* Every passenger — full name AND matriculation number, each
                student listed separately under the same journey (§2). */}
            <div className="mt-1.5">
              {records.map((r) => (
                <div
                  key={r.bookingRef}
                  className="flex items-center justify-between gap-2 py-1.5"
                  style={{ borderTop: '1px dashed var(--rd-line)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold truncate">{r.studentName}</div>
                    <div className="text-[12px]" style={{ color: 'var(--rd-mut)' }}>
                      {r.studentMatric ?? 'no matriculation number'} · booking {r.bookingRef.slice(-8)}
                      {r.transactionRef ? ` · txn ${r.transactionRef}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-bold text-[13.5px]">{naira(r.fare)}</div>
                    <div
                      className="text-[12px] font-semibold"
                      style={{
                        color:
                          r.paymentStatus === 'success'
                            ? 'var(--rd-ok)'
                            : r.paymentStatus === 'refunded' || r.paymentStatus === 'failed'
                              ? 'var(--rd-bad)'
                              : 'var(--rd-mut)',
                      }}
                    >
                      {paymentLabel(r.paymentStatus)} · {r.journeyStatusLabel.toLowerCase()}
                      {r.rating != null ? ` · ★${r.rating}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </Panel>
  )

  // Availability chip (server-derived state machine).
  const availChip = (
    <div className="flex items-center gap-2 mt-2.5">
      <span
        className="inline-block w-[9px] h-[9px] rounded-full"
        style={{
          background:
            myDriver.avail === 'available' || myDriver.avail === 'shared-open'
              ? 'var(--rd-ok)'
              : myDriver.avail === 'full' || myDriver.avail === 'charter'
                ? 'var(--rd-acc)'
                : myDriver.avail === 'travelling'
                  ? 'var(--rd-brand)'
                  : 'var(--rd-mut)',
        }}
      />
      <span className="font-bold text-[15px]">{AVAIL_TEXT[myDriver.avail]}</span>
    </div>
  )

  // Active trip: collecting passengers (accepted) or underway (started).
  if (activeRide) {
    const [id, r] = activeRide
    const isCharter = r.tripType === 'charter'
    const confirmed = r.seats.confirmed
    const capacity = r.seats.capacity
    const joinRequests = r.passengers.filter((p) => p.status === 'pending')
    const liveSeats = r.passengers.filter((p) => p.status === 'hold' || p.status === 'confirmed')
    const canStart = isCharter ? confirmed >= 1 : confirmed >= capacity
    return (
      <>
      <Panel>
        <div className="flex justify-between items-baseline">
          <h2 className="rd-serif font-bold text-[19px] leading-tight m-0">
            {r.status === 'started' ? 'Trip in progress' : isCharter ? 'Charter booking' : 'Shared trip'}
          </h2>
          <Price>{naira(earnings?.payout ?? (r.price ?? r.fare) * Math.max(1, confirmed))}</Price>
        </div>
        <Hint>
          {r.fromLabel} to {r.toLabel} ·{' '}
          {isCharter
            ? `${naira(r.price ?? r.fare)} for the whole vehicle`
            : `${naira(r.price ?? r.fare)} per seat · ${confirmed} of ${capacity} seats paid`}
        </Hint>
        {availChip}

        {/* Additional passengers asking to join this shared trip. The driver
            sees their pickup and destination before accepting. */}
        {r.status === 'accepted' && !isCharter && joinRequests.length > 0 && (
          <>
            <div className="font-bold text-[15px] mt-3">Passengers asking to join</div>
            {joinRequests.map((p) => (
              <div
                key={p.id}
                className="py-2.5 border-t"
                style={{ borderColor: 'var(--rd-line)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-[14px] truncate">{nm(p.riderId)}</div>
                  {/* The joiner's own register fare — computed from THEIR
                      destination's approved classification. */}
                  <Price>{naira(p.fare)}</Price>
                </div>
                <Hint>
                  Pickup {p.fromLabel} → Destination {p.toLabel}
                </Hint>
                <div className="flex gap-1.5 mt-1.5">
                  <SmallBtn onClick={() => acceptPassenger(id, p.id)}>
                    Accept passenger
                  </SmallBtn>
                  <SmallBtn ghost onClick={() => declinePassenger(id, p.id)}>
                    Decline
                  </SmallBtn>
                </div>
              </div>
            ))}
          </>
        )}

        {/* Confirmed + paying seats on this trip. */}
        {liveSeats.length > 0 && (
          <div className="mt-3">
            <div className="font-bold text-[15px]">
              {isCharter ? 'Booking' : `Seats (${confirmed}/${capacity} paid)`}
            </div>
            {liveSeats.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 py-2 border-t"
                style={{ borderColor: 'var(--rd-line)' }}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[14px] truncate">{nm(p.riderId)}</div>
                  <Hint>
                    {p.fromLabel} → {p.toLabel}
                  </Hint>
                </div>
                <SeatStatus p={p} />
              </div>
            ))}
          </div>
        )}

        {r.status === 'accepted' ? (
          <>
            <Btn disabled={!canStart} onClick={() => startTrip(id)}>
              {canStart
                ? 'Start trip'
                : isCharter
                  ? 'Waiting for charter payment'
                  : `Departs when all ${capacity} seats are paid (${confirmed} now)`}
            </Btn>
            {canStart && <Hint>All seats are confirmed — you can depart.</Hint>}
            <Btn alt onClick={() => cancelTrip(id)}>
              Cancel trip (seats refunded)
            </Btn>
          </>
        ) : (
          <Btn onClick={() => completeTrip(id)}>Complete trip</Btn>
        )}
      </Panel>
      {historyPanel}
      </>
    )
  }

  // Direct request from a student who chose this driver.
  const direct = targetedRequest ? (
    <div
      className="rounded-xl border-2 p-3 mt-2.5"
      style={{ borderColor: 'var(--rd-acc)', background: 'var(--rd-card)' }}
    >
      <div className="font-bold text-[15px]">
        🙋 {nm(targetedRequest[1].riderId)} chose you
        {targetedRequest[1].tripType === 'charter' ? ' — charter' : ''}
      </div>
      <Hint>
        {targetedRequest[1].fromLabel} to {targetedRequest[1].toLabel} ·{' '}
        {naira(targetedRequest[1].fare)}
        {targetedRequest[1].tripType === 'shared' ? ' per seat' : ' for the whole vehicle'} · fixed
        university fare
      </Hint>
      <div className="flex gap-1.5 mt-2">
        <SmallBtn onClick={() => acceptDirect(targetedRequest[0])}>
          Accept {naira(targetedRequest[1].fare)}
        </SmallBtn>
        <SmallBtn ghost onClick={() => declineDirect(targetedRequest[0])}>
          Decline
        </SmallBtn>
      </div>
    </div>
  ) : null

  return (
    <>
    <Panel>
      <div className="flex justify-between items-baseline">
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0">Ride requests</h2>
        <Price>{naira(earnings?.payout ?? 0)}</Price>
      </div>
      <div className="mt-1">{payout}</div>
      {approval}
      {availChip}

      {/* Online toggle */}
      {!myDriver.suspended && myDriver.approved && (
        <div className="flex items-center justify-between gap-2.5 mt-2.5">
          <div className="flex items-center gap-2">
            <span
              className="inline-block w-[9px] h-[9px] rounded-full"
              style={{ background: myDriver.isOnline ? 'var(--rd-ok)' : 'var(--rd-mut)' }}
            />
            <span className="font-bold text-[15px]">
              {myDriver.isOnline ? 'Online' : 'Offline'}
            </span>
          </div>
          <SmallBtn
            ghost={!myDriver.isOnline}
            onClick={() => toggleOnline(!myDriver.isOnline)}
          >
            {myDriver.isOnline ? 'Go offline' : 'Go online'}
          </SmallBtn>
        </div>
      )}

      {direct ?? (
        <div className="mt-2">
          <Hint>
            {myDriver.approved && !myDriver.suspended
              ? myDriver.isOnline
                ? 'Shared-trip and charter requests appear here. While a shared trip has free seats, compatible passengers can still join it — but you will not receive unrelated new trips.'
                : 'Go online to receive trip requests.'
              : 'Requests appear once you are approved and online.'}
          </Hint>
        </div>
      )}

      {/* Broadcast requests: only approved + online drivers can act. Drivers
          with an active trip are blocked server-side and see no list. The
          price is ALWAYS the university-approved register fare — shared:
          fixed per-seat fare for the destination; charter: the approved
          whole-vehicle fare for THIS driver's vehicle type. Drivers cannot
          negotiate, increase or decrease it. */}
      {myDriver.approved && !myDriver.suspended && myDriver.isOnline && openRides.length > 0 && (
        <>
          {openRides.map(([id, r]) => {
            const d = km(pos, r.riderPos || r.fromPos)
            const sent = sentOffers[id]
            const isCharterRide = r.tripType === 'charter'
            // Register price for THIS driver's vehicle (charter) or the
            // destination's fixed per-seat fare (shared). Null = this
            // vehicle is not in the approved charter schedule (Bike).
            const myPrice = isCharterRide
              ? charterFare(myDriver.vehicle, r.destFareClass ?? 'standard')
              : r.fare
            return (
              <div
                key={id}
                className="flex items-center gap-2.5 py-3 border-t"
                style={{ borderColor: 'var(--rd-line)' }}
              >
                <Avatar>🙋</Avatar>
                <div className="flex-1 min-w-0">
                  <div className="font-bold">
                    {nm(r.riderId)}
                    {isCharterRide ? ' · charter' : ''}
                  </div>
                  <Hint>
                    {r.fromLabel} to {r.toLabel}
                    {d != null ? ` · ${d.toFixed(1)} km from you` : ''}
                  </Hint>
                  <div className="flex gap-1.5 mt-1.5 flex-wrap">
                    {sent ? (
                      <Hint>Offer sent: {naira(sent)} — fixed university fare</Hint>
                    ) : myPrice == null ? (
                      <Hint>Charter is not available for your vehicle (Keke, Car and Shuttle only).</Hint>
                    ) : (
                      <SmallBtn onClick={() => sendOffer(id)}>Accept {naira(myPrice)}</SmallBtn>
                    )}
                  </div>
                </div>
                {myPrice != null && <Price>{naira(myPrice)}</Price>}
              </div>
            )
          })}
        </>
      )}
    </Panel>
    {historyPanel}
    </>
  )
}
