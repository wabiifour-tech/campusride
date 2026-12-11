// ============================================================================
// THE approved destination fare register (university-approved schedule).
//
// Shared rides: the fare is a FIXED INDIVIDUAL PASSENGER price set by the
// destination's approved classification — ₦150 (standard) or ₦200
// (higher-fare) per passenger. It is never a minimum, never a starting
// price, never negotiable, and NEVER divided among passengers: every
// passenger on a shared ride pays the full individual fare.
//
// Charter: the whole-vehicle fare follows the SAME destination classification
// × the accepting driver's vehicle type (Keke / Car / Shuttle). Charter
// prices are never calculated from the shared per-passenger fare and can
// never be mixed with shared pricing on one journey.
//
// All fares are computed SERVER-SIDE from the landmark's fareClass (see
// lib/rundrive/locations + the Landmark table). Prices submitted by a
// browser are never trusted.
// ============================================================================

export type FareClass = 'standard' | 'higher'

// Fixed individual shared-ride fare per passenger (naira).
export const SHARED_FARE: Record<FareClass, number> = {
  standard: 150,
  higher: 200,
}

// Approved full-vehicle charter fares (naira) by vehicle type × destination
// classification. Bikes are NOT in the approved charter schedule — charter
// is unavailable for them (a bike seat is booked as a shared seat).
export const CHARTER_FARE: Record<string, Record<FareClass, number>> = {
  Keke: { standard: 450, higher: 600 },
  Car: { standard: 900, higher: 1200 },
  Shuttle: { standard: 1200, higher: 1800 },
}

export const CHARTER_VEHICLES = Object.keys(CHARTER_FARE)

export const fareClassOf = (c: string | null | undefined): FareClass =>
  c === 'higher' ? 'higher' : 'standard'

// Fixed individual shared-ride fare for a destination classification.
export function sharedFare(fareClass: string | null | undefined): number {
  return SHARED_FARE[fareClassOf(fareClass)]
}

// Approved whole-vehicle charter fare for a vehicle type + destination
// classification. Null when the vehicle type is not in the approved charter
// schedule (Bike).
export function charterFare(
  vehicle: string | null | undefined,
  fareClass: string | null | undefined
): number | null {
  const row = CHARTER_FARE[String(vehicle || '')]
  return row ? row[fareClassOf(fareClass)] : null
}

// ----------------------------------------------------------------------------
// Platform deduction rules (spec §8). All transportation payments pass
// through the platform; the driver receives the remainder after the platform
// deduction and payment-processing charges.
//
//   Locations charging ₦150 per passenger: shared ₦10/passenger, charter ₦15/booking
//   Locations charging ₦200 per passenger: shared ₦15/passenger, charter ₦20/booking
//
// The tier follows the fare of the trip (under ₦200 = the ₦150 tier, ₦200 and
// above = the ₦200 tier). A shared trip charges the fee per confirmed
// passenger; a charter charges once per booking regardless of vehicle
// capacity — and the two are never charged for the same journey.
// ----------------------------------------------------------------------------
import type { TripType } from './types'

export function platformFeeFor(tripType: TripType, fare: number): number {
  const tier200 = fare >= 200
  if (tripType === 'charter') return tier200 ? 20 : 15
  return tier200 ? 15 : 10
}
