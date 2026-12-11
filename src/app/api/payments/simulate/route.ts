import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { emitUpdate } from '@/lib/rundrive/emit'
import { getSession } from '@/lib/rundrive/auth'
import { settlePaymentSuccess } from '@/lib/rundrive/settle'
import { anyGatewayConfigured } from '@/lib/rundrive/gateway'

// POST /api/payments/simulate — gateway-less settlement for servers WITHOUT
// a payment gateway key (development / demo deployments). It stands in for
// the "rider completed the gateway checkout" step and runs the SAME
// server-side settlement as the production webhook: seat re-verification,
// platform fee, driver payout, atomic confirmation.
//
// Security: hard-disabled (501) whenever a gateway key (Paystack OR
// Flutterwave) is configured — production money always flows through the
// real gateway + signed webhook.
export async function POST(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (anyGatewayConfigured()) {
    return NextResponse.json({ error: 'payments are gateway-verified on this server' }, { status: 501 })
  }
  try {
    const { reference } = await req.json()
    const payment = await db.payment.findUnique({ where: { reference: String(reference ?? '') } })
    if (!payment || payment.userId !== session.user.id) {
      return NextResponse.json({ error: 'payment not found' }, { status: 404 })
    }
    const result = await settlePaymentSuccess(payment.reference, {
      gatewayStatus: 'dev-settled',
    })
    if (!result.ok) {
      return NextResponse.json({ error: `payment could not be settled (${result.reason})` }, { status: 409 })
    }
    await emitUpdate()
    return NextResponse.json({ ok: true, full: result.full === true })
  } catch {
    return NextResponse.json({ error: 'failed to settle payment' }, { status: 500 })
  }
}
