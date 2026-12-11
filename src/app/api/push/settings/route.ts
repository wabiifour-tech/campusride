import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession } from '@/lib/rundrive/auth'

// GET /api/push/settings — this account's notification preferences and the
// number of devices currently subscribed.
// PUT /api/push/settings — update the toggles. Identity from the session.
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  const user = await db.user.findUnique({ where: { id: session.user.id } })
  if (!user) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  const devices = await db.pushSubscription.count({ where: { userId: user.id } })
  return NextResponse.json(
    {
      pushRequests: user.pushRequests,
      pushAcceptance: user.pushAcceptance,
      pushSound: user.pushSound,
      pushVibrate: user.pushVibrate,
      devices,
    },
    { headers: { 'cache-control': 'no-store' } }
  )
}

export async function PUT(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const b = await req.json()
    const data: Record<string, boolean> = {}
    for (const k of ['pushRequests', 'pushAcceptance', 'pushSound', 'pushVibrate'] as const) {
      if (typeof b[k] === 'boolean') data[k] = b[k]
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: 'nothing to update' }, { status: 400 })
    }
    await db.user.update({ where: { id: session.user.id }, data })
    return NextResponse.json({ ok: true, ...data })
  } catch {
    return NextResponse.json({ error: 'failed to save settings' }, { status: 500 })
  }
}
