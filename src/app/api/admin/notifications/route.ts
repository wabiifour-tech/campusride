import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import type { Prisma } from '@prisma/client'

// GET /api/admin/notifications — message history with search and filtering.
// ADMIN ONLY. Query params:
//   q          — search recipient / templateKey / purpose / subject
//   channel    — email | sms
//   status     — sent | delivered | failed | skipped | duplicate | rate_limited
//   templateKey— exact template
//   page       — 1-based page (default 1)
//   pageSize   — 10..100 (default 25)
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const sp = req.nextUrl.searchParams
    const q = (sp.get('q') ?? '').trim().slice(0, 80)
    const channel = sp.get('channel') === 'email' || sp.get('channel') === 'sms' ? sp.get('channel')! : undefined
    const status = sp.get('status') || undefined
    const templateKey = sp.get('templateKey') || undefined
    const page = Math.max(1, Math.min(9999, Number(sp.get('page')) || 1))
    const pageSize = Math.max(10, Math.min(100, Number(sp.get('pageSize')) || 25))

    const where: Prisma.NotificationLogWhereInput = {}
    if (channel) where.channel = channel
    if (status) where.status = status
    if (templateKey) where.templateKey = templateKey
    if (q) {
      where.OR = [
        { recipient: { contains: q } },
        { templateKey: { contains: q } },
        { purpose: { contains: q } },
        { subject: { contains: q } },
        { providerRef: { contains: q } },
      ]
    }

    const [total, logs] = await Promise.all([
      db.notificationLog.count({ where }),
      db.notificationLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ])
    return NextResponse.json({
      total,
      page,
      pageSize,
      logs: logs.map((l) => ({
        id: l.id,
        channel: l.channel,
        recipient: l.recipient,
        templateKey: l.templateKey,
        purpose: l.purpose,
        status: l.status,
        provider: l.provider,
        providerRef: l.providerRef,
        error: l.error,
        subject: l.subject,
        meta: l.meta,
        at: l.createdAt.getTime(),
      })),
    })
  } catch {
    return NextResponse.json({ error: 'failed to load history' }, { status: 500 })
  }
}
