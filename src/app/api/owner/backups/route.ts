import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ownerGuard, stepUpGuard } from '@/lib/rundrive/owner'
import { logAudit } from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// Operational tables captured in a snapshot. AuditLog and Backup rows are
// deliberately EXCLUDED — the audit trail must survive a restore, and
// backups must not recursively contain themselves.
const SNAPSHOT_TABLES = [
  'user',
  'driver',
  'ride',
  'passenger',
  'offer',
  'payment',
  'landmark',
  'pushSubscription',
  'pushLog',
  'settlement',
  'ledgerEntry',
  'setting',
] as const

type Snapshot = { takenAt: number; tables: Record<string, unknown[]> }

async function takeSnapshot(): Promise<Snapshot> {
  const tables: Record<string, unknown[]> = {}
  tables.user = await db.user.findMany()
  tables.driver = await db.driver.findMany()
  tables.ride = await db.ride.findMany()
  tables.passenger = await db.passenger.findMany()
  tables.offer = await db.offer.findMany()
  tables.payment = await db.payment.findMany()
  tables.landmark = await db.landmark.findMany()
  tables.pushSubscription = await db.pushSubscription.findMany()
  tables.pushLog = await db.pushLog.findMany()
  tables.settlement = await db.settlement.findMany()
  tables.ledgerEntry = await db.ledgerEntry.findMany()
  tables.setting = await db.setting.findMany()
  return { takenAt: Date.now(), tables }
}

function reviveDates(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row }
  for (const k of Object.keys(out)) {
    if (/^createdAt$|^updatedAt$|^startedAt$|^completedAt$|^lastSeenAt$|^paidAt$/.test(k)) {
      const v = out[k]
      if (typeof v === 'string') out[k] = new Date(v)
    }
  }
  return out
}

// GET /api/owner/backups — list authorised database backups (§13 nav).
// ?download=<id> streams the snapshot as a JSON file (export restricted to
// the platform owner; every download is audit-logged).
export async function GET(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const url = new URL(req.url)
    const download = url.searchParams.get('download')
    if (download) {
      const backup = await db.backup.findUnique({ where: { id: download } })
      if (!backup) return NextResponse.json({ error: 'backup not found' }, { status: 404 })
      await logAudit(
        g.session.user.id,
        'owner-backup',
        `backup ${download} downloaded`
      )
      return new NextResponse(backup.data, {
        headers: {
          'content-type': 'application/json',
          'content-disposition': `attachment; filename="campusride-backup-${backup.id}.json"`,
        },
      })
    }
    const backups = await db.backup.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, createdById: true, sizeBytes: true, counts: true, createdAt: true },
    })
    const users = await db.user.findMany({ select: { id: true, name: true } })
    const nameById = new Map(users.map((u) => [u.id, u.name]))
    return NextResponse.json({
      backups: backups.map((b) => ({
        id: b.id,
        createdByName: nameById.get(b.createdById) ?? 'Unknown',
        sizeBytes: b.sizeBytes,
        counts: JSON.parse(b.counts) as Record<string, number>,
        createdAt: b.createdAt.getTime(),
      })),
    })
  } catch {
    return NextResponse.json({ error: 'backups failed' }, { status: 500 })
  }
}

// POST /api/owner/backups — authorised backup & recovery (§1/§13):
//   action=create — snapshot the operational tables now.
//   action=restore {id, confirm: 'RESTORE'} — RESTRICTED destructive
//         operation: replaces the operational tables with the snapshot.
//         Requires step-up authorisation AND the typed confirmation
//         phrase. The acting owner's account row is always preserved so a
//         restore can never lock the platform owner out. AuditLog and
//         existing backups are never touched.
//   action=delete {id} — remove a stored snapshot.
export async function POST(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  const up = await stepUpGuard(req, g.session)
  if (up) return up
  try {
    const b = await req.json()
    const action = String(b.action ?? '')

    if (action === 'create') {
      const snapshot = await takeSnapshot()
      const data = JSON.stringify(snapshot)
      const counts: Record<string, number> = {}
      for (const t of SNAPSHOT_TABLES) counts[t] = snapshot.tables[t].length
      const backup = await db.backup.create({
        data: {
          createdById: g.session.user.id,
          sizeBytes: Buffer.byteLength(data),
          counts: JSON.stringify(counts),
          data,
        },
      })
      await logAudit(
        g.session.user.id,
        'owner-backup',
        `backup ${backup.id} created (${Object.values(counts).reduce((a, c) => a + c, 0)} rows)`
      )
      return NextResponse.json({ ok: true, id: backup.id })
    }

    if (action === 'restore') {
      if (String(b.confirm ?? '') !== 'RESTORE') {
        return NextResponse.json(
          { error: 'type RESTORE to confirm — this replaces current operational data' },
          { status: 400 }
        )
      }
      const id = String(b.id ?? '')
      const backup = await db.backup.findUnique({ where: { id } })
      if (!backup) return NextResponse.json({ error: 'backup not found' }, { status: 404 })
      const snapshot = JSON.parse(backup.data) as Snapshot
      const owner = g.session.user

      await db.$transaction(async (tx) => {
        // Replace operational tables (order avoids dependency churn; SQLite
        // here enforces no cross-table foreign keys on these rows).
        await tx.pushLog.deleteMany()
        await tx.pushSubscription.deleteMany()
        await tx.setting.deleteMany()
        await tx.ledgerEntry.deleteMany()
        await tx.settlement.deleteMany()
        await tx.payment.deleteMany()
        await tx.offer.deleteMany()
        await tx.passenger.deleteMany()
        await tx.ride.deleteMany()
        await tx.landmark.deleteMany()
        await tx.driver.deleteMany()
        await tx.user.deleteMany()

        for (const t of SNAPSHOT_TABLES) {
          const rows = (snapshot.tables[t] ?? []) as Record<string, unknown>[]
          if (!rows.length) continue
          // @ts-expect-error dynamic model access per snapshot table
          await tx[t].createMany({ data: rows.map(reviveDates) })
        }

        // The acting owner's account must always survive a restore.
        const stillThere = await tx.user.findUnique({ where: { id: owner.id } })
        if (!stillThere) {
          await tx.user.create({
            data: {
              id: owner.id,
              name: owner.name,
              pinHash: owner.pinHash,
              isAdmin: owner.isAdmin,
              isOwner: true,
              ...(owner.matricNo ? { matricNo: owner.matricNo } : {}),
            },
          })
        } else if (!stillThere.isOwner) {
          await tx.user.update({ where: { id: owner.id }, data: { isOwner: true } })
        }
      })
      await logAudit(
        g.session.user.id,
        'owner-restore',
        `database RESTORED from backup ${id} (${Object.keys(snapshot.tables).length} tables)`
      )
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const id = String(b.id ?? '')
      const backup = await db.backup.findUnique({ where: { id } })
      if (!backup) return NextResponse.json({ error: 'backup not found' }, { status: 404 })
      await db.backup.delete({ where: { id } })
      await logAudit(g.session.user.id, 'owner-backup', `backup ${id} deleted`)
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'unknown action' }, { status: 400 })
  } catch {
    return NextResponse.json({ error: 'backup operation failed' }, { status: 500 })
  }
}
