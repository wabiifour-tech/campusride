'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Hint, Panel, SmallBtn } from './ui'
import { apiFetch, apiGetJson } from '@/lib/rundrive/client'

// ============================================================================
// Campus Directory management — the administrator console for the ONE
// centralised campus location directory and the university-approved FARE
// REGISTER:
//   add · edit names · manage aliases · verify coordinates (GPS pin or
//   surveyed values) · merge confirmed duplicates · activate/deactivate ·
//   archive · configure pickup & drop-off permissions · manage the approved
//   shared-ride fare classification (Standard ₦150 / Higher-fare ₦200 per
//   passenger — charter fares follow the same classification × vehicle).
// Drivers and riders can never modify destinations or fares.
// Nothing is ever deleted: superseded/merged records are archived and stay
// readable so historical ride labels keep resolving.
// ============================================================================
import { CHARTER_FARE, SHARED_FARE } from '@/lib/rundrive/fees'

type FareClass = 'standard' | 'higher'

type LocationDTO = {
  id: string
  name: string
  lat: number
  lng: number
  aliases: string[]
  category: string
  categoryLabel: string
  description: string
  pickupEligible: boolean
  dropoffEligible: boolean
  vehicleAccessible: boolean
  verified: boolean
  active: boolean
  archived: boolean
  fareClass: FareClass
  source: string
}

type DirectoryStats = {
  total: number
  active: number
  verified: number
  awaitingVerification: number
  archived: number
  standard?: number
  higher?: number
  inactive?: number
}

type DirectoryResponse = { locations: LocationDTO[]; stats?: DirectoryStats }

const CATEGORIES: [string, string][] = [
  ['academic', 'Academic buildings'],
  ['faculty', 'Faculties and departments'],
  ['lecture', 'Lecture theatres and classrooms'],
  ['lab', 'Laboratories and research centres'],
  ['hostel-male', 'Male hostels'],
  ['hostel-female', 'Female hostels'],
  ['hostel-ext', 'Hostel extensions'],
  ['library', 'Libraries'],
  ['admin', 'Administrative buildings'],
  ['food', 'Cafeterias and restaurants'],
  ['shop', 'Shops and commercial facilities'],
  ['health', 'Healthcare facilities'],
  ['religious', 'Religious facilities'],
  ['sports', 'Sports and recreational facilities'],
  ['staff', 'Staff quarters'],
  ['gate', 'Gates and security posts'],
  ['parking', 'Parking and designated pickup points'],
  ['other', 'Other campus facilities'],
]

const fieldCls = 'w-full py-2 px-3 rounded-[8px] border text-[13.5px]'
const inputStyle = { borderColor: 'var(--rd-line)', background: 'var(--rd-bg)', color: 'var(--rd-ink)' }

function StatBox({ label, value }: { label: string; value: number | string }) {
  return (
    <div
      className="rounded-xl px-2 py-2 text-center"
      style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}
    >
      <div className="rd-serif font-extrabold text-[17px] leading-none">{value}</div>
      <div className="text-[10.5px] mt-1" style={{ color: 'var(--rd-mut)' }}>
        {label}
      </div>
    </div>
  )
}

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <label className="flex items-center gap-2 text-[13px] cursor-pointer py-1">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-4 h-4 accent-[var(--rd-brand)] cursor-pointer"
      />
      {label}
    </label>
  )
}

