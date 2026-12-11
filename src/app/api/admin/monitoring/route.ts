import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/rundrive/auth'
import {
  buildJourneyRecords,
  monitoringStats,
  filtersFromSearchParams,
  logAudit,
  type JourneyRecord,
  type MonitoringStats,
} from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// GET /api/admin/monitoring — University Transportation Monitoring (§6).
//
// ADMIN ONLY. Returns aggregates computed from the actual database records
// (never estimated figures) plus the underlying journey records, filtered
// by the requested date range / matric / department / driver / destination
// / vehicle type / booking category / journey status. Every filtered view
// is audit-logged.
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  // School administrators AND the platform owner (highest privileges);
  // riders/drivers/unauthorised users are rejected.
  if (!session.user.isAdmin && !session.user.isOwner) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const url = new URL(req.url)
    const filters = filtersFromSearchParams(url.searchParams)
    const records = await buildJourneyRecords(filters)
    const stats = await monitoringStats(records)
    await logAudit(
      session.user.id,
      'admin-monitoring',
      `${records.length} record(s)${url.searchParams.toString() ? ` · ${url.searchParams.toString().slice(0, 160)}` : ''}`
    )
    const payload: { stats: MonitoringStats; records: JourneyRecord[] } = { stats, records }
    return NextResponse.json(payload)
  } catch {
    return NextResponse.json({ error: 'monitoring failed' }, { status: 500 })
  }
}
