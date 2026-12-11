'use client'

// Owner & Developer Console — the platform owner's dedicated dashboard.
//
// Access is granted ONLY through the server-held owner code (never from
// ordinary registration); the backend enforces isOwner on every request —
// this navigation is purely a view switcher. The console deliberately
// stays separate from the School Administrator dashboard: administrators
// never receive developer privileges, financial ledger access or this
// interface. Design follows the existing navy-blue + yellow language.
import { useState } from 'react'
import { Hint, Panel } from './ui'
import { StepUpProvider, useStepUp } from './owner/parts'
import { Overview } from './owner/Overview'
import { FinancialManagement, Transactions } from './owner/Finance'
import { DriverEarnings, DriverSettlements } from './owner/DriverMoney'
import { RiderManagement, DriverManagement, VehicleManagement } from './owner/People'
import { UniversityAdministration } from './owner/University'
import { SecurityAudit } from './owner/Security'
import { DatabaseBackups } from './owner/Backups'
import { SystemSettings } from './owner/Settings'
import { Monitoring, Reports } from './Accountability'

type SectionId =
  | 'overview'
  | 'finance'
  | 'transactions'
  | 'earnings'
  | 'settlements'
  | 'riders'
  | 'drivers'
  | 'vehicles'
  | 'rides'
  | 'university'
  | 'reports'
  | 'security'
  | 'backups'
  | 'settings'

const SECTIONS: [SectionId, string][] = [
  ['overview', 'Overview'],
  ['finance', 'Financial Management'],
  ['transactions', 'Transactions'],
  ['earnings', 'Driver Earnings'],
  ['settlements', 'Driver Settlements'],
  ['riders', 'Rider Management'],
  ['drivers', 'Driver Management'],
  ['vehicles', 'Vehicle Management'],
  ['rides', 'Ride Monitoring'],
  ['university', 'University Administration'],
  ['reports', 'Reports & Analytics'],
  ['security', 'Security & Audit Logs'],
  ['backups', 'Database Backups'],
  ['settings', 'System Settings'],
]

function Console() {
  const [section, setSection] = useState<SectionId>('overview')
  const { stepUp } = useStepUp()
  return (
    <>
      <Panel>
        <h2 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">
          Owner &amp; Developer Console
        </h2>
        <Hint>
          The platform owner's private dashboard — complete analytics, every financial record,
          driver settlements, account oversight, reports, audit logs, backups and platform
          configuration. School administrators are kept strictly separate from this console.
          {stepUp ? ' Console actions are authorised.' : ' Sensitive actions will ask for your PIN.'}
        </Hint>
        <nav
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 mt-3"
          aria-label="Console sections"
        >
          {SECTIONS.map(([id, label], i) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className="rounded-xl px-2.5 py-2 text-left text-[12px] font-semibold cursor-pointer leading-tight"
              style={
                section === id
                  ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                  : { background: 'var(--rd-bg)', color: 'var(--rd-mut)', border: '1px solid var(--rd-line)' }
              }
            >
              <span
                className="inline-block w-[16px] font-bold"
                style={{ color: section === id ? 'var(--rd-acc)' : 'var(--rd-mut)' }}
              >
                {i + 1}.
              </span>{' '}
              {label}
            </button>
          ))}
        </nav>
      </Panel>

      {section === 'overview' && <Overview go={(s) => setSection(s as SectionId)} />}
      {section === 'finance' && <FinancialManagement />}
      {section === 'transactions' && <Transactions />}
      {section === 'earnings' && <DriverEarnings />}
      {section === 'settlements' && <DriverSettlements />}
      {section === 'riders' && <RiderManagement />}
      {section === 'drivers' && <DriverManagement />}
      {section === 'vehicles' && <VehicleManagement />}
      {section === 'rides' && <Monitoring />}
      {section === 'university' && <UniversityAdministration />}
      {section === 'reports' && <Reports />}
      {section === 'security' && <SecurityAudit />}
      {section === 'backups' && <DatabaseBackups />}
      {section === 'settings' && <SystemSettings />}
    </>
  )
}

export default function OwnerPanel() {
  return (
    <StepUpProvider>
      <Console />
    </StepUpProvider>
  )
}
