// Shared backend guards for every Owner & Developer Console route.
//
// RBAC is enforced HERE, server-side, on every request (§7): the role is
// read from the authenticated session's database record — never from a
// client-supplied field. School administrators (isAdmin) are deliberately
// NOT accepted: owner rights come exclusively from the owner-code claim
// flow.
import { NextRequest, NextResponse } from 'next/server'
import { getSession, verifyStepUpToken, STEPUP_HEADER, type Session } from './auth'

export type Guard = { session: Session; denied?: undefined } | { denied: NextResponse }

export async function ownerGuard(): Promise<Guard> {
  const session = await getSession()
  if (!session) {
    return { denied: NextResponse.json({ error: 'sign in first' }, { status: 401 }) }
  }
  if (!session.user.isOwner) {
    return { denied: NextResponse.json({ error: 'owner access required' }, { status: 403 }) }
  }
  return { session }
}

// Sensitive operations (§7) additionally require the short-lived step-up
// token from POST /api/owner/verify — proof of the account PIN fresh
// within the last 10 minutes, held only in page memory on the client.
export async function stepUpGuard(
  req: NextRequest,
  session: Session
): Promise<NextResponse | null> {
  if (!verifyStepUpToken(req.headers.get(STEPUP_HEADER), session.user.id)) {
    return NextResponse.json(
      { error: 're-authorisation required — verify your PIN first', stepUpRequired: true },
      { status: 403 }
    )
  }
  return null
}
