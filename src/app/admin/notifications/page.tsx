'use client'

import { useCallback, useEffect, useState } from 'react'

// Admin-only notification gateway dashboard.
// Everything goes through the backend APIs (/api/admin/notifications/*) with
// the signed session token — no provider keys or credentials ever reach this
// page. Mirrors the CampusRide design system (cream / navy / amber, .rd vars).

type Stats = {
  mode: string
  emailReady: boolean
  smsReady: boolean
  totals: { all: number; email: number; sms: number; successful: number; failed: number; skipped: number; rateLimited: number }
  byTemplate: { templateKey: string; count: number }[]
  days: { day: string; email: number; sms: number }[]
}
type Log = {
  id: string; channel: string; recipient: string; templateKey: string; purpose: string
  status: string; provider: string | null; providerRef: string | null; error: string | null
  subject: string | null; meta: string | null; at: number
}
type Template = {
  key: string; channel: string; subject: string; body: string; purpose: string
  enabled: boolean; redacted: boolean; customized: boolean
}
type Config = {
  mode: string; fromEmail: string; smsSender: string; retries: number; ratePerHour: number
  providers: {
    resend: { configured: boolean; active: boolean; webhookConfigured: boolean }
    termii: { configured: boolean; active: boolean; webhookConfigured: boolean }
  }
}
type Otp = { id: string; name: string; contact: string; purpose: string; attempts: number; expired: boolean; at: number }

const readLS = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}

const box: React.CSSProperties = { background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }
const inputStyle: React.CSSProperties = {
  background: 'var(--rd-bg)',
  border: '1px solid var(--rd-line)',
  color: 'var(--rd-ink)',
  borderRadius: 8,
  padding: '7px 10px',
  fontSize: 13,
  width: '100%',
}

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-2xl p-4" style={box}>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h2 className="rd-serif font-bold text-[17px] m-0">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  )
}

function StatBox({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl px-3 py-2.5 text-center" style={box}>
      <div className="rd-serif font-extrabold text-[19px] leading-none">{value}</div>
      <div className="text-[11px] mt-1" style={{ color: 'var(--rd-mut)' }}>{label}</div>
    </div>
  )
}

const statusColor = (s: string) =>
  s === 'delivered' ? '#0f8a3d'
  : s === 'sent' ? 'var(--rd-brand)'
  : s === 'failed' ? '#c62828'
  : 'var(--rd-mut)'