// One location row, expandable into the full editor.
function LocationRow({
  loc,
  allLocations,
  reload,
  note,
}: {
  loc: LocationDTO
  allLocations: LocationDTO[]
  reload: () => void
  note: (msg: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(loc.name)
  const [aliases, setAliases] = useState(loc.aliases.join(', '))
  const [description, setDescription] = useState(loc.description)
  const [category, setCategory] = useState(loc.category)
  const [lat, setLat] = useState(String(loc.lat))
  const [lng, setLng] = useState(String(loc.lng))
  const [pickup, setPickup] = useState(loc.pickupEligible)
  const [dropoff, setDropoff] = useState(loc.dropoffEligible)
  const [vehicle, setVehicle] = useState(loc.vehicleAccessible)
  const [fareClass, setFareClass] = useState<FareClass>(loc.fareClass)
  const [mergeInto, setMergeInto] = useState('')
  const [busy, setBusy] = useState(false)

  const post = useCallback(
    async (body: Record<string, unknown>, okMsg: string) => {
      setBusy(true)
      try {
        const res = await apiFetch('/api/landmarks', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) {
          note(data.error || 'Action failed')
        } else {
          note(okMsg)
          reload()
          if (body.action === 'archive') setOpen(false)
        }
      } finally {
        setBusy(false)
      }
    },
    [note, reload]
  )

  const pinHere = () => {
    if (!navigator.geolocation) {
      note('Geolocation is not available on this device')
      return
    }
    note('Getting your GPS position…')
    navigator.geolocation.getCurrentPosition(
      (p) => post({ action: 'pin', id: loc.id, lat: p.coords.latitude, lng: p.coords.longitude }, `Pinned & verified "${loc.name}" at your location`),
      () => note('Could not read your location — enable GPS or type the coordinates'),
      { enableHighAccuracy: true, timeout: 15000 }
    )
  }

  const mergeTargets = allLocations.filter((l) => l.id !== loc.id && !l.archived)

  return (
    <div className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        style={{ background: 'none', border: 'none', padding: 0 }}
      >
        <div className="min-w-0">
          <div className="font-semibold text-[13.5px] truncate">
            {loc.name}
            {loc.archived ? ' · archived' : !loc.active ? ' · inactive' : !loc.verified ? ' · awaiting verification' : ''}
          </div>
          <div className="text-[11.5px]" style={{ color: 'var(--rd-mut)' }}>
            {loc.categoryLabel} · {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
            {loc.aliases.length ? ` · aka ${loc.aliases.slice(0, 3).join(' · ')}` : ''}
          </div>
          {!loc.archived && (
            <div className="text-[11.5px] mt-0.5 font-semibold" style={{
              color: loc.fareClass === 'higher' ? 'var(--rd-acc)' : 'var(--rd-ok)',
            }}>
              Shared ₦{SHARED_FARE[loc.fareClass]} / passenger · charter Keke ₦{CHARTER_FARE.Keke[loc.fareClass]} · Car ₦{CHARTER_FARE.Car[loc.fareClass]} · Shuttle ₦{CHARTER_FARE.Shuttle[loc.fareClass]}
            </div>
          )}
        </div>
        <span className="text-[11px] font-bold shrink-0" style={{
          color: loc.archived ? 'var(--rd-mut)' : loc.verified ? 'var(--rd-ok)' : 'var(--rd-acc)',
        }}>
          {loc.archived ? 'ARCHIVED' : loc.verified ? 'VERIFIED' : 'UNVERIFIED'}
        </span>
      </button>

      {open && (
        <div className="mt-2 rounded-xl border p-3" style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-bg)' }}>
          {loc.archived && (
            <Hint>
              {loc.description || 'Archived legacy record — kept for historical references; never deleted.'}
            </Hint>
          )}
          <div className="grid gap-2">
            <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
              Official name
              <input className={fieldCls} style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
              Search aliases (comma-separated)
              <input className={fieldCls} style={inputStyle} value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="e.g. Library, Main Library" />
            </label>
            <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
              Category
              <select className={fieldCls} style={inputStyle} value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
              </select>
            </label>
            <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
              Description
              <input className={fieldCls} style={inputStyle} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
              Shared-ride fare classification (approved register — applies to NEW bookings only)
              <select
                className={fieldCls}
                style={inputStyle}
                value={fareClass}
                onChange={(e) => setFareClass(e.target.value as FareClass)}
              >
                <option value="standard">Standard — ₦150 per passenger (charter: Keke ₦450 · Car ₦900 · Shuttle ₦1,200)</option>
                <option value="higher">Higher-fare — ₦200 per passenger (charter: Keke ₦600 · Car ₦1,200 · Shuttle ₦1,800)</option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
                Latitude
                <input className={fieldCls} style={inputStyle} value={lat} onChange={(e) => setLat(e.target.value)} inputMode="decimal" />
              </label>
              <label className="text-[12px] font-semibold" style={{ color: 'var(--rd-mut)' }}>
                Longitude
                <input className={fieldCls} style={inputStyle} value={lng} onChange={(e) => setLng(e.target.value)} inputMode="decimal" />
              </label>
            </div>
            <div className="flex flex-wrap gap-x-4">
              <Toggle checked={pickup} onChange={setPickup} label="Pickup allowed" />
              <Toggle checked={dropoff} onChange={setDropoff} label="Drop-off allowed" />
              <Toggle checked={vehicle} onChange={setVehicle} label="Vehicle accessible" />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 mt-2">
            <SmallBtn
              disabled={busy}
              onClick={() =>
                post(
                  {
                    action: 'update',
                    id: loc.id,
                    name,
                    aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean),
                    description,
                    category,
                    fareClass,
                    pickupEligible: pickup,
                    dropoffEligible: dropoff,
                    vehicleAccessible: vehicle,
                    ...(isFinite(Number(lat)) && isFinite(Number(lng))
                      ? { lat: Number(lat), lng: Number(lng) }
                      : {}),
                  },
                  `Updated "${loc.name}"`
                )
              }
            >
              Save changes
            </SmallBtn>
            {!loc.verified && (
              <>
                <SmallBtn disabled={busy} onClick={pinHere}>
                  Pin & verify at my location
                </SmallBtn>
                <SmallBtn
                  disabled={busy || !isFinite(Number(lat)) || !isFinite(Number(lng))}
                  onClick={() =>
                    post(
                      { action: 'verify', id: loc.id, lat: Number(lat), lng: Number(lng) },
                      `Verified "${loc.name}" with the entered coordinates`
                    )
                  }
                >
                  Verify with these coordinates
                </SmallBtn>
              </>
            )}
            {loc.archived ? (
              <SmallBtn disabled={busy} onClick={() => post({ action: 'activate', id: loc.id }, `Re-activated "${loc.name}"`)}>
                Re-activate
              </SmallBtn>
            ) : (
              <>
                <SmallBtn
                  ghost
                  disabled={busy}
                  onClick={() =>
                    post(
                      { action: loc.active ? 'deactivate' : 'activate', id: loc.id },
                      `${loc.active ? 'Deactivated' : 'Activated'} "${loc.name}"`
                    )
                  }
                >
                  {loc.active ? 'Deactivate' : 'Activate'}
                </SmallBtn>
                <SmallBtn
                  ghost
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Archive "${loc.name}"? It disappears from booking options but the record is kept for history.`))
                      post({ action: 'archive', id: loc.id }, `Archived "${loc.name}"`)
                  }}
                >
                  Archive
                </SmallBtn>
              </>
            )}
            {!loc.archived && mergeTargets.length > 0 && (
              <span className="flex items-center gap-1.5 flex-wrap">
                <select
                  className="py-1.5 px-2 rounded-[8px] border text-[12px]"
                  style={inputStyle}
                  value={mergeInto}
                  onChange={(e) => setMergeInto(e.target.value)}
                >
                  <option value="">Merge into…</option>
                  {mergeTargets.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
                <SmallBtn
                  ghost
                  disabled={busy || !mergeInto}
                  onClick={() => {
                    const target = mergeTargets.find((t) => t.id === mergeInto)
                    if (
                      mergeInto &&
                      target &&
                      window.confirm(
                        `Merge "${loc.name}" into "${target.name}"? They must be the SAME physical building. "${loc.name}" becomes a searchable alias of "${target.name}" and is archived (never deleted).`
                      )
                    )
                      post({ action: 'merge', sourceId: loc.id, targetId: mergeInto }, `Merged "${loc.name}" into "${target?.name}"`)
                  }}
                >
                  Merge
                </SmallBtn>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function AddLocationForm({ reload, note }: { reload: () => void; note: (msg: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [category, setCategory] = useState('other')
  const [description, setDescription] = useState('')
  const [aliases, setAliases] = useState('')
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <SmallBtn onClick={() => setOpen(true)}>+ Add a campus location</SmallBtn>
    )
  }

  const submit = async () => {
    if (!name.trim()) {
      note('Name is required')
      return
    }
    setBusy(true)
    try {
      const hasCoords = isFinite(Number(lat)) && isFinite(Number(lng)) && lat !== '' && lng !== ''
      const res = await apiFetch('/api/landmarks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name,
          category,
          description,
          aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean),
          ...(hasCoords ? { lat: Number(lat), lng: Number(lng) } : {}),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        note(data.error || 'Could not add the location')
      } else {
        note(hasCoords ? `Added and verified "${name}"` : `Added "${name}" — awaiting verification`)
        setName('')
        setDescription('')
        setAliases('')
        setLat('')
        setLng('')
        setOpen(false)
        reload()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border p-3 mt-2" style={{ borderColor: 'var(--rd-acc)', background: 'var(--rd-bg)' }}>
      <div className="font-bold text-[14px] mb-1">New campus location</div>
      <Hint>
        With surveyed coordinates the location is created verified and immediately bookable; without
        them it waits for verification and stays out of the booking options.
      </Hint>
      <div className="grid gap-2">
        <input className={fieldCls} style={inputStyle} placeholder="Official name (e.g. New Science Complex)" value={name} onChange={(e) => setName(e.target.value)} />
        <select className={fieldCls} style={inputStyle} value={category} onChange={(e) => setCategory(e.target.value)}>
          {CATEGORIES.map(([k, l]) => (
            <option key={k} value={k}>{l}</option>
          ))}
        </select>
        <input className={fieldCls} style={inputStyle} placeholder="Search aliases, comma-separated" value={aliases} onChange={(e) => setAliases(e.target.value)} />
        <input className={fieldCls} style={inputStyle} placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <input className={fieldCls} style={inputStyle} placeholder="Latitude (optional)" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} />
          <input className={fieldCls} style={inputStyle} placeholder="Longitude (optional)" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} />
        </div>
      </div>
      <div className="flex gap-1.5 mt-2">
        <SmallBtn disabled={busy} onClick={submit}>Add location</SmallBtn>
        <SmallBtn ghost disabled={busy} onClick={() => setOpen(false)}>Cancel</SmallBtn>
      </div>
    </div>
  )
}

export default function DirectorySection({ note }: { note: (msg: string) => void }) {
  const [data, setData] = useState<DirectoryResponse | null>(null)
  const [filter, setFilter] = useState<'active' | 'awaiting' | 'archived'>('active')
  const [q, setQ] = useState('')
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const r = await apiGetJson<DirectoryResponse>('/api/landmarks')
    if (r.ok && r.data) {
      setData(r.data)
      setError(null)
    } else {
      setError(r.error || 'Could not load the campus directory')
    }
  }, [])

  // Initial load — setState runs inside the promise callback (never
  // synchronously in the effect body); later reloads come from user actions.
  useEffect(() => {
    let alive = true
    apiGetJson<DirectoryResponse>('/api/landmarks').then((r) => {
      if (!alive) return
      if (r.ok && r.data) {
        setData(r.data)
        setError(null)
      } else {
        setError(r.error || 'Could not load the campus directory')
      }
    })
    return () => {
      alive = false
    }
  }, [])

  const stats = data?.stats
  const locations = useMemo(() => {
    const all = data?.locations ?? []
    return all.filter((l) => {
      if (filter === 'active') return !l.archived && l.active && l.verified
      if (filter === 'awaiting') return !l.archived && !l.verified
      return l.archived
    })
  }, [data, filter])

  const shown = useMemo(() => {
    const query = q.trim().toLowerCase()
    if (!query) return locations
    return locations.filter(
      (l) =>
        l.name.toLowerCase().includes(query) ||
        l.aliases.some((a) => a.toLowerCase().includes(query))
    )
  }, [locations, q])

  return (
    <>
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">Campus directory &amp; fare register</h2>
        <Hint>
          ONE centralised directory feeds every pickup and destination selector. Shared rides charge
          the approved fixed individual fare (Standard ₦150 / Higher-fare ₦200 per passenger); charter
          fares follow the same classification × vehicle type. Unverified locations stay out of the
          booking options until approved. Archived records are never deleted — they preserve
          historical bookings.
        </Hint>
        {stats && (
          <div className="grid grid-cols-5 gap-1.5 mt-3">
            <StatBox label="Active" value={stats.active} />
            <StatBox label="Standard ₦150" value={stats.standard ?? '—'} />
            <StatBox label="Higher ₦200" value={stats.higher ?? '—'} />
            <StatBox label="Verified" value={stats.verified} />
            <StatBox label="Awaiting" value={stats.awaitingVerification} />
          </div>
        )}
        <div className="mt-3">
          <AddLocationForm reload={reload} note={note} />
        </div>
        <div className="flex rounded-full border p-[3px] mt-3 mb-1" style={{ background: 'var(--rd-bg)', borderColor: 'var(--rd-line)' }}>
          {([
            ['active', 'Active'],
            ['awaiting', `Awaiting${stats ? ` (${stats.awaitingVerification})` : ''}`],
            ['archived', 'Archived'],
          ] as const).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setFilter(v)}
              className="flex-1 rounded-full px-2 py-1.5 text-[12px] font-semibold cursor-pointer"
              style={
                filter === v
                  ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                  : { color: 'var(--rd-mut)' }
              }
            >
              {label}
            </button>
          ))}
        </div>
        <input
          className={`${fieldCls} mt-2`}
          style={inputStyle}
          placeholder="Search locations and aliases…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {error && <Hint>{error}</Hint>}
      </Panel>

      {filter === 'awaiting' && (stats?.awaitingVerification ?? 0) > 0 && (
        <Panel>
          <div className="rounded-xl px-3 py-2.5" style={{ background: 'var(--rd-acc)', color: '#1a1a1a' }}>
            <div className="font-bold text-[15px]">
              {stats!.awaitingVerification} location{stats!.awaitingVerification === 1 ? '' : 's'} awaiting verification
            </div>
            <div className="text-[12px]">
              Students cannot book these until you verify them — pin on the ground or enter surveyed
              coordinates below.
            </div>
          </div>
        </Panel>
      )}

      <Panel>
        {shown.length ? (
          shown.map((l) => <LocationRow key={l.id} loc={l} allLocations={data?.locations ?? []} reload={reload} note={note} />)
        ) : (
          <Hint>
            <span className="block py-2">
              {filter === 'active'
                ? 'No active locations match.'
                : filter === 'awaiting'
                  ? 'Nothing is waiting for verification — every active location is verified.'
                  : 'No archived records match.'}
            </span>
          </Hint>
        )}
      </Panel>
    </>
  )
}
