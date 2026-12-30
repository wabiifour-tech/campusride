import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'

// POST /api/webhooks/termii — SMS delivery reports from Termii (Delivery
// Report callback configured in the Termii dashboard, pointing here with
// the secret: /api/webhooks/termii?secret=TERMII_WEBHOOK_SECRET).
//
// SECURITY: Termii does not sign callbacks, so this endpoint requires the
// secret to arrive as the `secret` query param (or x-webhook-secret header)
// matching TERMII_WEBHOOK_SECRET. Requests without the exact secret are
// rejected with 401 before anything is read from the body.

function authorized(req: NextRequest): boolean {
  const secret = process.env.TERMII_WEBHOOK_SECRET
  if (!secret) return false
  const got =
    req.nextUrl.searchParams.get('secret') ?? req.headers.get('x-webhook-secret') ?? ''
  if (!got) return false
  const a = Buffer.from(got)
  const b = Buffer.from(secret)
  return a.length === b.length && timingSafeEqual(a, b)
}

// Termii delivery reports carry the message id and a status; statuses are
// mapped onto the log's delivery state.
const DELIVERED = new Set(['delivered', 'Delivered', 'DELIVERED'])
const FAILED = new Set(['rejected', 'failed', 'undelivered', 'Rejected', 'Failed'])

export async function POST(req: NextRequest) {
  if (!process.env.TERMII_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'webhook not configured' }, { status: 404 })
  }
  if (!authorized(req)) {
    return NextResponse.json({ error: 'invalid secret' }, { status: 401 })
  }
  try {
    const b = (await req.json()) as {
      messageId?: string
      message_id?: string
      id?: string
      status?: string
      // some Termii reports wrap in a `data` object
      data?: { messageId?: string; status?: string }
    }
    const ref = b.messageId ?? b.message_id ?? b.id ?? b.data?.messageId
    const status = (b.status ?? b.data?.status ?? '').toString()
    if (!ref) return NextResponse.json({ ok: true, ignored: true })
    if (DELIVERED.has(status)) {
      await db.notificationLog.updateMany({
        // include dry-run refs so delivery tracking also works in demo mode
        where: { provider: { in: ['termii', 'dry-run'] }, providerRef: ref },
        data: { status: 'delivered' },
      })
    } else if (FAILED.has(status)) {
      await db.notificationLog.updateMany({
        where: { provider: { in: ['termii', 'dry-run'] }, providerRef: ref },
        data: { status: 'failed', error: status },
      })
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'bad payload' }, { status: 400 })
  }
}
