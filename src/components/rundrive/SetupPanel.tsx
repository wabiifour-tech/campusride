'use client'

import { useState } from 'react'
import { Btn, FieldLabel, Hint, Panel } from './ui'
import type { LandmarkDTO } from '@/lib/rundrive/types'

// Campus map setup — re-pin a directory location at the administrator's
// current GPS position (on-the-ground coordinate verification). The list of
// locations comes from the SAME centralised campus directory the booking
// selectors use; there is no separate hardcoded list.
export default function SetupPanel({
  landmarks,
  pos,
  pin,
  canPin,
}: {
  landmarks: LandmarkDTO[]
  pos: { lat: number; lng: number } | null
  pin: (id: string) => void
  canPin: boolean
}) {
  const [choice, setChoice] = useState('')
  const selected = landmarks.find((l) => l.id === choice) ?? landmarks[0]
  return (
    <Panel>
      <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">Campus map setup</h2>
      <Hint>
        {landmarks.length} verified campus location{landmarks.length === 1 ? '' : 's'} in the central
        directory.{' '}
        {canPin
          ? 'Stand at a location and pin it to verify its position on the ground — fares then use real distances.'
          : 'Only administrators can verify and re-pin locations.'}
      </Hint>
      <FieldLabel htmlFor="pl">Location</FieldLabel>
      <select
        id="pl"
        value={selected?.id ?? ''}
        onChange={(e) => setChoice(e.target.value)}
        className="w-full py-3 px-3 rounded-[10px] border cursor-pointer"
        style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-bg)', color: 'var(--rd-ink)' }}
      >
        {landmarks.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      {canPin && selected ? (
        <Btn alt disabled={!pos} onClick={() => pin(selected.id)}>
          {pos ? `Pin "${selected.name}" at my location` : 'Turn on GPS to pin'}
        </Btn>
      ) : null}
    </Panel>
  )
}
