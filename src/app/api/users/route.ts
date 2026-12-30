import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { validContact } from '@/lib/rundrive/otp'

// POST /api/users — profile endpoint for the signed-in account.
//   { id, name }            — ensure the account row exists / rename it
//   { contact }             — set (or clear) the email/phone contact channel
//
// The contact is where account-security messages and trip notifications go.
// It is validated server-side (email or 10-15 digit phone) — anything that
// is neither is rejected. Riders set it from the Notifications panel; it is
// also the destination of the forgot-password OTP.
export async function POST(req: NextRequest) {
  try {
    const session = await getSession()
    if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })

    const body = await req.json()
    const id = typeof body.id === 'string' ? body.id : session.user.id
    if (!id || id.length > 64) {
      return NextResponse.json({ error: 'invalid id' }, { status: 400 })
    }
    // Only your own account, ever — the id from the session is authoritative.
    if (id !== session.user.id) {
      return NextResponse.json({ error: 'you can only edit your own profile' }, { status: 403 })
    }
    const clean = String(body.name ?? session.user.name).trim().slice(0, 40) || 'Student'

    // Contact (optional): empty string CLEARS it, anything else must be a
    // valid email address or phone number.
    let contact: string | null | undefined
    if (body.contact !== undefined) {
      if (body.contact === '' || body.contact === null) {
        contact = null
      } else {
        const parsed = validContact(body.contact)
        if (!parsed) {
          return NextResponse.json(
            { error: 'contact must be a valid email address or phone number' },
            { status: 400 }
          )
        }
        contact = parsed.value
      }
    }

    await db.user.upsert({
      where: { id },
      create: { id, name: clean, ...(contact !== undefined ? { contact } : {}) },
      update: {
        name: clean,
        ...(contact !== undefined ? { contact } : {}),
      },
    })
    await emitUpdate()
    return NextResponse.json({ ok: true, ...(contact !== undefined ? { contact } : {}) })
  } catch {
    return NextResponse.json({ error: 'failed to save user' }, { status: 500 })
  }
}
