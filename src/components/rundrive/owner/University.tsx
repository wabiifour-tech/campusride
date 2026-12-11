'use client'

// §5 University Administration — the platform owner manages which school
// staff hold School Administrator access. School administrators never
// receive developer privileges, financial ledger access or this console.
import { useState } from 'react'
import { Hint, Panel, SmallBtn } from '../ui'
import { AuthorizeBox, Chip, Loading, SectionHead, apiPostJson, fmtTime, useApi, useStepUp } from './parts'

type AdminRow = {
  id: string
  name: string
  isOwner: boolean
  createdAt: number
  actions: number
  lastActiveAt: number | null
}

export function UniversityAdministration() {
  const { data, error, reload } = useApi<{ admins: AdminRow[] }>('/api/owner/admins', 0)
  const { stepUp } = useStepUp()
  const [name, setName] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const act = async (body: Record<string, unknown>) => {
    setMsg(null)
    const r = await apiPostJson('/api/owner/admins', body, stepUp)
    setMsg(r.ok ? 'Done.' : r.error || 'failed')
    if (r.ok) reload()
  }

  return (
    <>
      <Panel>
        <SectionHead title="University Administration" />
        <Hint>
          Grant or revoke School Administrator access. Administrators get transport oversight
          (driver approval, journey monitoring, reports) — never developer privileges, source
          code, or the ability to alter financial ledger records. Only the owner code can create
          owner access, so administrators can never promote themselves.
        </Hint>
        <div className="mt-3"><AuthorizeBox note="Required to grant or revoke administrator access." /></div>
        <div className="flex flex-wrap gap-2 mt-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Account name to promote (they must be registered)"
            className="flex-1 min-w-[220px] rounded-lg px-2.5 py-1.5 text-[12.5px]"
            style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
          />
          <SmallBtn onClick={() => name.trim() && act({ action: 'grant', name: name.trim() })}>
            Grant access
          </SmallBtn>
        </div>
        {msg && <Hint>{msg}</Hint>}
      </Panel>
      <Panel>
        <SectionHead title="School administrators" />
        {!data && (error ? <Hint>{error}</Hint> : <Loading what="administrators" />)}
        {data && data.admins.length === 0 && (
          <Hint>No school administrators yet. Transport staff who register with a valid staff ID also become administrators.</Hint>
        )}
        {data?.admins.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-2 py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
            <div className="min-w-0">
              <div className="font-semibold text-[13.5px] truncate">
                {a.name} {a.isOwner ? <Chip tone="brand">also owner</Chip> : null}
              </div>
              <Hint>
                {a.actions} audit action(s) · last active {fmtTime(a.lastActiveAt)} · account since {fmtTime(a.createdAt)}
              </Hint>
            </div>
            <SmallBtn ghost onClick={() => act({ action: 'revoke', userId: a.id })}>
              Revoke
            </SmallBtn>
          </div>
        ))}
      </Panel>
    </>
  )
}
