import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { settlePaymentSuccess } from '@/lib/rundrive/settle'

// POST /api/payments/webhook — Paystack webhook receiver.
//
// 1. The raw body is signed with HMAC-SHA512 using the server-side secret;
//    an invalid or missing signature is rejected before anything else.
// 2. Even for a signed webhook, the transaction is re-verified against
//    Paystack's verify endpoint; amount, currency, reference, ride and user
//    must all match before the payment is marked successful.
export async function POST(req: NextRequest) {
  const secret = process.env.PAYSTACK_SECRET_KEY
  if (!secret) {
    return NextResponse.json({ error: 'payments not configured' }, { status: 501 })
  }
  try {
    const raw = await req.text()
    const signature = req.headers.get('x-paystack-signature') ?? ''
    const expected = createHmac('sha512', secret).update(raw).digest('hex')
    const a = Buffer.from(signature)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
    }

    const event = JSON.parse(raw)
    if (event.event !== 'charge.success') {
      return NextResponse.json({ ok: true, ignored: true })
    }
    const reference = String(event.data?.reference ?? '')

    const payment = await db.payment.findUnique({ where: { reference } })
    if (!payment) return NextResponse.json({ ok: true, ignored: true })
    if (payment.status === 'success') return NextResponse.json({ ok: true, duplicate: true })

    // Server-side verification — never trust the webhook payload alone.
    const verifyRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { authorization: `Bearer ${secret}` } }
    )
    const verify = await verifyRes.json()
    const tx = verify?.data
    const amountMatches = tx?.amount === payment.amount * 100
    const currencyMatches = tx?.currency === 'NGN'
    const success = verifyRes.ok && tx?.status === 'success' && amountMatches && currencyMatches
    const metaMatches =
      tx?.metadata?.rideId === payment.rideId &&
      tx?.metadata?.userId === payment.userId &&
      (payment.passengerId ? tx?.metadata?.passengerId === payment.passengerId : true)

    // Seat / charter payments settle through the shared transaction path
    // (atomic seat confirmation + fee bookkeeping) — only after the
    // verification above succeeded.
    if (payment.passengerId) {
      if (success && metaMatches) {
        const processingFee =
          tx?.fees != null && Number.isFinite(Number(tx.fees))
            ? Math.round(Number(tx.fees) / 100)
            : 0
        const result = await settlePaymentSuccess(reference, {
          processingFee,
          gatewayStatus: 'paystack-verified',
        })
        return NextResponse.json({ ok: true, recorded: result.ok, reason: result.reason })
      }
      await db.payment.update({
        where: { reference },
        data: { status: 'failed', gatewayStatus: 'verification-mismatch' },
      })
      await emitUpdate()
      return NextResponse.json({ ok: true, recorded: false })
    }

    // Legacy ride-level payments (pre-dating seat bookings).
    if (success && metaMatches) {
      await db.payment.update({
        where: { reference },
        data: { status: 'success', gatewayStatus: String(tx.status) },
      })
    } else {
      await db.payment.update({
        where: { reference },
        data: { status: 'failed', gatewayStatus: 'verification-mismatch' },
      })
    }
    await emitUpdate()
    return NextResponse.json({ ok: true, recorded: success && metaMatches })
  } catch {
    return NextResponse.json({ error: 'webhook error' }, { status: 500 })
  }
}
