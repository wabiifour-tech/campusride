import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'
import { maskRecipient } from '@/lib/rundrive/notify'

// GET /api/admin/notifications/otp — recent OTP verification activity for
// audit. ADMIN ONLY. Codes are NEVER included: only who/when/what-for and
// the masked contact. (Codes are single-use and expire in 10 minutes; by the
// time an admin sees this list they are almost certainly consumed anyway —
// but the code value itself is never exposed, period.)
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.user.isAdmin) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  const rows = await db.otpCode.findMany({
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: {
      id: true,
      name: true,
      contact: true,
      purpose: true,
      attempts: true,
      expiresAt: true,
      createdAt: true,
    },
  })
  return NextResponse.json({
    otps: rows.map((r) => ({
      id: r.id,
      name: r.name,
      contact: maskRecipient(r.contact),
      purpose: r.purpose,
      attempts: r.attempts,
      expired: r.expiresAt.getTime() < Date.now(),
      at: r.createdAt.getTime(),
    })),
  })
}
