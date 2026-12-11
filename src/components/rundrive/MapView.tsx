'use client'

import type { LandmarkDTO, RideDTO } from '@/lib/rundrive/types'
import type { Pos } from '@/lib/rundrive/geo'

type Pt = { lat: number; lng: number; k: 'lm' | 'me' | 'from' | 'to' | 'other'; label: string }

// Map labels stay short: names with a long parenthetical (e.g. the Admin Block
// office list) are shown as their head part only. The full name lives in the
// ride forms and setup panel.
const mapLabel = (s: string) => (s.length > 30 && s.includes(' (') ? s.slice(0, s.indexOf(' (')) : s)

export default function MapView({
  landmarks,
  me,
  ride,
  role,
}: {
  landmarks: LandmarkDTO[]
  me: Pos | null
  ride: RideDTO | null
  role: 'rider' | 'driver' | null
}) {
  const pts: Pt[] = []
  const add = (p: Pos | null | undefined, k: Pt['k'], label: string) => {
    if (p && isFinite(p.lat) && isFinite(p.lng)) pts.push({ lat: p.lat, lng: p.lng, k, label })
  }
  landmarks.forEach((l) => add(l, 'lm', l.name))
  add(me, 'me', 'You')
  if (ride) {
    add(ride.fromPos, 'from', 'Pickup')
    add(ride.toPos, 'to', 'Drop-off')
    add(role === 'rider' ? ride.driverPos : ride.riderPos, 'other', role === 'rider' ? 'Driver' : 'Rider')
  }

  if (!pts.length) {
    return (
      <svg id="map" viewBox="0 0 100 72" role="img" aria-label="Live campus map" className="w-full h-auto block rounded-2xl border" style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-map)' }}>
        <text x="50" y="36" fontSize="3.2" textAnchor="middle" className="rd-map-empty">
          Landmarks are loading…
        </text>
      </svg>
    )
  }

  const la = pts.map((p) => p.lat)
  const lo = pts.map((p) => p.lng)
  const lat0 = (Math.min(...la) + Math.max(...la)) / 2
  const c = Math.cos((lat0 * Math.PI) / 180)
  const minLo = Math.min(...lo)
  const maxLa = Math.max(...la)
  const W = Math.max((Math.max(...lo) - minLo) * c, 2e-4)
  const H = Math.max(maxLa - Math.min(...la), 2e-4)
  const sc = Math.min(86 / W, 58 / H)
  const X = (p: Pos) => 50 - (W * sc) / 2 + (p.lng - minLo) * c * sc
  const Y = (p: Pos) => 36 - (H * sc) / 2 + (maxLa - p.lat) * sc

  return (
    <svg
      id="map"
      viewBox="0 0 100 72"
      role="img"
      aria-label="Live campus map"
      className="w-full h-auto block rounded-2xl border"
      style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-map)' }}
    >
      {ride?.fromPos && ride?.toPos && (
        <line
          x1={X(ride.fromPos)}
          y1={Y(ride.fromPos)}
          x2={X(ride.toPos)}
          y2={Y(ride.toPos)}
          className="rd-line-route"
          strokeWidth=".8"
          strokeDasharray="2 1.5"
        />
      )}
      {pts.map((p, i) => {
        const x = X(p)
        const y = Y(p)
        // Dense map: landmark labels are smaller and alternate above/below
        // their pins so neighbours do not collide.
        const fs = p.k === 'lm' ? 2 : 2.6
        const dy = p.k === 'lm' && i % 2 === 1 ? 5.4 : -3.2
        return (
          <g key={i}>
            <circle
              cx={x}
              cy={y}
              r={p.k === 'lm' ? 1.4 : 2.4}
              className={`rd-pt-${p.k} rd-stroke-card`}
              strokeWidth=".5"
            />
            <text
              x={x}
              y={y + dy}
              fontSize={fs}
              textAnchor="middle"
              className="rd-map-label"
              style={{ paintOrder: 'stroke', stroke: 'var(--rd-map)', strokeWidth: '.6' }}
            >
              {mapLabel(p.label)}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
