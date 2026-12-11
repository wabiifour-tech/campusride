'use client'

// §13 Database Backups — authorised snapshot creation, download, guarded
// restore and deletion. Restore is destructive: step-up authorisation AND
// a typed confirmation phrase are both required.
import { useState } from 'react'
import { Hint, Panel, SmallBtn } from '../ui'
import { AuthorizeBox, Loading, SectionHead, apiPostJson, fmtTime, useApi, useStepUp } from './parts'

type BackupRow = {
  id: string
  createdByName: string
  sizeBytes: number
  counts: Record<string, number>
  createdAt: number
}

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`

export function DatabaseBackups() {
  const { data, error, reload } = useApi<{ backups: BackupRow[] }>('/api/owner/backups', 0)
  const { stepUp } = useStepUp()
  const [msg, setMsg] = useState<string | null>(null)
  const [restoreId, setRestoreId] = useState<string | null>(null)
  const [confirmText, setConfirmText] = useState('')

  const act = async (body: Record<string, unknown>) => {
    setMsg(null)
    const r = await apiPostJson('/api/owner/backups', body, stepUp)
    setMsg(r.ok ? 'Done.' : r.error || 'failed')
    if (r.ok) {
      reload()
      setRestoreId(null)
      setConfirmText('')
    }
  }

  return (
    <>
      <Panel>
        <SectionHead title="Database Backups" />
        <Hint>
          Snapshots capture the operational tables (accounts, drivers, journeys, bookings,
          payments, settlements, ledger, settings). The audit trail is deliberately excluded so it
          survives a restore, and your owner account can never be removed by a restore.
        </Hint>
        <div className="mt-3"><AuthorizeBox note="Required to create, restore or delete backups." /></div>
        <div className="mt-2">
          <SmallBtn onClick={() => act({ action: 'create' })}>Create backup now</SmallBtn>
        </div>
        {msg && <Hint>{msg}</Hint>}
      </Panel>
      <Panel>
        <SectionHead title="Stored backups" />
        {!data && (error ? <Hint>{error}</Hint> : <Loading what="backups" />)}
        {data && data.backups.length === 0 && <Hint>No backups stored yet.</Hint>}
        {data?.backups.map((b) => (
          <div key={b.id} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <div className="font-semibold text-[13px]">{b.id.slice(-12)}…</div>
                <Hint>
                  {fmtTime(b.createdAt)} by {b.createdByName} · {kb(b.sizeBytes)} ·{' '}
                  {Object.entries(b.counts).filter(([, n]) => n > 0).map(([t, n]) => `${t}:${n}`).join(' · ') || 'empty'}
                </Hint>
              </div>
              <div className="flex gap-1.5 shrink-0 flex-wrap">
                <SmallBtn
                  ghost
                  onClick={() => window.open(`/api/owner/backups?download=${b.id}`, '_blank')}
                >
                  Download
                </SmallBtn>
                {restoreId === b.id ? (
                  <SmallBtn ghost onClick={() => { setRestoreId(null); setConfirmText('') }}>Cancel</SmallBtn>
                ) : (
                  <SmallBtn ghost onClick={() => setRestoreId(b.id)}>Restore…</SmallBtn>
                )}
                <SmallBtn ghost onClick={() => act({ action: 'delete', id: b.id })}>Delete</SmallBtn>
              </div>
            </div>
            {restoreId === b.id && (
              <div
                className="rounded-xl px-3 py-2.5 mt-2"
                style={{ background: 'var(--rd-acc)', color: 'var(--rd-onacc)' }}
              >
                <div className="font-bold text-[13px]">Restore this backup?</div>
                <div className="text-[12px] mb-2">
                  This REPLACES the current operational data with the snapshot. The audit log and
                  your owner access are preserved. Type <b>RESTORE</b> to confirm.
                </div>
                <div className="flex gap-2">
                  <input
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="RESTORE"
                    className="flex-1 rounded-lg px-3 py-1.5 text-[13px]"
                    style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
                  />
                  <SmallBtn
                    onClick={() => confirmText === 'RESTORE' && act({ action: 'restore', id: b.id, confirm: confirmText })}
                  >
                    Restore database
                  </SmallBtn>
                </div>
              </div>
            )}
          </div>
        ))}
      </Panel>
    </>
  )
}
