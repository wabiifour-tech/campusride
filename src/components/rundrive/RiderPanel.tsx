'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Btn, FieldLabel, Hint, Panel, Price, SmallBtn, Avatar, naira } from './ui'
import { VEHICLE_ICONS, km } from '@/lib/rundrive/geo'
import { CHARTER_FARE, SHARED_FARE, charterFare } from '@/lib/rundrive/fees'
import LocationPicker from './LocationPicker'
import type {
  DriverDTO,
  LandmarkDTO,
  OfferDTO,
  PassengerDTO,
  RideDTO,
  TripType,
} from '@/lib/rundrive/types'

// Seconds the completion card waits before automatically returning the
// rider to the "Where to?" booking screen — enough time to rate the driver;
// rating or the Done button returns instantly.
const DONE_AUTO_RETURN_S = 60

// Destination compatibility for joining an in-progress shared trip: the
// journey's destination must be the same landmark, or within this radius of
// the rider's chosen destination (mirrors the server-side matcher's
// DEST_RADIUS_M; the server re-validates on the actual join request).
const DEST_MATCH_M = 350

// Status chip for one seat on a shared trip / charter booking.
function SeatChip({ p }: { p: PassengerDTO }) {
  const map: Record<string, { text: string; color: string }> = {
    pending: { text: 'Awaiting driver approval', color: 'var(--rd-acc)' },
    hold: { text: 'Awaiting payment', color: 'var(--rd-acc)' },
    confirmed: { text: 'Confirmed', color: 'var(--rd-ok)' },
  }
  const s = map[p.status]
  if (!s) return null
  return (
    <span className="text-[12px] font-semibold" style={{ color: s.color }}>
      {s.text}
    </span>
  )
}

// The rider's own state on an accepted trip: pay to confirm a reserved seat,
// or wait for the remaining passengers while the vehicle fills up.
function SeatCard({
  r,
  my,
  nm,
  drivers,
  paySeat,
  cancelSeat,
  paying,
}: {
  r: RideDTO
  my: PassengerDTO
  nm: (id: string) => string
  drivers: Record<string, DriverDTO>
  paySeat: (passengerId: string) => void
  cancelSeat: (rideId: string, passengerId: string) => void
  paying: boolean
}) {
  const ds = drivers[r.driverId || '']
  const isCharter = r.tripType === 'charter'
  const confirmed = r.seats.confirmed
  const capacity = r.seats.capacity
  const others = r.passengers.filter((p) => p.riderId !== my.riderId)
  return (
    <Panel>
      <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-2.5">
        {isCharter ? 'Your charter is reserved' : 'Your shared trip'}
      </h2>
      <div className="flex items-center gap-2.5">
        <Avatar>{VEHICLE_ICONS[ds?.vehicle] || '🚗'}</Avatar>
        <div className="flex-1 min-w-0">
          <div className="font-bold">{nm(r.driverId || '')}</div>
          <Hint>
            {ds?.vehicle || ''}
            {ds?.vehicleModel ? ` · ${ds.vehicleModel}` : ''}
            {ds?.vehicleColour ? ` · ${ds.vehicleColour}` : ''} · {ds?.plate || ''}
          </Hint>
        </div>
        <Price>{naira(my.fare)}</Price>
      </div>

      {my.status === 'hold' ? (
        <>
          <div
            className="rounded-xl border-2 p-3 mt-2.5"
            style={{ borderColor: 'var(--rd-acc)' }}
          >
            <div className="font-bold text-[14px]">
              {isCharter ? 'Pay to confirm your charter' : 'Pay to confirm your seat'}
            </div>
            <Hint>
              Your seat is reserved for a short while. Payment goes through CampusRide — the
              driver is paid out after the platform fee. {isCharter ? 'The vehicle departs once your charter is confirmed.' : 'The vehicle departs when every seat is confirmed.'}
            </Hint>
            <Btn disabled={paying} onClick={() => paySeat(my.id)}>
              {paying ? 'Opening payment…' : `Pay ${naira(my.fare)} now`}
            </Btn>
          </div>
        </>
      ) : (
        <div
          className="rounded-xl border p-3 mt-2.5"
          style={{ borderColor: 'var(--rd-ok)' }}
        >
          <div className="font-bold text-[14px]" style={{ color: 'var(--rd-ok)' }}>
            {isCharter ? 'Charter confirmed — paid' : `Seat confirmed · ${confirmed} of ${capacity} seats paid`}
          </div>
          <Hint>
            {isCharter
              ? 'Your whole-vehicle booking is paid. The driver will depart shortly.'
              : capacity > confirmed
                ? `The vehicle waits until all ${capacity} seats are confirmed before departing. ${capacity - confirmed} more passenger${capacity - confirmed === 1 ? '' : 's'} needed.`
                : 'All seats are confirmed — the driver will depart shortly.'}
          </Hint>
        </div>
      )}

      {others.length > 0 && (
        <div className="mt-2">
          <Hint>Fellow passengers on this trip:</Hint>
          {others.map((p) => (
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
              <SeatChip p={p} />
            </div>
          ))}
        </div>
      )}

      <Btn alt onClick={() => cancelSeat(r.id, my.id)}>
        {my.status === 'confirmed' ? 'Cancel my seat (refunded)' : 'Cancel my seat'}
      </Btn>
    </Panel>
  )
}

