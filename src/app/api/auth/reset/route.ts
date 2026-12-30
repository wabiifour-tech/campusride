import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashPin, validPin } from '@/lib/rundrive/auth'
import { verifyOtp, validContact } from '@/lib/rundrive/otp'
import { notifyAsync, sendSecurityNotification } from '@/lib/rundrive/notify'

// POST /api/auth/reset — forgot password.
// Body { name, otp, pin }: the 6-digit code must first have been issued to
// the contact on file (POST /api/auth/otp, purpose 'reset'). On success the
// account's password is replaced with the new one and the code is consumed.
export async function POST(req: NextRequest) {
  try {
    const b = await req.json()
    const name = String(b.name ?? '').trim().slice(0, 40)
    if (!name || name.length < 2) {
      return NextResponse.json({ error: 'Enter your name' }, { status: 400 })
    }
    if (!validPin(b.pin)) {
      return NextResponse.json({ error: 'Enter a new password of at least 4 characters' }, { status: 400 })
    }

    const user = await db.user.findUnique({ where: { name } })
    if (!user) {
      return NextResponse.json({ error: 'No account with that name' }, { status: 404 })
    }
    if (!(await verifyOtp(name, 'reset', b.otp))) {
      return NextResponse.json(
        { error: 'Wrong or expired code — send a new code and try again' },
        { status: 400 }
      )
    }

    await db.user.update({ where: { id: user.id }, data: { pinHash: hashPin(b.pin) } })

    // Account security notification: tell the user (email + SMS, whatever is
    // on file) that their password changed. Fire-and-forget — never blocks
    // the reset response, and a provider outage cannot fail the reset.
    const onFile = validContact(user.contact)
    if (onFile) {
      notifyAsync(
        sendSecurityNotification({
          name: user.name,
          userId: user.id,
          email: onFile.channel === 'email' ? onFile.value : null,
          phone: onFile.channel === 'phone' ? onFile.value : null,
          event: 'password_changed',
        })
      )
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Could not reset the password' }, { status: 500 })
  }
}
