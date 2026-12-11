import { NextRequest, NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { settlePaymentSuccess } from '@/lib/rundrive/settle'
import { verifyPayment, type GatewayVerifyResult } from '@/lib/rundrive/gateway'

// POST /api/payments/webhook — payment webhook receiver for BOTH supported
// Nigerian gateways. The same URL is registered in each dashboard:
//
//   · Paystack    (Dashboard → Settings → API Keys & Webhooks)
//       signs the raw body with HMAC-SHA512(PAYSTACK_SECRET_KEY) and sends
//       the signature in the "x-paystack-signature" header.
//   · Flutterwave (Dashboard → Settings → Webhooks)
//       sends the dashboard-configured secret hash verbatim in the
//       "verif-hash" header (FLUTTERWAVE_SECRET_HASH must equal it).
//
// In both cases: (1) an invalid or missing signature is rejected before
// anything else runs; (2) even for a signed webhook the transaction is
// re-verified against the gateway's own verify endpoint — amount, currency,
// reference, ride and user must all match before the seat is confirmed.
export async function POST(req: NextRequest) {
  const paystackSignature = req.headers.get('x-paystack-signature')
  const flutterwaveHash = req.headers.get('verif-hash')

  try {
    const raw = await req.text()

    if (flutterwaveHash) {
      // ---- Flutterwave -------------------------------------------------
      const secret = process.env.FLUTTERWAVE_SECRET_KEY
      const secretHash = process.env.FLUTTERWAVE_SECRET_HASH
      if (!secret || !secretHash) {
        return NextResponse.json({ error: 'payments not configured' }, { status: 501 })
      }
      const a = Buffer.from(flutterwaveHash)
      const b = Buffer.from(secretHash)
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
      }
      const event = JSON.parse(raw)
      if (event.event !== 'charge.completed') {
        return NextResponse.json({ ok: true, ignored: true })
      }
      const reference = String(event.data?.tx_ref ?? '')
      const payment = await db.payment.findUnique({ where: { reference } })
      if (!payment) return NextResponse.json({ ok: true, ignored: true })
      if (payment.status === 'success') return NextResponse.json({ ok: true, duplicate: true })

      // Server-side verification — never trust the webhook payload alone.
      const result: GatewayVerifyResult = await verifyPayment('flutterwave', {
        reference: payment.reference,
        amount: payment.amount,
        rideId: payment.rideId,
        passengerId: payment.passengerId,
        userId: payment.userId,
        transactionId: event.data?.id,
      })
      return await settleVerified(payment.reference, result)
    }

    if (paystackSignature) {
      // ---- Paystack ----------------------------------------------------
      const secret = process.env.PAYSTACK_SECRET_KEY
      if (!secret) {
        return NextResponse.json({ error: 'payments not configured' }, { status: 501 })
      }
      const expected = createHmac('sha512', secret).update(raw).digest('hex')
      const a = Buffer.from(paystackSignature)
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
      const result: GatewayVerifyResult = await verifyPayment('paystack', {
        reference: payment.reference,
        amount: payment.amount,
        rideId: payment.rideId,
        passengerId: payment.passengerId,
        userId: payment.userId,
      })
      return await settleVerified(payment.reference, result)
    }

    return NextResponse.json({ error: 'invalid signature' }, { status: 401 })
  } catch {
    return NextResponse.json({ error: 'webhook error' }, { status: 500 })
  }
}

// Shared settlement tail for seat/charter payments (atomic seat confirmation
// + fee bookkeeping) and legacy ride-level payments — runs only after the
// gateway verification above succeeded.
async function settleVerified(reference: string, result: GatewayVerifyResult) {
  const payment = await db.payment.findUnique({ where: { reference } })
  if (!payment) return NextResponse.json({ ok: true, ignored: true })
  if (payment.status === 'success') return NextResponse.json({ ok: true, duplicate: true })

  if (payment.passengerId) {
    if (result.success && result.metaMatches) {
      const settled = await settlePaymentSuccess(reference, {
        processingFee: result.processingFee,
        gatewayStatus: result.gatewayStatus,
      })
      return NextResponse.json({ ok: true, recorded: settled.ok, reason: settled.reason })
    }
    await db.payment.update({
      where: { reference },
      data: { status: 'failed', gatewayStatus: 'verification-mismatch' },
    })
    await emitUpdate()
    return NextResponse.json({ ok: true, recorded: false })
  }

  // Legacy ride-level payments (pre-dating seat bookings).
  if (result.success && result.metaMatches) {
    await db.payment.update({
      where: { reference },
      data: { status: 'success', gatewayStatus: result.gatewayStatus },
    })
  } else {
    await db.payment.update({
      where: { reference },
      data: { status: 'failed', gatewayStatus: 'verification-mismatch' },
    })
  }
  await emitUpdate()
  return NextResponse.json({ ok: true, recorded: result.success && result.metaMatches })
}
