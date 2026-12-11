import type { Ride } from '@prisma/client'

export type RideLike = Ride

export function rideToDTO(r: RideLike) {
  return {
    id: r.id,
    riderId: r.riderId,
    driverId: r.driverId,
    fromLabel: r.fromLabel,
    toLabel: r.toLabel,
    fromPos: r.fromLat != null && r.fromLng != null ? { lat: r.fromLat, lng: r.fromLng } : null,
    toPos: r.toLat != null && r.toLng != null ? { lat: r.toLat, lng: r.toLng } : null,
    riderPos: r.riderLat != null && r.riderLng != null ? { lat: r.riderLat, lng: r.riderLng } : null,
    driverPos: r.driverLat != null && r.driverLng != null ? { lat: r.driverLat, lng: r.driverLng } : null,
    fare: r.fare,
    price: r.price,
    status: r.status as 'open' | 'accepted' | 'started' | 'done' | 'cancelled',
    rating: r.rating,
    at: r.createdAt.getTime(),
  }
}
