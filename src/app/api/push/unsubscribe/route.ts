import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'

// POST /api/push/unsubscribe — remove push subscriptions for the signed-in
// account. body: { endpoint? }
//   - with endpoint: remove that one device (ownership-checked)
//   - without endpoint: remove ALL devices for this account
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const b = await req.json().catch(() => ({}))
    const endpoint = String(b?.endpoint ?? '')
    if (endpoint) {
      const sub = await db.pushSubscription.findUnique({ where: { endpoint } })
      // Only the owning account may remove a subscription.
      if (sub && sub.userId !== session.user.id) {
        return NextResponse.json({ error: 'not your subscription' }, { status: 403 })
      }
      if (sub) {
        await db.pushSubscription.delete({ where: { endpoint } })
      }
    } else {
      await db.pushSubscription.deleteMany({ where: { userId: session.user.id } })
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to remove subscription' }, { status: 500 })
  }
}
