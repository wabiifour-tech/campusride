import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import { DEFAULT_TEMPLATES } from '@/lib/rundrive/notify'

// GET /api/admin/notifications/templates — every template: the built-in
// default merged with any admin overrides stored in the DB. ADMIN ONLY.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  const rows = await db.notificationTemplate.findMany()
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const templates = DEFAULT_TEMPLATES.map((t) => {
    const row = byKey.get(t.key)
    return {
      key: t.key,
      channel: row?.channel ?? t.channel,
      subject: row?.subject ?? t.subject,
      body: row?.body ?? t.body,
      purpose: t.purpose,
      enabled: row?.enabled ?? true,
      redacted: row?.redacted ?? t.redacted ?? false,
      customized: !!row,
    }
  })
  return NextResponse.json({ templates })
}

// PUT /api/admin/notifications/templates — upsert one template override.
// ADMIN ONLY. Body: { key, subject?, body?, enabled? }
export async function PUT(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const b = await req.json()
    const key = String(b.key ?? '')
    const def = DEFAULT_TEMPLATES.find((t) => t.key === key)
    if (!def) {
      return NextResponse.json({ error: 'unknown template key' }, { status: 404 })
    }
    const subject = String(b.subject ?? def.subject).slice(0, 200)
    const body = String(b.body ?? def.body).slice(0, 2000)
    if (!body.trim()) {
      return NextResponse.json({ error: 'template body cannot be empty' }, { status: 400 })
    }
    // {{placeholders}} must survive — strip the vars list from admin typos.
    const allowed = new Set(['name', 'code', 'from', 'to', 'fare', 'price', 'driver', 'rider', 'vehicle', 'plate'])
    const used = [...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1])
    const unknown = used.filter((v) => !allowed.has(v))
    if (unknown.length) {
      return NextResponse.json(
        { error: `unknown placeholder(s): ${unknown.join(', ')}` },
        { status: 400 }
      )
    }
    const enabled = typeof b.enabled === 'boolean' ? b.enabled : true
    await db.notificationTemplate.upsert({
      where: { key },
      create: {
        key,
        channel: def.channel,
        subject,
        body,
        enabled,
        redacted: def.redacted ?? false,
      },
      update: { subject, body, enabled },
    })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to save template' }, { status: 500 })
  }
}
