// Client-side API helper for the accountability panels.
//
// Same channel the main app uses: the signed session token from
// localStorage as a Bearer header (fallback for cookie-blocked embedded
// contexts) — the httpOnly cookie remains the primary channel wherever
// the browser accepts it.
'use client'

export const readToken = (): string | null => {
  try {
    return localStorage.getItem('rd_tok')
  } catch {
    return null
  }
}

export async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const tok = readToken()
  const h = new Headers(init.headers)
  if (tok) h.set('authorization', `Bearer ${tok}`)
  return fetch(url, { ...init, headers: h })
}

export async function apiGetJson<T>(url: string): Promise<{ ok: boolean; data?: T; error?: string }> {
  try {
    const res = await apiFetch(url, { cache: 'no-store' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, error: (data as { error?: string }).error || `Request failed (${res.status})` }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, error: 'Network error — try again.' }
  }
}