export default function AdminNotificationsPage() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [config, setConfig] = useState<Config | null>(null)
  const [logs, setLogs] = useState<Log[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [channel, setChannel] = useState('')
  const [status, setStatus] = useState('')
  const [templates, setTemplates] = useState<Template[]>([])
  const [otps, setOtps] = useState<Otp[]>([])
  const [editing, setEditing] = useState<Template | null>(null)
  const [msg, setMsg] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const [testTo, setTestTo] = useState('')
  const [testChannel, setTestChannel] = useState<'email' | 'sms'>('email')
  const pageSize = 25

  const api = useCallback(async (url: string, init: RequestInit = {}) => {
    const tok = readLS('rd_tok')
    const res = await fetch(url, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(tok ? { authorization: `Bearer ${tok}` } : {}),
        ...(init.headers ?? {}),
      },
      cache: 'no-store',
    })
    if (res.status === 401 || res.status === 403) {
      setForbidden(true)
      throw new Error('admin only')
    }
    return res.json()
  }, [])

  const loadAll = useCallback(async () => {
    try {
      const [s, c, t, o] = await Promise.all([
        api('/api/admin/notifications/stats'),
        api('/api/admin/notifications/config'),
        api('/api/admin/notifications/templates'),
        api('/api/admin/notifications/otp'),
      ])
      setStats(s); setConfig(c); setTemplates(t.templates ?? []); setOtps(o.otps ?? [])
    } catch { /* forbidden flag set */ }
  }, [api])

  const loadLogs = useCallback(async () => {
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
      if (q) params.set('q', q)
      if (channel) params.set('channel', channel)
      if (status) params.set('status', status)
      const data = await api(`/api/admin/notifications?${params}`)
      setLogs(data.logs ?? []); setTotal(data.total ?? 0)
    } catch { /* forbidden flag set */ }
  }, [api, page, q, channel, status])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/filter change
  useEffect(() => { void loadAll() }, [loadAll])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount/filter change
  useEffect(() => { void loadLogs() }, [loadLogs])

  const saveConfig = async (patch: Record<string, unknown>) => {
    try {
      const res = await fetch('/api/admin/notifications/config', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${readLS('rd_tok') ?? ''}` },
        body: JSON.stringify(patch),
      })
      const data = await res.json()
      setMsg(res.ok ? 'Saved.' : (data.error ?? 'Could not save'))
      await loadAll()
    } catch {
      setMsg('Could not save')
    }
  }

  const sendTest = async () => {
    setMsg('Sending…')
    try {
      const res = await fetch('/api/admin/notifications/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${readLS('rd_tok') ?? ''}` },
        body: JSON.stringify({ channel: testChannel, to: testTo }),
      })
      const data = await res.json()
      setMsg(res.ok && data.ok ? `Test ${data.status} (${data.reason ?? 'accepted'})` : (data.error ?? `status: ${data.status}`))
      await Promise.all([loadAll(), loadLogs()])
    } catch {
      setMsg('Test send failed')
    }
  }

  const saveTemplate = async () => {
    if (!editing) return
    try {
      const res = await fetch('/api/admin/notifications/templates', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${readLS('rd_tok') ?? ''}` },
        body: JSON.stringify(editing),
      })
      const data = await res.json()
      if (!res.ok) { setMsg(data.error ?? 'Could not save template'); return }
      setMsg('Template saved.')
      setEditing(null)
      await loadAll()
    } catch {
      setMsg('Could not save template')
    }
  }

  const toggleTemplate = async (t: Template) => {
    const res = await fetch('/api/admin/notifications/templates', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${readLS('rd_tok') ?? ''}` },
      body: JSON.stringify({ key: t.key, subject: t.subject, body: t.body, enabled: !t.enabled }),
    })
    if (res.ok) { setMsg('Template updated.'); await loadAll() }
  }

  const theme = (readLS('rd_theme') === 'dark' ? 'rd-dark' : '')
  const pages = Math.max(1, Math.ceil(total / pageSize))

  if (forbidden) {
    return (
      <div className={`rd rd-body min-h-screen ${theme} grid place-items-center`} style={{ background: 'var(--rd-bg)' }}>
        <div className="rounded-2xl p-6 text-center" style={box}>
          <div className="rd-serif font-bold text-[18px]">Transport staff only</div>
          <div className="text-[13px] mt-2" style={{ color: 'var(--rd-mut)' }}>
            Sign in with a CampusRide admin account, then reopen the notification gateway.
          </div>
          <a href="/" className="inline-block mt-4 px-4 py-2 rounded-xl font-bold text-[13px]"
            style={{ background: 'var(--rd-brand)', color: '#fff' }}>Back to CampusRide</a>
        </div>
      </div>
    )
  }

  return (
    <div className={`rd rd-body min-h-screen ${theme}`} style={{ background: 'var(--rd-bg)' }}>
      <div className="max-w-[480px] mx-auto px-4 py-5 flex flex-col gap-3">
        {/* header */}
        <div className="flex items-center justify-between gap-2">
          <img src="/logo.png" alt="CampusRide" width={140} height={46}
            className="rounded-[8px]" style={{ background: '#fff', padding: '3px 8px', boxShadow: '0 0 0 1px var(--rd-line)' }} />
          <a href="/" className="text-[13px] font-bold" style={{ color: 'var(--rd-brand)' }}>← Dashboard</a>
        </div>

        <Card
          title="Notification gateway"
          right={
            <span className="text-[11px] font-bold px-2 py-1 rounded-full"
              style={{
                background: stats?.mode === 'live' ? '#0f8a3d' : 'var(--rd-acc)',
                color: stats?.mode === 'live' ? '#fff' : '#12306b',
              }}>
              {stats?.mode === 'live' ? 'LIVE' : 'DRY-RUN'}
            </span>
          }
        >
          <div className="text-[12px]" style={{ color: 'var(--rd-mut)' }}>
            All emails (Resend) and SMS (Termii) pass through one backend engine — templated, rate-limited, retried and logged.
          </div>
          <div className="grid grid-cols-2 gap-2 mt-3">
            <StatBox label="Emails sent" value={stats?.totals.email ?? '—'} />
            <StatBox label="SMS sent" value={stats?.totals.sms ?? '—'} />
            <StatBox label="Successful" value={stats?.totals.successful ?? '—'} />
            <StatBox label="Failed" value={stats?.totals.failed ?? '—'} />
          </div>
          {/* 7-day usage */}
          <div className="mt-3">
            <div className="text-[11px] font-bold mb-1.5" style={{ color: 'var(--rd-mut)' }}>Last 7 days</div>
            <div className="flex items-end gap-1.5" style={{ height: 56 }}>
              {(stats?.days ?? []).map((d) => {
                const max = Math.max(1, ...(stats?.days ?? []).map((x) => x.email + x.sms))
                return (
                  <div key={d.day} className="flex-1 flex flex-col justify-end gap-[2px]" title={`${d.day}: ${d.email} email, ${d.sms} sms`}>
                    <div style={{ height: `${(d.email / max) * 40}px`, background: 'var(--rd-brand)', borderRadius: 2 }} />
                    <div style={{ height: `${(d.sms / max) * 14}px`, background: 'var(--rd-acc)', borderRadius: 2 }} />
                  </div>
                )
              })}
            </div>
            <div className="flex gap-3 text-[10px] mt-1" style={{ color: 'var(--rd-mut)' }}>
              <span><span style={{ color: 'var(--rd-brand)' }}>■</span> email</span>
              <span><span style={{ color: 'var(--rd-acc)' }}>■</span> sms</span>
            </div>
          </div>
        </Card>

        {/* provider configuration */}
        <Card title="Provider configuration">
          {config && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[13px]">
                <span>Resend (email)</span>
                <span className="font-bold" style={{ color: config.providers.resend.configured ? '#0f8a3d' : 'var(--rd-mut)' }}>
                  {config.providers.resend.configured ? (config.providers.resend.active ? 'active' : 'key set · mode dry-run') : 'API key not installed'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[13px]">
                <span>Termii (SMS)</span>
                <span className="font-bold" style={{ color: config.providers.termii.configured ? '#0f8a3d' : 'var(--rd-mut)' }}>
                  {config.providers.termii.configured ? (config.providers.termii.active ? 'active' : 'key set · mode dry-run') : 'API key not installed'}
                </span>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--rd-mut)' }}>
                Keys are server-side secrets (.env) — they can never be viewed or set from this page.
                Webhooks: {config.providers.resend.webhookConfigured ? 'Resend ✓' : 'Resend ✗'} · {config.providers.termii.webhookConfigured ? 'Termii ✓' : 'Termii ✗'}
              </div>
              <div className="flex gap-1.5 mt-1 flex-wrap">
                <button
                  onClick={() => saveConfig({ mode: 'dry-run' })}
                  className="px-3 py-1.5 rounded-xl text-[12px] font-bold"
                  style={{ background: config.mode === 'dry-run' ? 'var(--rd-acc)' : 'var(--rd-bg)', border: '1px solid var(--rd-line)', color: '#12306b' }}>
                  Dry-run
                </button>
                <button
                  onClick={() => saveConfig({ mode: 'live' })}
                  className="px-3 py-1.5 rounded-xl text-[12px] font-bold"
                  style={{ background: config.mode === 'live' ? '#0f8a3d' : 'var(--rd-bg)', border: '1px solid var(--rd-line)', color: config.mode === 'live' ? '#fff' : 'var(--rd-ink)' }}>
                  Enable live delivery
                </button>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <div className="text-[12px] w-20 shrink-0" style={{ color: 'var(--rd-mut)' }}>From email</div>
                <input style={inputStyle} defaultValue={config.fromEmail} onBlur={(e) => e.target.value !== config.fromEmail && saveConfig({ fromEmail: e.target.value })} />
              </div>
              <div className="flex items-center gap-2">
                <div className="text-[12px] w-20 shrink-0" style={{ color: 'var(--rd-mut)' }}>SMS sender</div>
                <input style={inputStyle} defaultValue={config.smsSender} onBlur={(e) => e.target.value !== config.smsSender && saveConfig({ smsSender: e.target.value })} />
              </div>
              <div className="flex items-center gap-2">
                <div className="text-[12px] w-20 shrink-0" style={{ color: 'var(--rd-mut)' }}>Retries</div>
                <input type="number" min={0} max={5} style={inputStyle} defaultValue={config.retries}
                  onBlur={(e) => Number(e.target.value) !== config.retries && saveConfig({ retries: Number(e.target.value) })} />
              </div>
              <div className="flex items-center gap-2">
                <div className="text-[12px] w-20 shrink-0" style={{ color: 'var(--rd-mut)' }}>Max/hour</div>
                <input type="number" min={1} max={60} style={inputStyle} defaultValue={config.ratePerHour}
                  onBlur={(e) => Number(e.target.value) !== config.ratePerHour && saveConfig({ ratePerHour: Number(e.target.value) })} />
              </div>
              <div className="text-[11px]" style={{ color: 'var(--rd-mut)' }}>
                Max/hour is per recipient — abuse protection on top of OTP expiry (10 min) and attempt limits (5).
              </div>
            </div>
          )}
        </Card>

        {/* test send */}
        <Card title="Send a test message">
          <div className="flex gap-1.5 mb-2">
            {(['email', 'sms'] as const).map((c) => (
              <button key={c} onClick={() => setTestChannel(c)}
                className="px-3 py-1.5 rounded-xl text-[12px] font-bold capitalize"
                style={{ background: testChannel === c ? 'var(--rd-brand)' : 'var(--rd-bg)', border: '1px solid var(--rd-line)', color: testChannel === c ? '#fff' : 'var(--rd-ink)' }}>
                {c}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input style={inputStyle} placeholder={testChannel === 'email' ? 'name@example.com' : '+2348012345678'}
              value={testTo} onChange={(e) => setTestTo(e.target.value)} />
            <button onClick={sendTest} disabled={!testTo}
              className="px-4 py-2 rounded-xl text-[13px] font-bold shrink-0"
              style={{ background: 'var(--rd-brand)', color: '#fff', opacity: testTo ? 1 : 0.5 }}>
              Send
            </button>
          </div>
        </Card>

        {/* message history */}
        <Card title={`Message history${total ? ` · ${total}` : ''}`}>
          <div className="flex gap-1.5 mb-2 flex-wrap">
            <input style={{ ...inputStyle, flex: 1, minWidth: 120 }} placeholder="Search recipient, subject, ref…"
              value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} />
            {['', 'email', 'sms'].map((c) => (
              <button key={c || 'all'} onClick={() => { setChannel(c); setPage(1) }}
                className="px-2.5 py-1.5 rounded-lg text-[12px] font-bold"
                style={{ background: channel === c ? 'var(--rd-brand)' : 'var(--rd-bg)', border: '1px solid var(--rd-line)', color: channel === c ? '#fff' : 'var(--rd-ink)' }}>
                {c || 'all'}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5 mb-2 flex-wrap">
            {['', 'sent', 'delivered', 'failed', 'skipped', 'rate_limited'].map((s) => (
              <button key={s || 'any'} onClick={() => { setStatus(s); setPage(1) }}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold"
                style={{
                  background: status === s ? 'var(--rd-acc)' : 'var(--rd-bg)',
                  border: '1px solid var(--rd-line)', color: '#12306b',
                }}>
                {s || 'any status'}
              </button>
            ))}
          </div>
          {logs.length ? logs.map((l) => (
            <div key={l.id} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[13px] truncate">{l.templateKey}</div>
                <div className="text-[11px] font-bold shrink-0" style={{ color: statusColor(l.status) }}>{l.status}</div>
              </div>
              <div className="text-[11px]" style={{ color: 'var(--rd-mut)' }}>
                {l.channel} → {l.recipient} · {l.purpose} · {new Date(l.at).toLocaleString('en-NG')}
              </div>
              {l.error ? <div className="text-[11px]" style={{ color: '#c62828' }}>{l.error}</div> : null}
            </div>
          )) : (
            <div className="text-[12px] py-2" style={{ color: 'var(--rd-mut)' }}>No messages match.</div>
          )}
          <div className="flex items-center justify-between mt-2 text-[12px]">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)}
              className="px-3 py-1.5 rounded-lg font-bold"
              style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)', opacity: page <= 1 ? 0.4 : 1 }}>
              ← Newer
            </button>
            <span style={{ color: 'var(--rd-mut)' }}>page {page} / {pages}</span>
            <button disabled={page >= pages} onClick={() => setPage(page + 1)}
              className="px-3 py-1.5 rounded-lg font-bold"
              style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)', opacity: page >= pages ? 0.4 : 1 }}>
              Older →
            </button>
          </div>
        </Card>

        {/* templates */}
        <Card title="Notification templates">
          {templates.map((t) => (
            <div key={t.key} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-[13px]">
                  {t.key}
                  {t.redacted ? <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: 'var(--rd-acc)', color: '#12306b' }}>OTP · never logged</span> : null}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px]" style={{ color: 'var(--rd-mut)' }}>{t.channel}</span>
                  <button
                    onClick={() => toggleTemplate(t)}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold"
                    style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}>
                    {t.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button onClick={() => setEditing({ ...t })}
                    className="px-2 py-1 rounded-lg text-[11px] font-bold"
                    style={{ background: 'var(--rd-brand)', color: '#fff' }}>
                    Edit
                  </button>
                </div>
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: 'var(--rd-mut)' }}>{t.purpose}{t.customized ? ' · customized' : ' · default'}</div>
            </div>
          ))}
        </Card>

        {/* template editor */}
        {editing && (
          <Card title={`Edit · ${editing.key}`}>
            {editing.channel === 'email' && (
              <div className="mb-2">
                <div className="text-[11px] mb-1" style={{ color: 'var(--rd-mut)' }}>Subject</div>
                <input style={inputStyle} value={editing.subject}
                  onChange={(e) => setEditing({ ...editing, subject: e.target.value })} />
              </div>
            )}
            <div className="text-[11px] mb-1" style={{ color: 'var(--rd-mut)' }}>
              Body — placeholders like {'{{name}}'}, {'{{code}}'}, {'{{from}}'}, {'{{to}}'}, {'{{price}}'}
            </div>
            <textarea style={{ ...inputStyle, minHeight: 110, resize: 'vertical' }} value={editing.body}
              onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
            <div className="flex gap-1.5 mt-2">
              <button onClick={saveTemplate} className="px-4 py-2 rounded-xl text-[13px] font-bold"
                style={{ background: 'var(--rd-brand)', color: '#fff' }}>Save</button>
              <button onClick={() => setEditing(null)} className="px-4 py-2 rounded-xl text-[13px] font-bold"
                style={{ background: 'var(--rd-bg)', border: '1px solid var(--rd-line)' }}>Cancel</button>
            </div>
          </Card>
        )}

        {/* OTP audit */}
        <Card title="Recent verification codes">
          {otps.length ? otps.map((o) => (
            <div key={o.id} className="py-2 border-t flex items-center justify-between gap-2" style={{ borderColor: 'var(--rd-line)' }}>
              <div className="min-w-0">
                <div className="font-semibold text-[13px] truncate">{o.name} · {o.purpose}</div>
                <div className="text-[11px]" style={{ color: 'var(--rd-mut)' }}>
                  {o.contact} · {new Date(o.at).toLocaleString('en-NG')} · {o.attempts} wrong {o.attempts === 1 ? 'try' : 'tries'}
                </div>
              </div>
              <div className="text-[11px] font-bold shrink-0" style={{ color: o.expired ? 'var(--rd-mut)' : 'var(--rd-brand)' }}>
                {o.expired ? 'expired' : 'active'}
              </div>
            </div>
          )) : (
            <div className="text-[12px] py-2" style={{ color: 'var(--rd-mut)' }}>No verification codes issued yet. Values are never shown — only this audit trail.</div>
          )}
        </Card>

        {msg ? (
          <div className="text-[12px] font-bold text-center pb-2" style={{ color: 'var(--rd-brand)' }}>{msg}</div>
        ) : null}
      </div>
    </div>
  )
}