// Trip finished: a brief "Ride completed successfully" confirmation with the
// rating stars. Whichever happens first — the rider submits a rating, taps
// Done, or the countdown runs out — the dashboard automatically returns to
// the "Where to?" booking screen (no refresh; the trip stays saved in the
// database and history either way).
function CompletedCard({
  r,
  my,
  nm,
  rateRide,
  dismiss,
}: {
  r: RideDTO
  my: PassengerDTO | null
  nm: (id: string) => string
  rateRide: (rideId: string, rating: number) => void
  dismiss: () => void
}) {
  const [left, setLeft] = useState(DONE_AUTO_RETURN_S)
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => (s <= 0 ? 0 : s - 1)), 1000)
    return () => clearInterval(t)
  }, [r.id])
  useEffect(() => {
    if (left <= 0) dismiss()
  }, [left, dismiss])
  return (
    <Panel>
      <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-2">
        Ride completed successfully
      </h2>
      <Hint>
        {r.fromLabel} to {r.toLabel} with {nm(r.driverId || '')}
        {my ? ` · ${naira(my.fare)} paid through CampusRide` : ''}. Rate your ride:
      </Hint>
      <div className="flex gap-1 mt-2">
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            aria-label={`${i} stars`}
            onClick={() => rateRide(r.id, i)}
            className="text-[34px] leading-none px-0.5 cursor-pointer"
            style={{ color: 'var(--rd-acc)' }}
          >
            ★
          </button>
        ))}
      </div>
      <Btn alt onClick={dismiss}>
        Done — book another ride
      </Btn>
      <Hint>Back to booking in {left}s — rate your driver or tap Done to return now.</Hint>
    </Panel>
  )
}

