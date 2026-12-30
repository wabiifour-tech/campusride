import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import { getGatewayConfig } from '@/lib/rundrive/notify'

// GET /api/admin/notifications/config — provider configuration.
// ADMIN ONLY. Reports the operational settings and whether each provider's
// key is PRESENT — never the key itself. API keys only ever live in server
// env secrets; this endpoint just shows on/off.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  const cfg = await getGatewayConfig()
  return NextResponse.json({
    mode: cfg.mode, // dry-run | live
    fromEmail: cfg.fromEmail,
    smsSender: cfg.smsSender,
    retries: cfg.retries,
    ratePerHour: cfg.ratePerHour,
    providers: {
      resend: {
        configured: !!process.env.RESEND_API_KEY,
        active: cfg.emailReady,
        webhookConfigured: !!process.env.RESEND_WEBHOOK_SECRET,
      },
      termii: {
        configured: !!process.env.TERMII_API_KEY,
        active: cfg.smsReady,
        webhookConfigured: !!process.env.TERMII_WEBHOOK_SECRET,
      },
    },
  })
}

// PUT /api/admin/notifications/config — update operational settings.
// ADMIN ONLY. Keys are deliberately NOT settable here: they can only be
// installed as server-side env secrets by the deployment operator.
export async function PUT(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const b = await req.json()
    await db.notificationConfig.upsert({
      where: { id: 'main' },
      create: { id: 'main' },
      update: {},
    })
    const data: {
      mode?: string
      fromEmail?: string
      smsSender?: string
      retries?: number
      ratePerHour?: number
    } = {}
    if (b.mode === 'dry-run' || b.mode === 'live') {
      // Going live requires the provider keys to actually be installed —
      // the switch is refused otherwise, so nothing can ever silently send.
      if (b.mode === 'live' && !process.env.RESEND_API_KEY && !process.env.TERMII_API_KEY) {
        return NextResponse.json(
          { error: 'Cannot go live: install RESEND_API_KEY / TERMII_API_KEY as server secrets first' },
          { status: 400 }
        )
      }
      data.mode = b.mode
    }
    if (typeof b.fromEmail === 'string') {
      const v = b.fromEmail.trim().slice(0, 120)
      if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.replace(/^.*</, '').replace(/>$/, ''))) {
        return NextResponse.json({ error: 'from email looks invalid' }, { status: 400 })
      }
      if (v) data.fromEmail = v
    }
    if (typeof b.smsSender === 'string' && b.smsSender.trim()) {
      data.smsSender = b.smsSender.trim().slice(0, 30)
    }
    if (typeof b.retries === 'number') data.retries = Math.max(0, Math.min(5, Math.round(b.retries)))
    if (typeof b.ratePerHour === 'number') {
      data.ratePerHour = Math.max(1, Math.min(60, Math.round(b.ratePerHour)))
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: 'nothing to change' }, { status: 400 })
    }
    const row = await db.notificationConfig.update({ where: { id: 'main' }, data })
    return NextResponse.json({ ok: true, mode: row.mode })
  } catch {
    return NextResponse.json({ error: 'failed to save config' }, { status: 500 })
  }
}
