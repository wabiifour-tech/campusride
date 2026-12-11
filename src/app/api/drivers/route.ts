import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { VEHICLES } from '@/lib/rundrive/geo'

// POST /api/drivers — register (or update) YOUR OWN driver profile.
// The driver id always comes from the session, never from the body.
// Registration does not grant approval: an administrator must approve the
// driver before they can go online, offer or accept rides.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  try {
    const b = await req.json()
    if (!VEHICLES.includes(b.vehicle)) {
      return NextResponse.json({ error: 'invalid vehicle' }, { status: 400 })
    }
    const cleanPlate = String(b.plate ?? '').trim().slice(0, 16)
    if (!cleanPlate) {
      return NextResponse.json({ error: 'plate required' }, { status: 400 })
    }
    const vehicleModel = String(b.vehicleModel ?? '').trim().slice(0, 60) || null
    const vehicleColour = String(b.vehicleColour ?? '').trim().slice(0, 30) || null
    const bankName = String(b.bankName ?? '').trim().slice(0, 60) || null
    const accountName = String(b.accountName ?? '').trim().slice(0, 60) || null
    const accountNumberRaw = String(b.accountNumber ?? '').replace(/\s+/g, '')
    if (accountNumberRaw && !/^\d{10}$/.test(accountNumberRaw)) {
      return NextResponse.json(
        { error: 'account number must be exactly 10 digits' },
        { status: 400 }
      )
    }
    const accountNumber = accountNumberRaw || null
    const id = session.user.id

    await db.driver.upsert({
      where: { id },
      create: {
        id,
        vehicle: b.vehicle,
        plate: cleanPlate,
        vehicleModel,
        vehicleColour,
        bankName,
        accountNumber,
        accountName,
      },
      update: {
        vehicle: b.vehicle,
        plate: cleanPlate,
        vehicleModel,
        vehicleColour,
        bankName,
        accountNumber,
        accountName,
      },
    })

    await emitUpdate()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to save driver' }, { status: 500 })
  }
}

// PATCH /api/drivers — toggle YOUR OWN online status, or heartbeat.
// Only approved, unsuspended drivers can go online. `approved` and
// `suspended` can only be changed by an administrator (see /api/admin/drivers).
export async function PATCH(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!session.driver) {
    return NextResponse.json({ error: 'register as a driver first' }, { status: 403 })
  }
  try {
    const b = await req.json()

    if (b.isOnline !== undefined) {
      if (b.isOnline) {
        if (!session.driver.approved || session.driver.suspended) {
          return NextResponse.json({ error: 'you are not approved to drive yet' }, { status: 403 })
        }
        await db.driver.update({
          where: { id: session.user.id },
          data: { isOnline: true, lastSeenAt: new Date() },
        })
      } else {
        await db.driver.update({
          where: { id: session.user.id },
          data: { isOnline: false },
        })
      }
    }

    if (b.heartbeat) {
      await db.driver.update({
        where: { id: session.user.id },
        data: { lastSeenAt: new Date() },
      })
    }

    await emitUpdate()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'failed to update driver' }, { status: 500 })
  }
}
