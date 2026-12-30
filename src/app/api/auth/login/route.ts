import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  createSessionToken,
  sessionCookie,
  validPin,
  verifyPin,
  hashPin,
  normalizeMatric,
  validMatricFormat,
  MATRIC_EXAMPLE,
} from '@/lib/rundrive/auth'
import { randomBytes } from 'crypto'

// POST /api/auth/login — signup + sign-in.
//
// RIDER accounts (role: 'rider'):
//   signup — full name + MATRICULATION NUMBER + PIN. The matriculation
//            number is mandatory, normalized (trim/upper) and UNIQUE: two
//            rider accounts can never share one. It is stored on the user
//            record and used as the sign-in handle — never as the user id
//            (identity remains the server-signed session token).
//   signin — matriculation number + PIN. The account is looked up by the
//            normalized matriculation number; the name is not needed.
//            Legacy rider accounts from before matriculation numbers
//            existed may still sign in by name + PIN and add their
//            matriculation number afterwards (/api/auth/matric).
//
// DRIVER accounts (role: 'driver'): name + PIN, exactly as before. A
//   matriculation number is rejected here so the driver registration page
//   can never create a rider account.
//
// TRANSPORT STAFF (role: 'staff'): name, password, plus their staff ID
//   number, which must match the campus format RUN/DRIVE/1234. A valid
//   staff ID makes the account an administrator; existing accounts that
//   present one are promoted.
//
// The `role` field from the client is INTENT ONLY (it shapes validation of
// the request); actual permissions are never taken from it — admin rights
// come exclusively from the staff-ID check / isAdmin column and driver
// rights from a Driver profile row.
//
// (no mode: legacy auto behaviour — sign in if the name exists (PIN must
//  match), otherwise create the account. Kept for old clients.)
//
// Identity is a signed session token: set as an httpOnly cookie AND
// returned in the body so clients in cookie-blocked contexts (embedded
// iframes) can send it as a bearer header. Either way the token is
// server-signed and cannot be forged.
export async function POST(req: NextRequest) {
  try {
    const b = await req.json()
    const name = String(b.name ?? '').trim().slice(0, 40)
    const mode = b.mode === 'signup' || b.mode === 'signin' ? b.mode : null
    const staffId = typeof b.staffId === 'string' ? b.staffId.trim().toUpperCase() : ''
    const role =
      b.role === 'rider' || b.role === 'driver' || b.role === 'staff' ? b.role : null
    const matricNo = normalizeMatric(b.matricNo)

    // ---- role-intent validation (request shape only, never permissions) ----
    if (role === 'rider' && staffId) {
      return NextResponse.json(
        { error: 'Transport staff IDs are only used on the transport staff form' },
        { status: 400 }
      )
    }
    if ((role === 'driver' || role === 'staff') && matricNo) {
      return NextResponse.json(
        { error: 'Matriculation numbers are only used on the rider form' },
        { status: 400 }
      )
    }
    // A rider account REQUIRES a matriculation number (backend-enforced,
    // not just the frontend form).
    if (role === 'rider' && mode === 'signup' && !matricNo) {
      return NextResponse.json(
        { error: 'Enter your matriculation number' },
        { status: 400 }
      )
    }
    // New rider registrations must use the campus format
    // RUN/<department>/<year>/<serial> — e.g. RUN/ACC/23/12345 — but the
    // segments are flexible (2-6 letter department, 2- or 4-digit year,
    // serials with letters, extra PG segments). Sign-in with an already
    // registered number stays format-agnostic (grandfathered accounts).
    if (role === 'rider' && mode === 'signup' && matricNo && !validMatricFormat(matricNo)) {
      return NextResponse.json(
        {
          error:
            `Matriculation number must start with RUN/ followed by your department, ` +
            `year and serial — like ${MATRIC_EXAMPLE} or RUN/CSC/2023/00123`,
        },
        { status: 400 }
      )
    }

    // ---- rider sign-in: look the account up by matriculation number ----
    if (matricNo && (!mode || mode === 'signin')) {
      if (!validPin(b.pin)) {
        return NextResponse.json({ error: 'Enter a PIN of at least 4 characters' }, { status: 400 })
      }
      const user = await db.user.findUnique({ where: { matricNo } })
      if (!user) {
        return NextResponse.json(
          { error: 'No account with that matriculation number yet — create one instead' },
          { status: 404 }
        )
      }
      if (user.pinHash && !verifyPin(b.pin, user.pinHash)) {
        return NextResponse.json(
          { error: 'Wrong PIN for that matriculation number' },
          { status: 401 }
        )
      }
      // Legacy rider account from before PINs existed: adopt this PIN.
      if (!user.pinHash) {
        await db.user.update({ where: { id: user.id }, data: { pinHash: hashPin(b.pin) } })
      }
      const token = createSessionToken(user.id)
      const res = NextResponse.json({ ok: true, token, isAdmin: user.isAdmin })
      res.cookies.set(sessionCookie(token))
      return res
    }

    if (!name || name.length < 2) {
      return NextResponse.json({ error: 'Enter your name (at least 2 characters)' }, { status: 400 })
    }
    if (!validPin(b.pin)) {
      return NextResponse.json({ error: 'Enter a PIN of at least 4 characters' }, { status: 400 })
    }

    // Transport staff register with their campus staff ID. The format
    // RUN/DRIVE/1234 is what makes the account an administrator.
    let isAdmin = false
    if (staffId) {
      if (!/^RUN\/DRIVE\/\d{3,6}$/.test(staffId)) {
        return NextResponse.json(
          { error: 'Staff ID must look like RUN/DRIVE/1234' },
          { status: 400 }
        )
      }
      isAdmin = true
    }

    const existing = await db.user.findUnique({ where: { name } })
    let user

    if (mode === 'signin' && !existing) {
      return NextResponse.json(
        { error: 'No account with that name yet — create one instead' },
        { status: 404 }
      )
    }
    if (mode === 'signup' && existing) {
      return NextResponse.json(
        { error: 'That name is taken — sign in instead, or pick another name' },
        { status: 409 }
      )
    }

    // Rider signup: the matriculation number must be free. A clear,
    // dedicated error message — never a silent second account.
    if (mode === 'signup' && matricNo) {
      const matricOwner = await db.user.findUnique({ where: { matricNo } })
      if (matricOwner) {
        return NextResponse.json(
          { error: 'That matriculation number is already registered — sign in instead' },
          { status: 409 }
        )
      }
    }

    if (!existing) {
      // First time this identity is used: create the account with this PIN.
      try {
        user = await db.user.create({
          data: {
            id: randomBytes(16).toString('hex'),
            name,
            // Rider accounts carry their matriculation number; drivers and
            // staff sign in by name.
            ...(matricNo ? { matricNo } : {}),
            pinHash: hashPin(b.pin),
            isAdmin,
          },
        })
      } catch (e) {
        // Race guard: two signups with the same matriculation number (or
        // name) at the same instant — the database UNIQUE constraint is the
        // final authority; turn it into a clear 409.
        if (typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002') {
          return NextResponse.json(
            {
              error: matricNo
                ? 'That matriculation number is already registered — sign in instead'
                : 'That name is taken — sign in instead, or pick another name',
            },
            { status: 409 }
          )
        }
        throw e
      }
    } else {
      if (existing.pinHash && !verifyPin(b.pin, existing.pinHash)) {
        return NextResponse.json({ error: 'Wrong PIN for that name' }, { status: 401 })
      }
      // Legacy account from before PINs existed: adopt this PIN on first login.
      // A valid staff ID promotes an existing account to administrator.
      const data: { pinHash?: string; isAdmin?: boolean } = {}
      if (!existing.pinHash) data.pinHash = hashPin(b.pin)
      if (isAdmin && !existing.isAdmin) data.isAdmin = true
      user = await db.user.update({ where: { id: existing.id }, data })
      isAdmin = user.isAdmin
    }

    const token = createSessionToken(user.id)
    const res = NextResponse.json({ ok: true, token, isAdmin })
    res.cookies.set(sessionCookie(token))
    return res
  } catch (e) {
    console.error('[auth] login failed:', e)
    return NextResponse.json(
      { error: 'Login failed: ' + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    )
  }
}
