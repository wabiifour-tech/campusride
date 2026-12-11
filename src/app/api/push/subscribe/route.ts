import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'

// POST /api/push/subscribe — store (or refresh) THIS device's push
// subscription for the signed-in account. Identity comes from the session;
// the userId is never taken from the body. Multiple devices per account are
// supported: each device has its own endpoint row. A re-subscribe with a
// changed endpoint/keys updates the existing row (upsert on endpoint).
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const b = await req.json()
    const sub = b?.subscription
    const endpoint = String(sub?.endpoint ?? '')
    const p256dh = String(sub?.keys?.p256dh ?? '')
    const auth = String(sub?.keys?.auth ?? '')
    if (!/^https:\/\/.+/.test(endpoint) || !p256dh || !auth) {
      return NextResponse.json({ error: 'invalid subscription' }, { status: 400 })
    }
    // Guard against malformed rows that could never be delivered to: a real
    // browser subscription always carries a 65-byte P-256 public key and a
    // 16-byte auth secret (base64url-encoded).
    const keyLen = Buffer.from(p256dh, 'base64url').length
    const authLen = Buffer.from(auth, 'base64url').length
    if (keyLen !== 65 || authLen !== 16) {
      return NextResponse.json({ error: 'invalid subscription keys' }, { status: 400 })
    }
    const platform = String(b?.platform ?? '')
      .slice(0, 120)
      .replace(/[^\w\s()./-]/g, '')

    await db.pushSubscription.upsert({
      where: { endpoint },
      create: { userId: session.user.id, endpoint, p256dh, auth, platform: platform || null },
      update: { userId: session.user.id, p256dh, auth, platform: platform || null },
    })

    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to save subscription' }, { status: 500 })
  }
}
