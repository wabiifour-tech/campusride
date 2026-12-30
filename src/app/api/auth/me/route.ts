import { NextResponse } from 'next/server'
import { getSession } from '@/lib/rundrive/auth'

// GET /api/auth/me — the current session (or 401).
export async function GET() {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'not signed in' }, { status: 401 })
  return NextResponse.json({
    id: session.user.id,
    name: session.user.name,
    isAdmin: session.user.isAdmin,
    isOwner: session.user.isOwner,
    hasMatric: !!session.user.matricNo,
    contact: session.user.contact,
  })
}
