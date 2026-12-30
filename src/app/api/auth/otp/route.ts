import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { issueOtp, validContact } from '@/lib/rundrive/otp'
import { getGatewayConfig, sendOTP } from '@/lib/rundrive/notify'

// Deliver the code through the centralized notification gateway
// (Resend email / Termii SMS). In dry-run mode there is no provider, so the
// code is also returned in the response for the demo UI; in live mode the
// response carries no code at all.
async function deliverOtp(name: string, contact: string, code: string) {
  const cfg = await getGatewayConfig()
  const result = await sendOTP({ name, contact, code, purpose: 'reset' })
  const live = (cfg.emailReady || cfg.smsReady) && result.status === 'sent'
  return { live, result }
}

// POST /api/auth/otp — send a PASSWORD RESET code (forgot password).
//   { name } — the code goes to the contact ALREADY on file for that
//   account (a fresh contact cannot be added this way, so nobody can reset
//   somebody else's password by entering their own).
//
// This endpoint no longer issues registration/verification codes: creating
// an account requires no email or SMS verification.
//
// Codes are delivered by the centralized notification gateway (Resend
// email / Termii SMS). While the gateway is in dry-run mode (no provider
// keys configured) the code is also returned in the response so the demo
// UI can display it; once LIVE delivery is enabled the code is only ever in
// the email/SMS and never in the response.
export async function POST(req: NextRequest) {
  try {
    const b = await req.json()
    const name = String(b.name ?? '').trim().slice(0, 40)

    if (!name || name.length < 2) {
      return NextResponse.json({ error: 'Enter your name (at least 2 characters)' }, { status: 400 })
    }

    // Forgot password: send the code to the contact on file.
    const user = await db.user.findUnique({ where: { name } })
    if (!user) {
      return NextResponse.json(
        { error: 'No account with that name yet — create one instead' },
        { status: 404 }
      )
    }
    const onFile = validContact(user.contact)
    if (!onFile) {
      return NextResponse.json(
        { error: 'This account has no email or phone on file — contact the transport office' },
        { status: 400 }
      )
    }
    const code = await issueOtp(name, onFile.value, 'reset')
    const { live } = await deliverOtp(name, onFile.value, code)
    return NextResponse.json({ ok: true, channel: onFile.channel, ...(live ? {} : { devCode: code }) })
  } catch {
    return NextResponse.json({ error: 'Could not send the code' }, { status: 500 })
  }
}
