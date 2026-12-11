'use client'

// §14 System Settings — the platform configuration the owner manages.
import { useEffect, useState } from 'react'
import { Hint, Panel, SmallBtn } from '../ui'
import { AuthorizeBox, Loading, SectionHead, apiPostJson, fmtTime, useStepUp } from './parts'
import { apiGetJson } from '@/lib/rundrive/client'

type Values = {
  feeShared150: number
  feeShared200: number
  feeCharter150: number
  feeCharter200: number
  auditRetentionDays: number
}

type Meta = Record<string, { updatedBy: string | null; updatedAt: number | null }>

const FIELDS: { key: keyof Values; label: string; hint: string; min: number; max: number }[] = [
  { key: 'feeShared150', label: 'Shared fee · fares under ₦200', hint: 'Platform deduction per confirmed passenger', min: 0, max: 500 },
  { key: 'feeShared200', label: 'Shared fee · fares ₦200 and above', hint: 'Platform deduction per confirmed passenger', min: 0, max: 500 },
  { key: 'feeCharter150', label: 'Charter fee · fares under ₦200', hint: 'Platform deduction per charter booking', min: 0, max: 500 },
  { key: 'feeCharter200', label: 'Charter fee · fares ₦200 and above', hint: 'Platform deduction per charter booking', min: 0, max: 500 },
  { key: 'auditRetentionDays', label: 'Audit log retention (days)', hint: 'How long administrative access records are kept', min: 7, max: 3650 },
]

export function SystemSettings() {
  const [values, setValues] = useState<Values | null>(null)
  const [meta, setMeta] = useState<Meta>({})
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const { stepUp } = useStepUp()

  const load = () =>
    apiGetJson<{ values: Values; meta: Meta }>('/api/owner/settings').then((r) => {
      if (r.ok) {
        setValues(r.data!.values)
        setMeta(r.data!.meta)
      } else setErr(r.error || 'failed')
    })
  useEffect(() => {
    load()
  }, [])

  const save = async () => {
    setMsg(null)
    const r = await apiPostJson('/api/owner/settings', values, stepUp)
    setMsg(r.ok ? 'Settings saved — new payments use the updated deductions immediately.' : r.error || 'failed')
    load()
  }

  return (
    <>
      <Panel>
        <SectionHead title="System Settings" />
        <Hint>
          Platform configuration, validated server-side and applied to every new payment
          immediately. Existing payment records are never recalculated — their original values
          are preserved. Every change is audit-logged with your identity.
        </Hint>
        <div className="mt-3"><AuthorizeBox note="Required to change platform settings." /></div>
        {err && <Hint>{err}</Hint>}
        {!values ? (
          <Loading what="settings" />
        ) : (
          <>
            {FIELDS.map((f) => (
              <div key={f.key} className="flex items-center justify-between gap-2 py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
                <div className="min-w-0">
                  <div className="font-semibold text-[13px]">{f.label}</div>
                  <Hint>
                    {f.hint} · range {f.min}–{f.max}
                    {meta[f.key]?.updatedBy
                      ? ` · last changed by ${meta[f.key]!.updatedBy} at ${fmtTime(meta[f.key]!.updatedAt)}`
                      : ' · default value'}
                  </Hint>
                </div>
                <input
                  type="number"
                  min={f.min}
                  max={f.max}
                  value={values[f.key]}
                  onChange={(e) => setValues({ ...values, [f.key]: Number(e.target.value) })}
                  className="rounded-lg px-2.5 py-1.5 text-[13px] w-[100px] shrink-0"
                  style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
                />
              </div>
            ))}
            <div className="mt-2"><SmallBtn onClick={save}>Save settings</SmallBtn></div>
            {msg && <Hint>{msg}</Hint>}
          </>
        )}
      </Panel>
      <Panel>
        <SectionHead title="Environment" />
        <Hint>
          Payment gateway: Paystack AND Flutterwave are both integrated — pick either by
          setting its secret key (PAYSTACK_SECRET_KEY or FLUTTERWAVE_SECRET_KEY +
          FLUTTERWAVE_SECRET_HASH). This deployment runs in simulate mode (no key on the
          server); production verifies every transaction server-side through the signed
          webhook. Owner access is provisioned only through the server-held owner code —
          never from ordinary registration.
        </Hint>
      </Panel>
    </>
  )
}
