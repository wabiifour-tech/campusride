import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getSession, verifyPin, normalizeMatric, validMatricFormat, MATRIC_EXAMPLE } from '@/lib/rundrive/auth'

// POST /api/auth/matric — account-update flow for EXISTING rider accounts
// created before matriculation numbers were introduced (they signed in by
// name + PIN). Once signed in, a rider supplies their matriculation number
// plus their current PIN (re-authentication) and it is attached to their
// existing account — no data is lost, no new account is created, and from
// then on they can sign in with matriculation number + PIN.
//
// Rules enforced server-side:
//   - a signed-in session is required (the matric number is always stored
//     against the SESSION user id, never a client-supplied id);
//   - the current PIN must match (a stolen browser cannot hijack the
//     account's sign-in handle);
//   - the account must not already have a matriculation number (one,
//     chosen once — no silent re-binding to a different student);
//   - driver and transport-staff accounts keep signing in by name, so they
//     are rejected here;
//   - the matriculation number is normalized and must be UNIQUE — the
//     database constraint is the final authority (409 on conflict).
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const b = await req.json()
    const matricNo = normalizeMatric(b.matricNo)
    if (!matricNo) {
      return NextResponse.json({ error: 'Enter your matriculation number' }, { status: 400 })
    }
    // Same campus format as a new registration: RUN/<department>/<year>/<serial>,
    // flexible segments (RUN/CSC/2023/00123 is as valid as RUN/ACC/23/12345).
    if (!validMatricFormat(matricNo)) {
      return NextResponse.json(
        {
          error:
            `Matriculation number must start with RUN/ followed by your department, ` +
            `year and serial — like ${MATRIC_EXAMPLE} or RUN/CSC/2023/00123`,
        },
        { status: 400 }
      )
    }
    if (typeof b.pin !== 'string' || !verifyPin(b.pin, session.user.pinHash)) {
      return NextResponse.json({ error: 'Wrong PIN' }, { status: 401 })
    }
    if (session.user.matricNo) {
      return NextResponse.json(
        { error: 'This account already has a matriculation number' },
        { status: 400 }
      )
    }
    if (session.driver || session.user.isAdmin) {
      return NextResponse.json(
        { error: 'Driver and staff accounts sign in with their name' },
        { status: 400 }
      )
    }
    const taken = await db.user.findUnique({ where: { matricNo } })
    if (taken) {
      return NextResponse.json(
        { error: 'That matriculation number is already registered — sign in instead' },
        { status: 409 }
      )
    }
    try {
      await db.user.update({ where: { id: session.user.id }, data: { matricNo } })
    } catch (e) {
      if (typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002') {
        return NextResponse.json(
          { error: 'That matriculation number is already registered — sign in instead' },
          { status: 409 }
        )
      }
      throw e
    }
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'Could not save the matriculation number' }, { status: 500 })
  }
}
