import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'

// POST /api/webhooks/resend — delivery status updates from Resend.
//
// SECURITY: every request is verified against the Svix signature Resend
// signs with the webhook secret (RESEND_WEBHOOK_SECRET). Unsigned or badly
// signed requests are rejected with 401 BEFORE anything is read from the
// body, so nobody can forge delivery updates.
//
// A confirmed delivery (email.delivered event) flips the matching
// NotificationLog row from 'sent' to 'delivered'; a bounce/complaint marks
// it failed with the provider's reason.

function verifyResendSignature(
  secret: string,
  body: string,
  headers: Headers
): boolean {
  const id = headers.get('svix-id')
  const timestamp = headers.get('svix-timestamp')
  const signature = headers.get('svix-signed')
  if (!id || !timestamp || !signature) return false
  // reject stale requests (older than 5 minutes) — replay protection
  const age = Math.abs(Date.now() / 1000 - Number(timestamp))
  if (!Number.isFinite(age) || age > 300) return false
  const expected = createHmac('sha256', secret).update(`${id}.${timestamp}.${body}`).digest('base64')
  const got = signature.split(' ').find((s) => s.startsWith('v1,') || s.startsWith('v1=')) ?? ''
  const a = Buffer.from(got.replace(/^v1[=,]/, ''))
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function POST(req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'webhook not configured' }, { status: 404 })
  }
  const raw = await req.text()
  if (!verifyResendSignature(secret, raw, req.headers)) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
  }
  try {
    const event = JSON.parse(raw) as {
      type?: string
      data?: { email_id?: string; message_id?: string; subject?: string }
    }
    const providerRef = event.data?.email_id ?? event.data?.message_id
    if (!providerRef) return NextResponse.json({ ok: true, ignored: true })
    if (event.type === 'email.delivered') {
      await db.notificationLog.updateMany({
        // include dry-run refs so the admin dashboard's delivery tracking also
        // works while the gateway is simulating
        where: { provider: { in: ['resend', 'dry-run'] }, providerRef },
        data: { status: 'delivered' },
      })
    } else if (event.type === 'email.bounced' || event.type === 'email.complained') {
      await db.notificationLog.updateMany({
        where: { provider: { in: ['resend', 'dry-run'] }, providerRef },
        data: { status: 'failed', error: event.type },
      })
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'bad payload' }, { status: 400 })
  }
}
