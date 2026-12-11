'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { LandmarkDTO } from '@/lib/rundrive/types'

// ============================================================================
// LocationPicker — the ONE campus-location selector used by BOTH the pickup
// and the destination fields. It reads the centralised campus directory:
//  - searchable (official names AND recognised aliases),
//  - organised by category,
//  - one entry per physical location (no duplicates),
//  - respects pickup / drop-off eligibility,
//  - optional "My location (GPS)" entry for the pickup field only.
// The two fields stay fully independent: each picker holds its own value.
// ============================================================================

const CATEGORY_ORDER: Record<string, number> = {
  'gate': 0,
  'admin': 1,
  'faculty': 2,
  'academic': 3,
  'lecture': 4,
  'lab': 5,
  'library': 6,
  'hostel-male': 7,
  'hostel-female': 8,
  'hostel-ext': 9,
  'staff': 10,
  'food': 11,
  'shop': 12,
  'health': 13,
  'religious': 14,
  'sports': 15,
  'parking': 16,
  'other': 17,
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

export default function LocationPicker({
  id,
  label,
  locations,
  value,
  onChange,
  eligible,
  allowGps = false,
}: {
  id: string
  label: string
  locations: LandmarkDTO[]
  value: string
  onChange: (name: string) => void
  eligible: 'pickupEligible' | 'dropoffEligible'
  allowGps?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    if (open) searchRef.current?.focus()
  }, [open])

  // Eligible locations, grouped by category label (stable order).
  const eligibleLocations = useMemo(
    () => locations.filter((l) => l[eligible] !== false),
    [locations, eligible]
  )

  const groups = useMemo(() => {
    const query = norm(q)
    const matched = query
      ? eligibleLocations.filter((l) => {
          if (norm(l.name).includes(query)) return true
          return l.aliases.some((a) => norm(a).includes(query))
        })
      : eligibleLocations
    const byCat = new Map<string, LandmarkDTO[]>()
    for (const l of matched) {
      const cat = l.category || 'other'
      if (!byCat.has(cat)) byCat.set(cat, [])
      byCat.get(cat)!.push(l)
    }
    return [...byCat.entries()].sort(
      (a, b) => (CATEGORY_ORDER[a[0]] ?? 99) - (CATEGORY_ORDER[b[0]] ?? 99)
    )
  }, [eligibleLocations, q])

  const selected = locations.find((l) => l.name === value)
  const display = allowGps && value === 'gps' ? 'My location (GPS)' : selected?.name ?? value
  const total = eligibleLocations.length

  const pick = (name: string) => {
    onChange(name)
    setOpen(false)
    setQ('')
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        id={id}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="w-full py-3 px-3 rounded-[10px] border cursor-pointer text-left flex items-center justify-between gap-2"
        style={{
          borderColor: 'var(--rd-line)',
          background: 'var(--rd-bg)',
          color: 'var(--rd-ink)',
        }}
      >
        <span className="font-semibold text-[14.5px] truncate">
          {display || 'Choose a campus location'}
        </span>
        <span style={{ color: 'var(--rd-mut)' }} aria-hidden>
          ▾
        </span>
      </button>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1 rounded-[12px] border overflow-hidden z-30 shadow-lg"
          style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-card, var(--rd-bg))' }}
          role="listbox"
          aria-label={label}
        >
          <div className="p-2" style={{ borderBottom: '1px solid var(--rd-line)' }}>
            <input
              ref={searchRef}
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`Search ${total} campus locations…`}
              className="w-full py-2 px-3 rounded-[8px] border text-[14px]"
              style={{
                borderColor: 'var(--rd-line)',
                background: 'var(--rd-bg)',
                color: 'var(--rd-ink)',
              }}
            />
          </div>
          <div className="max-h-[280px] overflow-y-auto">
            {allowGps && !q && (
              <button
                type="button"
                onClick={() => pick('gps')}
                className="w-full text-left px-3 py-2.5 cursor-pointer"
                style={{ background: 'var(--rd-bg)' }}
              >
                <span className="font-semibold text-[14px]">📍 My location (GPS)</span>
                <span className="block text-[12px]" style={{ color: 'var(--rd-mut)' }}>
                  The driver picks you up wherever you are
                </span>
              </button>
            )}
            {groups.map(([cat, items]) => (
              <div key={cat}>
                <div
                  className="px-3 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide"
                  style={{ color: 'var(--rd-mut)', background: 'var(--rd-bg)' }}
                >
                  {items[0]?.categoryLabel || cat}
                </div>
                {items.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    role="option"
                    aria-selected={l.name === value}
                    onClick={() => pick(l.name)}
                    className="w-full text-left px-3 py-2 cursor-pointer"
                    style={{
                      background: l.name === value ? 'var(--rd-brand)' : 'transparent',
                      color: l.name === value ? 'var(--rd-onbrand)' : 'var(--rd-ink)',
                    }}
                  >
                    <span className="font-semibold text-[14px]">{l.name}</span>
                    {l.aliases.length > 0 && (
                      <span
                        className="block text-[11.5px] truncate"
                        style={{ color: l.name === value ? 'var(--rd-onbrand)' : 'var(--rd-mut)' }}
                      >
                        also known as: {l.aliases.slice(0, 3).join(' · ')}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}
            {groups.length === 0 && (
              <div className="px-3 py-4 text-[13px]" style={{ color: 'var(--rd-mut)' }}>
                No campus location matches “{q}”. Try an official name or a known alias.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
