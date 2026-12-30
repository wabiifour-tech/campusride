export type Pos = { lat: number; lng: number }

export type TripType = 'shared' | 'charter'

export type RideStatus =
  | 'open' // broadcast to all approved drivers (existing workflow)
  | 'pending' // Choose Your Driver: awaiting the selected driver's answer
  | 'accepted'
  | 'started'
  | 'done'
  | 'cancelled'
  | 'declined'
  | 'expired'

export type PassengerStatus =
  | 'pending' // join request awaiting the driver's approval
  | 'hold' // seat reserved, awaiting platform payment
  | 'confirmed' // paid — the seat is occupied
  | 'cancelled'
  | 'expired'

export type PassengerDTO = {
  id: string
  riderId: string
  status: PassengerStatus
  fromLabel: string
  toLabel: string
  fare: number
  paid: boolean
  rating: number | null
  at: number
  // Matriculation number of this student. Populated ONLY for the driver of
  // this journey (their own assigned passengers) and for administrators —
  // never for co-passengers or the public (§10 privacy).
  matric?: string | null
}

export type RideDTO = {
  id: string
  riderId: string
  driverId: string | null
  targetedDriverId: string | null
  tripType: TripType
  capacity: number
  // The destination's approved fare classification at booking time
  // ('standard' ₦150 / 'higher' ₦200 shared). Lets every dashboard compute
  // the register fares (shared per-seat / charter per vehicle type) without
  // trusting anything from the client. Null for destinations that are no
  // longer in the active directory.
  destFareClass: 'standard' | 'higher' | null
  // Seat occupancy for this trip (shared); charter is capacity 1.
  seats: { confirmed: number; hold: number; pending: number; capacity: number }
  // Only populated when the viewer is a participant (passenger / initiator /
  // the driver) — never for unrelated viewers.
  passengers: PassengerDTO[]
  // The viewer's own seat on this ride, if any.
  myPassenger: PassengerDTO | null
  fromLabel: string
  toLabel: string
  // Positions are only populated when the viewer is a participant
  // (rider or assigned/targeted driver) — see the state route.
  fromPos: Pos | null
  toPos: Pos | null
  riderPos: Pos | null
  driverPos: Pos | null
  fare: number
  price: number | null
  status: RideStatus
  rating: number | null
  at: number
  // Journey accountability timestamps (set by the authorised driver
  // Start/Complete transitions). Null on journeys recorded before these
  // existed, and always null for journeys that never departed/completed.
  startedAt: number | null
  completedAt: number | null
  expiresAt: number | null // pending requests only
}

export type OfferDTO = {
  id: string
  rideId: string
  driverId: string
  price: number
  at: number
}

export type DriverDTO = {
  id: string
  vehicle: string
  plate: string
  vehicleModel: string | null
  vehicleColour: string | null
  bankName: string | null
  accountMasked: string | null
  // Full account number: only populated for riders in an accepted ride with this driver.
  accountNumber: string | null
  accountName: string | null
  approved: boolean
  suspended: boolean
  isOnline: boolean // effective (heartbeat-fresh) online status
  // Availability for trip requests (driver dashboard chip; also used by
  // riders to understand why a driver is not selectable):
  //   available   — online, no active trip
  //   shared-open — driving a shared trip with free seats (joinable, not
  //                 bookable for new independent trips)
  //   full        — shared trip fully booked (waiting to depart)
  //   charter     — vehicle reserved for a charter booking
  //   travelling  — trip in progress
  //   offline     — not online
  avail: 'available' | 'shared-open' | 'full' | 'charter' | 'travelling' | 'offline'
  // When avail === 'shared-open': the active shared journey other riders may
  // join. Null for every other availability state (nothing to join).
  journey?: {
    rideId: string
    fromLabel: string
    toLabel: string
    toPos: { lat: number; lng: number } | null
    price: number // per-seat price on this journey
    seatsLeft: number // capacity − reserved (held) − confirmed seats
    capacity: number
  } | null
  rating: number | null
  completedRides: number
}

export type MeDTO = {
  id: string
  name: string
  isAdmin: boolean
  // Owner & Developer Console access (granted only through the owner
  // code claim — strictly separate from school-administrator rights).
  isOwner: boolean
  // Rider accounts carry a matriculation number (sign-in handle). False for
  // legacy rider accounts that have not added one yet — the UI then offers
  // the account-update flow (/api/auth/matric).
  hasMatric: boolean
  // Optional contact channel (email or phone) for trip notifications and
  // account-security messages. Null until the user sets it in the
  // Notifications panel; also the destination of the forgot-password OTP.
  contact: string | null
  driver: {
    registered: boolean
    approved: boolean
    suspended: boolean
    isOnline: boolean // effective
  } | null
}

// ONE centralised campus location (Redeemer's University, Ede). Both the
// pickup and destination selectors read from this directory; inactive
// (out-of-register) and archived locations never reach the client booking
// UI. `fareClass` is the university-approved shared-ride fare classification
// (standard ₦150 / higher ₦200 per passenger; charter fares follow the same
// classification × vehicle type — see lib/rundrive/fees).
export type LandmarkDTO = {
  id: string
  name: string // official primary name
  lat: number
  lng: number
  aliases: string[] // searchable alternative names
  category: string
  categoryLabel?: string // human-readable category (server-computed)
  description: string
  pickupEligible: boolean
  dropoffEligible: boolean
  vehicleAccessible: boolean
  verified: boolean
  fareClass: 'standard' | 'higher' // (active rows) approved fare classification
  // Admin-only fields (management view)
  active?: boolean
  archived?: boolean
  source?: string
}

export type StateDTO = {
  me: MeDTO
  serverTime: number
  // Only rides visible to this viewer: their own rides (any status) plus,
  // for approved drivers, open broadcast rides and pending requests targeted
  // at them.
  rides: RideDTO[]
  offers: Record<string, OfferDTO[]>
  drivers: Record<string, DriverDTO>
  availableDrivers: DriverDTO[] // Choose Your Driver browsing list (no private data)
  allDrivers?: Record<string, DriverDTO> // admins only: every driver, incl. offline
  landmarks: Record<string, LandmarkDTO>
  names: Record<string, string>
  // Driver-only settlement ledger (gross fares vs payout after fees)
  myEarnings?: { gross: number; payout: number }
  // Admin-only payment audit trail
  payments?: {
    id: string
    reference: string
    rideId: string
    amount: number
    status: string
    platformFee: number
    processingFee: number
    driverPayout: number
    at: number
  }[]
  // Admin-only: every completed rider<->driver transaction (ride history)
  transactions?: RideDTO[]
  // Admin-only dashboard stats
  adminStats?: {
    users: number
    drivers: number
    pending: number
    rides: number
    platformRevenue: number
  }
}