// Countdown card shown while a selected driver decides.
function PendingCard({
  r,
  nm,
  cancelRide,
}: {
  r: RideDTO
  nm: (id: string) => string
  cancelRide: (rideId: string) => void
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const remaining = r.expiresAt != null ? Math.max(0, Math.ceil((r.expiresAt - now) / 1000)) : 0
  return (
    <Panel>
      <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-2 flex items-center">
        <span
          className="inline-block w-[9px] h-[9px] rounded-full mr-2 rd-pulse"
          style={{ background: 'var(--rd-acc)' }}
        />
        Waiting for {nm(r.targetedDriverId || '')}
      </h2>
      <Hint>
        {r.fromLabel} to {r.toLabel} · {naira(r.fare)} · expires in {remaining}s
      </Hint>
      <Btn alt onClick={() => cancelRide(r.id)}>
        Cancel request
      </Btn>
    </Panel>
  )
}

function DriverCard({
  d,
  name,
  action,
  actionLabel,
}: {
  d: DriverDTO
  name: string
  action?: () => void
  actionLabel?: string
}) {
  const vehicle = [d.vehicleModel, d.vehicleColour].filter(Boolean).join(' · ')
  const j = d.avail === 'shared-open' ? d.journey : null
  return (
    <div
      className="flex items-center gap-2.5 py-3 border-t"
      style={{ borderColor: 'var(--rd-line)' }}
    >
      <Avatar>{VEHICLE_ICONS[d.vehicle] || '🚗'}</Avatar>
      <div className="flex-1 min-w-0">
        <div className="font-bold">{name}</div>
        <Hint>
          {d.vehicle}
          {vehicle ? ` · ${vehicle} · ` : ' · '}{d.plate}
        </Hint>
        <Hint>
          {d.rating != null
            ? `★ ${d.rating.toFixed(1)} · ${d.completedRides} ride${d.completedRides === 1 ? '' : 's'}`
            : d.completedRides > 0
              ? `${d.completedRides} ride${d.completedRides === 1 ? '' : 's'}`
              : 'New driver'}
        </Hint>
        {j && (
          <Hint>
            <span className="font-semibold" style={{ color: 'var(--rd-acc)' }}>
              Shared trip to {j.toLabel}
            </span>{' '}
            · {j.seatsLeft} seat{j.seatsLeft === 1 ? '' : 's'} left · {naira(j.price)} per seat
          </Hint>
        )}
      </div>
      {action && (
        <SmallBtn onClick={action}>{actionLabel ?? 'Select'}</SmallBtn>
      )}
    </div>
  )
}

// The approved charter fare line for a destination classification — shown
// wherever a charter price depends on the accepting driver's vehicle type.
function charterLine(fareClass: 'standard' | 'higher'): string {
  return (Object.keys(CHARTER_FARE) as (keyof typeof CHARTER_FARE)[])
    .map((v) => `${v} ${naira(CHARTER_FARE[v][fareClass])}`)
    .join(' · ')
}

export default function RiderPanel({
  me,
  activeRide,
  outcome,
  offers,
  drivers,
  availableDrivers,
  names,
  landmarks,
  from,
  to,
  tripType,
  setFrom,
  setTo,
  setTripType,
  paying,
  request,
  requestToDriver,
  acceptOffer,
  cancelRide,
  cancelSeat,
  rateRide,
  paySeat,
  dismissDone,
}: {
  me: string
  activeRide: [string, RideDTO] | null
  outcome: 'declined' | 'expired' | null
  offers: OfferDTO[]
  drivers: Record<string, DriverDTO>
  availableDrivers: DriverDTO[]
  names: Record<string, string>
  landmarks: LandmarkDTO[]
  from: string
  to: string
  tripType: TripType
  setFrom: (v: string) => void
  setTo: (v: string) => void
  setTripType: (t: TripType) => void
  paying: boolean
  request: () => void
  requestToDriver: (driverId: string) => void
  acceptOffer: (rideId: string, driverId: string) => void
  cancelRide: (rideId: string) => void
  cancelSeat: (rideId: string, passengerId: string) => void
  rateRide: (rideId: string, rating: number) => void
  paySeat: (passengerId: string) => void
  dismissDone: () => void
}) {
  const nm = (id: string) => names[id] || 'Student'
  const same = from === to
  const isCharter = tripType === 'charter'

  // The chosen destination's approved fare classification (from the ONE
  // central directory — the same source the backend enforces).
  const fareClass = landmarks.find((l) => l.name === to)?.fareClass ?? 'standard'
  const seatFare = SHARED_FARE[fareClass]

  // Destination-based eligibility for the Choose-Your-Driver list:
  //  - free drivers ('available') serve any destination, shared or charter;
  //  - drivers already driving a shared trip ('shared-open') appear only
  //    when their journey is heading to the rider's destination — same
  //    landmark, or within the destination-compatibility radius — and only
  //    for shared requests (a mid-trip vehicle cannot be chartered).
  // The server re-validates route compatibility (pickup + detour) when the
  // join request is actually made; this list is presentation only.
  const goesMyWay = (d: DriverDTO): boolean => {
    if (d.avail === 'available') return true
    const j = d.avail === 'shared-open' ? d.journey : null
    if (!j || isCharter) return false
    if (j.toLabel === to) return true
    const destPos = landmarks.find((l) => l.name === to)
    if (!j.toPos || !destPos) return false
    const dkm = km(j.toPos, destPos)
    return dkm != null && dkm * 1000 <= DEST_MATCH_M
  }

  // Booking form — no active ride. Both the pickup and the destination
  // selectors read the SAME centralised campus directory (searchable,
  // category-organised, alias-aware); the two choices stay independent.
  if (!activeRide) {
    return (
      <>
        {outcome && (
          <Panel>
            <div className="font-bold text-[15px]">
              {outcome === 'declined'
                ? 'The driver declined your request'
                : 'Your request expired'}
            </div>
            <Hint>
              <span className="block mt-1">
                You can choose another driver below or broadcast to everyone.
              </span>
            </Hint>
          </Panel>
        )}
        <Panel>
          <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">Where to?</h2>

          {/* Booking type: shared seats or a whole-vehicle charter. */}
          <div
            className="flex rounded-full border p-[3px] mb-3 mt-2"
            style={{ background: 'var(--rd-bg)', borderColor: 'var(--rd-line)' }}
          >
            {([
              ['shared', 'Shared'],
              ['charter', 'Charter'],
            ] as const).map(([v, label]) => (
              <button
                key={v}
                type="button"
                onClick={() => setTripType(v)}
                className="flex-1 rounded-full px-3 py-1.5 text-[14px] font-semibold cursor-pointer"
                style={
                  tripType === v
                    ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                    : { color: 'var(--rd-mut)' }
                }
              >
                {label}
              </button>
            ))}
          </div>
          <Hint>
            {isCharter
              ? 'Charter reserves the whole vehicle for you alone — the approved full-vehicle fare is fixed by vehicle type.'
              : 'Shared rides match you with passengers travelling the same way — every passenger pays the full individual fare and the vehicle departs when all its seats are paid.'}
          </Hint>

          <FieldLabel htmlFor="f">Pickup</FieldLabel>
          <LocationPicker
            id="f"
            label="Pickup"
            locations={landmarks}
            value={from}
            onChange={setFrom}
            eligible="pickupEligible"
            allowGps
          />
          <FieldLabel htmlFor="t">Destination</FieldLabel>
          <LocationPicker
            id="t"
            label="Destination"
            locations={landmarks}
            value={to}
            onChange={setTo}
            eligible="dropoffEligible"
          />

          {/* FIXED university fare — computed from the destination's approved
              classification. Riders cannot change it; drivers cannot negotiate
              it. The backend independently recomputes and enforces it. */}
          <FieldLabel>
            {isCharter ? 'Charter fare (whole vehicle, by vehicle type)' : 'Shared fare (per passenger)'}
          </FieldLabel>
          <div
            className="flex items-center justify-center rounded-xl border-2 py-3 my-1.5"
            style={{ borderColor: 'var(--rd-brand)', background: 'var(--rd-bg)' }}
          >
            {isCharter ? (
              <div className="text-center">
                <div className="rd-serif font-extrabold text-[24px] leading-tight">
                  {charterLine(fareClass)}
                </div>
                <div className="text-[12px] mt-0.5" style={{ color: 'var(--rd-mut)' }}>
                  Keke · Car · Shuttle — set automatically by the accepting driver&apos;s vehicle
                </div>
              </div>
            ) : (
              <div className="text-center">
                <div className="rd-serif font-extrabold text-[34px] leading-none">
                  {naira(seatFare)}
                </div>
                <div className="text-[12px] mt-1" style={{ color: 'var(--rd-mut)' }}>
                  per passenger · fixed university fare
                </div>
              </div>
            )}
          </div>
          <Hint>
            {isCharter
              ? `The charter fare follows the approved full-vehicle schedule for a ${fareClass === 'higher' ? 'higher-fare' : 'standard'} destination — drivers cannot change it.`
              : `Every passenger pays ${naira(seatFare)} in full — the fare is never divided among passengers and cannot be negotiated.`}
          </Hint>
          <Btn disabled={same} onClick={request}>
            {same
              ? 'Pick two different places'
              : isCharter
                ? 'Request charter to all drivers'
                : 'Request shared ride to all drivers'}
          </Btn>
        </Panel>
        <Panel>
          <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">Or choose your driver</h2>
          {(() => {
            const pickable = availableDrivers.filter(goesMyWay)
            const joinable = pickable.filter((d) => d.avail === 'shared-open')
            return pickable.length ? (
              <>
                <Hint>
                  Online, approved drivers ready right now
                  {joinable.length
                    ? ` — ${joinable.length} of them already on a shared trip heading your way, with seats to fill.`
                    : ' — your request goes to the one you pick.'}
                </Hint>
                {pickable.map((d) => {
                  const j = d.avail === 'shared-open' ? d.journey : null
                  // Register price for THIS driver: shared = fixed per-seat
                  // fare for the destination; charter = approved whole-vehicle
                  // fare for the driver's vehicle type (bikes are not in the
                  // charter schedule).
                  const dFare = j
                    ? j.price
                    : isCharter
                      ? charterFare(d.vehicle, fareClass)
                      : seatFare
                  const charterOk = !isCharter || dFare != null
                  return (
                    <DriverCard
                      key={d.id}
                      d={d}
                      name={nm(d.id)}
                      action={same || !charterOk ? undefined : () => requestToDriver(d.id)}
                      actionLabel={
                        same
                          ? undefined
                          : !charterOk
                            ? undefined
                            : j
                              ? `Join · ${naira(j.price)}`
                              : `${isCharter ? 'Charter' : 'Select'} · ${naira(dFare ?? seatFare)}`
                      }
                    />
                  )
                })}
              </>
            ) : (
              <Hint>
                <span className="block py-2">
                  {availableDrivers.length
                    ? 'No drivers heading that way right now. Broadcast your request above — drivers will see it live.'
                    : 'No drivers online right now. Broadcast your request above — drivers will see it live.'}
                </span>
              </Hint>
            )
          })()}
        </Panel>
      </>
    )
  }

  const [id, r] = activeRide
  const my = r.myPassenger

  // Choose-Your-Driver request awaiting the selected driver's answer.
  if (r.status === 'pending') {
    return <PendingCard r={r} nm={nm} cancelRide={cancelRide} />
  }

  // Waiting for driver offers (broadcast ride, no driver assigned yet).
  if (r.status === 'open') {
    const fc = r.destFareClass ?? 'standard'
    return (
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-2.5 flex items-center">
          <span
            className="inline-block w-[9px] h-[9px] rounded-full mr-2 rd-pulse"
            style={{ background: 'var(--rd-ok)' }}
          />
          {r.tripType === 'charter' ? 'Waiting for drivers (charter)' : 'Waiting for drivers'}
        </h2>
        <Hint>
          {r.fromLabel} to {r.toLabel} ·{' '}
          {r.tripType === 'charter'
            ? `approved charter fare by vehicle type — ${charterLine(fc)}`
            : `${naira(r.fare)} per seat · fixed university fare`}
        </Hint>
        {offers.length ? (
          offers.map((o) => {
            const d = drivers[o.driverId]
            return (
              <div
                key={o.id}
                className="flex items-center gap-2.5 py-3 border-t"
                style={{ borderColor: 'var(--rd-line)' }}
              >
                <Avatar>{VEHICLE_ICONS[d?.vehicle] || '🚗'}</Avatar>
                <div className="flex-1 min-w-0">
                  <div className="font-bold">{nm(o.driverId)}</div>
                  <Hint>
                    {d?.vehicle || ''}
                    {d?.vehicleModel ? ` · ${d.vehicleModel}` : ''}
                    {d?.vehicleColour ? ` · ${d.vehicleColour}` : ''} · {d?.plate || ''}
                  </Hint>
                  <div className="mt-1.5">
                    <SmallBtn onClick={() => acceptOffer(id, o.driverId)}>Accept</SmallBtn>
                  </div>
                </div>
                <Price>{naira(o.price)}</Price>
              </div>
            )
          })
        ) : (
          <Hint>
            <span className="block py-3">
              No offers yet. Drivers see your request live — each offer shows the approved fare for their vehicle.
            </span>
          </Hint>
        )}
        <Btn alt onClick={() => cancelRide(id)}>Cancel request</Btn>
      </Panel>
    )
  }

  // Trip finished — confirmation + rating, then automatic return to the
  // "Where to?" booking screen (see CompletedCard).
  if (r.status === 'done') {
    return <CompletedCard r={r} my={my} nm={nm} rateRide={rateRide} dismiss={dismissDone} />
  }

  // Accepted trip with my seat somewhere in the pipeline, or the trip is
  // underway. A 'pending' seat on an accepted trip means the driver is
  // still deciding on a join request.
  if (my && my.status === 'pending') {
    return (
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-2 flex items-center">
          <span
            className="inline-block w-[9px] h-[9px] rounded-full mr-2 rd-pulse"
            style={{ background: 'var(--rd-acc)' }}
          />
          Asking {nm(r.driverId || '')} to add you
        </h2>
        <Hint>
          {my.fromLabel} to {my.toLabel} · {naira(r.price ?? r.fare)} per seat · the driver
          reviews your pickup and destination before adding you.
        </Hint>
        <Btn alt onClick={() => cancelSeat(r.id, my.id)}>Cancel my request</Btn>
      </Panel>
    )
  }

  if (r.status === 'started' && my?.status === 'confirmed') {
    const ds = drivers[r.driverId || '']
    const d = km(r.driverPos, r.riderPos || r.fromPos)
    return (
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-2.5">
          {r.tripType === 'charter' ? 'Charter in progress' : 'Trip in progress'}
        </h2>
        <div className="flex items-center gap-2.5">
          <Avatar>{VEHICLE_ICONS[ds?.vehicle] || '🚗'}</Avatar>
          <div className="flex-1 min-w-0">
            <div className="font-bold">{nm(r.driverId || '')}</div>
            <Hint>
              {ds?.vehicle || ''}
              {ds?.vehicleModel ? ` · ${ds.vehicleModel}` : ''}
              {ds?.vehicleColour ? ` · ${ds.vehicleColour}` : ''} · {ds?.plate || ''}
            </Hint>
          </div>
          <Price>{naira(my.fare)}</Price>
        </div>
        <div className="mt-2">
          <Hint>
            {r.driverPos
              ? 'Driver location is live on the map.'
              : 'Waiting for the driver\u2019s GPS.'}
            {d != null ? ` ${d.toFixed(2)} km away.` : ''}
          </Hint>
        </div>
        {r.passengers.length > 1 && (
          <Hint>
            Sharing this trip with {r.passengers.length - 1} other passenger
            {r.passengers.length - 1 === 1 ? '' : 's'}.
          </Hint>
        )}
      </Panel>
    )
  }

  if (my && (my.status === 'hold' || my.status === 'confirmed')) {
    return (
      <SeatCard
        r={r}
        my={my}
        nm={nm}
        drivers={drivers}
        paySeat={paySeat}
        cancelSeat={cancelSeat}
        paying={paying}
      />
    )
  }

  // Fallback: shouldn't happen, but never leave the rider stuck.
  return (
    <Panel>
      <Hint>Your booking is no longer active. You can request a new ride below.</Hint>
    </Panel>
  )
}
