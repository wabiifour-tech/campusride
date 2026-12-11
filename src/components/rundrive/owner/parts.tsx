'use client'

// Shared building blocks for the Owner & Developer Console sections.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Hint } from '../ui'
import { apiFetch, apiGetJson } from '@/lib/rundrive/client'

// ---- data fetching ----

export function useApi<T>(url: string | null, pollMs = 0): {
  data: T | null
  error: string | null
  reload: () => void
} {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    if (!url) return
    apiGetJson<T>(url).then((r) => {
      if (!live.current) return
      if (r.ok) {
        setData(r.data ?? null)
        setError(null)
      } else setError(r.error || 'Request failed')
    })
    return () => {
      live.current = false
    }
  }, [url, tick])
  useEffect(() => {
    if (!url || !pollMs) return
    const t = setInterval(() => setTick((x) => x + 1), pollMs)
    return () => clearInterval(t)
  }, [url, pollMs])
  const reload = useCallback(() => setTick((x) => x + 1), [])
  return { data, error, reload }
}

// POST with the step-up authorisation header when the console holds one.
export async function apiPostJson<T = { ok: boolean }>(
  url: string,
  body: unknown,
  stepUp?: string | null
): Promise<{ ok: boolean; data?: T; error?: string; stepUpRequired?: boolean }> {
  try {
    const h: Record<string, string> = { 'content-type': 'application/json' }
    if (stepUp) h['x-owner-stepup'] = stepUp
    const res = await apiFetch(url, { method: 'POST', headers: h, body: JSON.stringify(body) })
    const data = (await res.json().catch(() => ({}))) as T & {
      error?: string
      stepUpRequired?: boolean
    }
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error || `Request failed (${res.status})`,
        stepUpRequired: data?.stepUpRequired || res.status === 403,
      }
    }
    return { ok: true, data }
  } catch {
    return { ok: false, error: 'Network error — try again.' }
  }
}

// ---- step-up authorisation context (§7) ----

type StepUpState = {
  stepUp: string | null
  expiry: number | null
  authorize: (pin: string) => Promise<{ ok: boolean; error?: string }>
  clear: () => void
}

const StepUpContext = createContext<StepUpState>({
  stepUp: null,
  expiry: null,
  authorize: async () => ({ ok: false }),
  clear: () => {},
})

export function StepUpProvider({ children }: { children: ReactNode }) {
  const [stepUp, setStepUp] = useState<string | null>(null)
  const [expiry, setExpiry] = useState<number | null>(null)
  useEffect(() => {
    if (!expiry) return
    const t = setTimeout(() => {
      setStepUp(null)
      setExpiry(null)
    }, Math.max(0, expiry - Date.now()))
    return () => clearTimeout(t)
  }, [expiry])
  const authorize = useCallback(async (pin: string) => {
    const r = await apiPostJson<{ stepUp: string; ttlMs: number }>('/api/owner/verify', { pin })
    if (!r.ok) return { ok: false, error: r.error }
    setStepUp(r.data!.stepUp)
    setExpiry(Date.now() + r.data!.ttlMs)
    return { ok: true }
  }, [])
  const clear = useCallback(() => {
    setStepUp(null)
    setExpiry(null)
  }, [])
  return (
    <StepUpContext.Provider value={{ stepUp, expiry, authorize, clear }}>
      {children}
    </StepUpContext.Provider>
  )
}

export const useStepUp = () => useContext(StepUpContext)

// PIN prompt shown inline whenever a sensitive action needs authorisation.
export function AuthorizeBox({ note }: { note?: string }) {
  const { stepUp, expiry, authorize } = useStepUp()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (stepUp) {
    const mins = expiry ? Math.max(0, Math.round((expiry - Date.now()) / 60000)) : 0
    return (
      <div
        className="rounded-xl px-3 py-2.5 text-[13px] font-semibold"
        style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-ok)', color: 'var(--rd-ok)' }}
      >
        Console actions authorised — valid for about {mins} more minute{mins === 1 ? '' : 's'}.
        {note ? ` ${note}` : ''}
      </div>
    )
  }
  return (
    <div
      className="rounded-xl px-3 py-2.5"
      style={{ background: 'var(--rd-acc)', color: 'var(--rd-onacc)' }}
    >
      <div className="font-bold text-[13.5px]">Authorisation required</div>
      <div className="text-[12px] mb-2">
        Sensitive owner actions need a fresh proof of your account PIN (multi-factor
        authorisation). {note}
      </div>
      <div className="flex gap-2">
        <input
          type="password"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="Account PIN"
          className="flex-1 rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
        />
        <button
          type="button"
          disabled={busy || !pin}
          onClick={async () => {
            setBusy(true)
            setErr(null)
            const r = await authorize(pin)
            if (!r.ok) setErr(r.error || 'wrong PIN')
            else setPin('')
            setBusy(false)
          }}
          className="rounded-lg px-4 py-2 text-[13px] font-bold cursor-pointer"
          style={{ background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }}
        >
          {busy ? '…' : 'Authorise'}
        </button>
      </div>
      {err && <div className="text-[12px] mt-1 font-semibold">{err}</div>}
    </div>
  )
}

// ---- presentation ----

export function Box({ label, value, accent }: { label: string; value: string | number; accent?: boolean }) {
  return (
    <div
      className="rounded-xl px-2 py-2 text-center"
      style={{
        background: accent ? 'var(--rd-acc)' : 'var(--rd-bg)',
        border: `1px solid ${accent ? 'var(--rd-acc)' : 'var(--rd-line)'}`,
        color: accent ? 'var(--rd-onacc)' : undefined,
      }}
    >
      <div className="rd-serif font-extrabold text-[17px] leading-none">{value}</div>
      <div
        className="text-[10.5px] mt-1"
        style={{ color: accent ? 'var(--rd-onacc)' : 'var(--rd-mut)' }}
      >
        {label}
      </div>
    </div>
  )
}

export function Chip({ children, tone = 'mut' }: { children: ReactNode; tone?: 'mut' | 'ok' | 'bad' | 'acc' | 'brand' }) {
  const style: Record<string, React.CSSProperties> = {
    mut: { background: 'var(--rd-bg)', color: 'var(--rd-mut)', border: '1px solid var(--rd-line)' },
    ok: { background: 'var(--rd-bg)', color: 'var(--rd-ok)', border: '1px solid var(--rd-ok)' },
    bad: { background: 'var(--rd-bg)', color: 'var(--rd-bad)', border: '1px solid var(--rd-bad)' },
    acc: { background: 'var(--rd-acc)', color: 'var(--rd-onacc)', border: '1px solid var(--rd-acc)' },
    brand: { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)', border: '1px solid var(--rd-brand)' },
  }
  return (
    <span className="inline-block rounded-full px-2 py-0.5 text-[10.5px] font-bold whitespace-nowrap" style={style[tone]}>
      {children}
    </span>
  )
}

export function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 flex-wrap">
      <h3 className="rd-serif font-bold text-[17px] leading-tight m-0">{title}</h3>
      {children}
    </div>
  )
}

export const fmtTime = (t: number | null | undefined) =>
  t ? new Date(t).toLocaleString('en-NG') : '—'

export function Loading({ what }: { what: string }) {
  return <Hint>Loading {what}…</Hint>
}
