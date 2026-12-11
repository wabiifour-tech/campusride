import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { ownerGuard, stepUpGuard } from '@/lib/rundrive/owner'
import { logAudit } from '@/lib/rundrive/records'

export const dynamic = 'force-dynamic'

// GET /api/owner/admins — University Administration (§5/§10 nav): the list
// of school administrators and their recent administrative activity.
// School administrators hold ONLY transport oversight (isAdmin); they never
// receive developer privileges, financial ledger access or this console.
export async function GET() {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  try {
    const admins = await db.user.findMany({
      where: { isAdmin: true },
      select: { id: true, name: true, isOwner: true, createdAt: true },
    })
    const audit = await db.auditLog.findMany({
      where: { actorId: { in: admins.map((a) => a.id) } },
      orderBy: { createdAt: 'desc' },
      take: 400,
    })
    const activity: Record<string, number> = {}
    const lastActive: Record<string, number> = {}
    for (const a of audit) {
      activity[a.actorId] = (activity[a.actorId] ?? 0) + 1
      if (!lastActive[a.actorId]) lastActive[a.actorId] = a.createdAt.getTime()
    }
    return NextResponse.json({
      admins: admins.map((a) => ({
        id: a.id,
        name: a.name,
        isOwner: a.isOwner,
        createdAt: a.createdAt.getTime(),
        actions: activity[a.id] ?? 0,
        lastActiveAt: lastActive[a.id] ?? null,
      })),
    })
  } catch {
    return NextResponse.json({ error: 'admins failed' }, { status: 500 })
  }
}

// POST /api/owner/admins — manage university administrator access (§1/§5).
//   action=grant  {name} — promote an EXISTING account to school
//                 administrator. Only the platform owner can do this;
//                 school administrators can never grant anything (and can
//                 certainly not grant themselves developer privileges).
//   action=revoke {userId} — remove school administrator access.
// Both require step-up authorisation; both are audit-logged. Granting or
// revoking isOwner is structurally impossible here — owner rights flow
// exclusively through the server-held owner code (/api/owner/claim).
export async function POST(req: NextRequest) {
  const g = await ownerGuard()
  if (g.denied) return g.denied
  const up = await stepUpGuard(req, g.session)
  if (up) return up
  try {
    const b = await req.json()
    const action = String(b.action ?? '')

    if (action === 'grant') {
      const name = String(b.name ?? '').trim()
      if (name.length < 2) {
        return NextResponse.json({ error: 'enter the account name to promote' }, { status: 400 })
      }
      const user = await db.user.findUnique({ where: { name } })
      if (!user) {
        return NextResponse.json(
          { error: 'no account with that name — they must register first' },
          { status: 404 }
        )
      }
      if (user.isOwner) {
        return NextResponse.json(
          { error: 'owner accounts already hold full console access' },
          { status: 409 }
        )
      }
      if (user.isAdmin) {
        return NextResponse.json({ error: 'that account is already an administrator' }, { status: 409 })
      }
      await db.user.update({ where: { id: user.id }, data: { isAdmin: true } })
      await logAudit(
        g.session.user.id,
        'owner-admin-manage',
        `school administrator access GRANTED to ${name} (${user.id})`
      )
      return NextResponse.json({ ok: true })
    }

    if (action === 'revoke') {
      const userId = String(b.userId ?? '')
      const user = await db.user.findUnique({ where: { id: userId } })
      if (!user) return NextResponse.json({ error: 'account not found' }, { status: 404 })
      if (user.isOwner) {
        return NextResponse.json(
          { error: 'owner access cannot be revoked here (owner-code recovery flow only)' },
          { status: 403 }
        )
      }
      if (!user.isAdmin) {
        return NextResponse.json({ error: 'that account is not an administrator' }, { status: 409 })
      }
      await db.user.update({ where: { id: userId }, data: { isAdmin: false } })
      await logAudit(
        g.session.user.id,
        'owner-admin-manage',
        `school administrator access REVOKED from ${user.name} (${userId})`
      )
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'unknown action' }, { status: 400 })
  } catch {
    return NextResponse.json({ error: 'admin management failed' }, { status: 500 })
  }
}
