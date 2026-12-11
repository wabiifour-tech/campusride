'use client'

// §12 Security and Audit Logs — the immutable administrative access trail
// plus the console's own authorisation state.
import { Hint, Panel } from '../ui'
import { AuthorizeBox, Chip, Loading, SectionHead, fmtTime, useApi } from './parts'

type ConsoleData = {
  totals: Record<string, number>
  auditLog: {
    id: string
    actorId: string
    actorName: string
    action: string
    detail: string
    at: number
  }[]
  retentionDays: number
  prunedNow: number
}

const ACTION_TEXT: Record<string, string> = {
  'admin-lookup': 'Student lookup',
  'admin-monitoring': 'Monitoring view',
  'report-generate': 'Report generated',
  'report-export': 'Report exported',
  'owner-view': 'Owner console opened',
  'owner-claim': 'Owner access granted',
  'owner-claim-failed': 'Owner claim FAILED',
  'owner-stepup': 'Console actions authorised',
  'owner-stepup-failed': 'Console authorisation FAILED',
  'owner-finance-view': 'Financial records viewed',
  'owner-adjustment': 'Financial adjustment',
  'owner-reversal': 'Payment reversal',
  'owner-settlement': 'Driver settlement',
  'owner-admin-manage': 'Administrator access changed',
  'owner-backup': 'Database backup',
  'owner-restore': 'Database RESTORE',
  'owner-settings': 'Platform settings changed',
}

export function SecurityAudit() {
  const { data, error } = useApi<ConsoleData>('/api/owner/console', 15000)
  return (
    <>
      <Panel>
        <SectionHead title="Security and Audit Logs" />
        <Hint>
          Immutable audit trail of every administrative action — student lookups, monitoring,
          reports, financial operations, settlements, administrator changes, backups and owner
          activity. Entries older than the retention window ({data?.retentionDays ?? 180} days)
          are pruned automatically.
        </Hint>
        <div className="mt-3"><AuthorizeBox /></div>
      </Panel>
      <Panel>
        <SectionHead title="Access log" />
        {!data && (error ? <Hint>{error}</Hint> : <Loading what="audit log" />)}
        {data?.auditLog.map((a) => (
          <div key={a.id} className="py-2 border-t" style={{ borderColor: 'var(--rd-line)' }}>
            <div className="font-semibold text-[13.5px]">
              {ACTION_TEXT[a.action] ?? a.action}
              <span style={{ color: a.action.includes('failed') ? 'var(--rd-bad)' : 'var(--rd-mut)' }}>
                {' '}· {a.actorName}
              </span>{' '}
              <Chip tone={a.action.includes('failed') ? 'bad' : 'mut'}>{a.action}</Chip>
            </div>
            <Hint>{a.detail || '—'} · {fmtTime(a.at)}</Hint>
          </div>
        ))}
        {data && data.auditLog.length === 0 && <Hint>No administrative access recorded yet.</Hint>}
      </Panel>
    </>
  )
}

export type { ConsoleData }
