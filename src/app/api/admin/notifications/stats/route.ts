import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import { getGatewayConfig } from '@/lib/rundrive/notify'

// GET /api/admin/notifications/stats — usage monitoring for the admin
// dashboard. ADMIN ONLY. Totals, success/failure split, 7-day series and
// per-template usage.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const cfg = await getGatewayConfig()
    const [total, email, sms, delivered, failed, skipped, rateLimited, byTemplate, recent] =
      await Promise.all([
        db.notificationLog.count(),
        db.notificationLog.count({ where: { channel: 'email' } }),
        db.notificationLog.count({ where: { channel: 'sms' } }),
        db.notificationLog.count({ where: { status: 'delivered' } }),
        db.notificationLog.count({ where: { status: 'failed' } }),
        db.notificationLog.count({ where: { status: 'skipped' } }),
        db.notificationLog.count({ where: { status: 'rate_limited' } }),
        db.notificationLog.groupBy({
          by: ['templateKey'],
          _count: { _all: true },
          orderBy: { _count: { templateKey: 'desc' } },
          take: 10,
        }),
        db.notificationLog.findMany({
          // last 7 days, per-day counts per channel
          where: { createdAt: { gte: new Date(Date.now() - 7 * 24 * 3600 * 1000) } },
          select: { channel: true, status: true, createdAt: true },
        }),
      ])

    // Build a 7-day (oldest → newest) per-day email/SMS series.
    const days: { day: string; email: number; sms: number }[] = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date()
      d.setHours(0, 0, 0, 0)
      d.setDate(d.getDate() - i)
      days.push({ day: d.toISOString().slice(0, 10), email: 0, sms: 0 })
    }
    for (const r of recent) {
      const k = new Date(r.createdAt).toISOString().slice(0, 10)
      const day = days.find((x) => x.day === k)
      if (day) day[r.channel === 'email' ? 'email' : 'sms']++
    }

    const sent = total - failed - skipped - rateLimited
    return NextResponse.json({
      mode: cfg.mode,
      emailReady: cfg.emailReady,
      smsReady: cfg.smsReady,
      totals: {
        all: total,
        email,
        sms,
        successful: sent + delivered, // sent (accepted/simulated) + web-hook-confirmed
        failed,
        skipped,
        rateLimited,
      },
      byTemplate: byTemplate.map((t) => ({ templateKey: t.templateKey, count: t._count._all })),
      days,
    })
  } catch {
    return NextResponse.json({ error: 'failed to load stats' }, { status: 500 })
  }
}
