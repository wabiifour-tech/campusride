import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/rundrive/auth'
import { sendNotification } from '@/lib/rundrive/notify'
import { validContact } from '@/lib/rundrive/otp'
import { logAudit } from '@/lib/rundrive/records'

// POST /api/admin/notifications/test — send one test message through the
// gateway to verify the pipeline end to end. ADMIN ONLY.
//   { channel: 'email' | 'sms', to: <email or phone> }
// In dry-run mode the send is simulated (status 'sent', reason notes the
// simulation); in live mode a real message goes out through the provider.
// The response never contains provider keys — only the send outcome.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const b = await req.json()
    const channel = b.channel === 'sms' ? 'sms' : b.channel === 'email' ? 'email' : ''
    if (!channel) {
      return NextResponse.json({ error: 'channel must be email or sms' }, { status: 400 })
    }
    const contact = validContact(b.to)
    if (!contact) {
      return NextResponse.json(
        { error: `enter a valid ${channel === 'email' ? 'email address' : 'phone number'}` },
        { status: 400 }
      )
    }
    if ((channel === 'email') !== (contact.channel === 'email')) {
      return NextResponse.json(
        {
          error: `that contact is not a ${
            channel === 'email' ? 'email address' : 'phone number'
          }`,
        },
        { status: 400 }
      )
    }

    const result = await sendNotification({
      templateKey: channel === 'email' ? 'test_email' : 'test_sms',
      to: contact.value,
      userId: session.user.id,
      vars: { name: session.user.name },
      meta: { test: true, by: session.user.id },
    })
    await logAudit(
      session.user.id,
      'admin-notification-test',
      `${channel} → ${contact.value}: ${result.status}`
    )
    if (result.status !== 'sent') {
      return NextResponse.json(
        { ok: false, status: result.status, reason: result.reason ?? 'send did not go through' },
        { status: 409 }
      )
    }
    return NextResponse.json({ ok: true, status: result.status, reason: result.reason })
  } catch {
    return NextResponse.json({ error: 'test send failed' }, { status: 500 })
  }
}
