// Payment gateway abstraction — CampusRide ships with TWO Nigerian gateway
// integrations behind one interface: Paystack and Flutterwave. Both follow
// the exact same three-step model, so switching between them is a pure
// environment-variable change ("zero stress, same result"):
//
//   1. initializePayment (server-side)  → hosted checkout URL for the rider
//   2. signed webhook                   → POST /api/payments/webhook
//        · Paystack    : x-paystack-signature = HMAC-SHA512(secret, body)
//        · Flutterwave : verif-hash = FLUTTERWAVE_SECRET_HASH (dashboard-set)
//   3. verifyPayment (server-side)      → the gateway's verify endpoint is
//      re-queried before any seat is confirmed — webhook payloads alone are
//      never trusted.
//
// Gateway selection (environment alone, no code changes):
//   PAYSTACK_SECRET_KEY     sk_live_…      → Paystack active
//   FLUTTERWAVE_SECRET_KEY  FLWSECK-…      → Flutterwave active
//   PAYMENT_GATEWAY         paystack|flutterwave — force one when BOTH keys
//                                           are configured (default: Paystack)
// Neither key → simulate mode (dev settlement endpoint on this server).
export type GatewayName = 'paystack' | 'flutterwave'

export interface GatewayInit {
  reference: string // RD-… reference (Paystack) / tx_ref (Flutterwave)
  amount: number // naira, major units
  email: string
  name: string
  origin?: string // public origin of this deployment (redirect + logo URLs)
  description: string
  metadata: { rideId: string; passengerId: string | null; userId: string }
  // Automatic driver payouts (Flutterwave Subaccounts). When present, the
  // gateway splits the payment at settlement: the subaccount (driver)
  // receives amount − transaction_charge and the platform receives the
  // transaction_charge commission. Built by splitForPayment() in
  // lib/rundrive/subaccounts. Flutterwave only — Paystack splits use a
  // different (split-code) model and are not implemented; on Paystack the
  // payment simply settles to the platform account as before.
  subaccounts?: Array<Record<string, unknown>>
}

export interface GatewayVerifyResult {
  success: boolean
  metaMatches: boolean
  processingFee: number // naira, never overstated
  gatewayStatus: string
}

export function activeGateway(): GatewayName | null {
  const paystack = Boolean(process.env.PAYSTACK_SECRET_KEY)
  const flutterwave = Boolean(process.env.FLUTTERWAVE_SECRET_KEY)
  const forced = process.env.PAYMENT_GATEWAY?.trim().toLowerCase()
  if (forced === 'paystack') return paystack ? 'paystack' : null
  if (forced === 'flutterwave') return flutterwave ? 'flutterwave' : null
  if (paystack) return 'paystack' // unchanged default when both exist
  if (flutterwave) return 'flutterwave'
  return null
}

export function anyGatewayConfigured(): boolean {
  return Boolean(process.env.PAYSTACK_SECRET_KEY || process.env.FLUTTERWAVE_SECRET_KEY)
}

export function siteOrigin(): string {
  return process.env.SITE_URL || 'https://rundrive-vx7h.zai-ai.site'
}

// Step 1 — create a hosted-checkout payment. Returns the URL the rider's
// browser is sent to; the secret key never leaves the server.
export async function initializePayment(
  gateway: GatewayName,
  init: GatewayInit
): Promise<{ url: string } | { error: string }> {
  try {
    if (gateway === 'paystack') {
      const secret = process.env.PAYSTACK_SECRET_KEY!
      const res = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          email: init.email,
          amount: init.amount * 100, // kobo
          currency: 'NGN',
          reference: init.reference,
          metadata: { ...init.metadata, custom: 'campusride' },
        }),
      })
      const data = await res.json()
      if (!res.ok || !data?.data?.authorization_url) return { error: 'gateway rejected the transaction' }
      return { url: data.data.authorization_url as string }
    }

    // Flutterwave v3 standard payment — amounts are in MAJOR units (naira).
    const secret = process.env.FLUTTERWAVE_SECRET_KEY!
    const origin = init.origin || siteOrigin()
    const res = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        tx_ref: init.reference,
        amount: init.amount,
        currency: 'NGN',
        redirect_url: `${origin}/`,
        customer: { email: init.email, name: init.name },
        // Automatic split to the driver's registered payout account.
        // The charge always equals the platform fee recorded locally for
        // this payment (lib/rundrive/subaccounts — splitForPayment).
        ...(init.subaccounts?.length ? { subaccounts: init.subaccounts } : {}),
        customizations: {
          title: 'CampusRide',
          description: init.description,
          logo: `${origin}/icon-192.png`,
        },
        meta: { ...init.metadata, custom: 'campusride' },
      }),
    })
    const data = await res.json()
    if (!res.ok || data?.status !== 'success' || !data?.data?.link) {
      // Full gateway response — Flutterwave's generic messages ("One or
      // more required parameters missing") often come with a data array
      // naming the actual missing fields; surface everything we get.
      const detail = JSON.stringify(data).slice(0, 500)
      console.error('[gateway] Flutterwave rejected:', res.status, detail)
      return { error: `gateway rejected the transaction (HTTP ${res.status}): ${detail}` }
    }
    return { url: data.data.link as string }
  } catch (e) {
    console.error('[gateway] Flutterwave unreachable:', e)
    return { error: 'gateway unreachable: ' + (e instanceof Error ? e.message : String(e)) }
  }
}

// Step 3 — server-side re-verification after the webhook fires. Mirrors the
// locally recorded payment (amount / currency / reference / metadata) against
// what the gateway itself reports. `transactionId` is Flutterwave's numeric
// transaction id (from the webhook payload); Paystack verifies by reference.
export async function verifyPayment(
  gateway: GatewayName,
  opts: {
    reference: string
    amount: number // naira as recorded locally
    rideId: string
    passengerId: string | null
    userId: string
    transactionId?: string | number
  }
): Promise<GatewayVerifyResult> {
  const mismatch: GatewayVerifyResult = {
    success: false,
    metaMatches: false,
    processingFee: 0,
    gatewayStatus: 'verification-mismatch',
  }
  try {
    if (gateway === 'paystack') {
      const secret = process.env.PAYSTACK_SECRET_KEY!
      const res = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(opts.reference)}`,
        { headers: { authorization: `Bearer ${secret}` } }
      )
      const verify = await res.json()
      const tx = verify?.data
      if (!res.ok || !tx) return mismatch
      const success = tx.status === 'success' && tx.amount === opts.amount * 100 && tx.currency === 'NGN'
      const metaMatches =
        tx.metadata?.rideId === opts.rideId &&
        tx.metadata?.userId === opts.userId &&
        (opts.passengerId ? tx.metadata?.passengerId === opts.passengerId : true)
      const processingFee =
        tx?.fees != null && Number.isFinite(Number(tx.fees)) ? Math.round(Number(tx.fees) / 100) : 0
      return {
        success,
        metaMatches,
        processingFee,
        gatewayStatus: success ? 'paystack-verified' : 'verification-mismatch',
      }
    }

    // Flutterwave — verify by transaction id, amounts in MAJOR units.
    const secret = process.env.FLUTTERWAVE_SECRET_KEY!
    if (!opts.transactionId) return mismatch
    const res = await fetch(
      `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(opts.transactionId))}/verify`,
      { headers: { authorization: `Bearer ${secret}` } }
    )
    const verify = await res.json()
    const tx = verify?.data
    if (!res.ok || verify?.status !== 'success' || !tx) return mismatch
    const success =
      tx.status === 'successful' &&
      Number(tx.amount) === opts.amount &&
      tx.currency === 'NGN' &&
      tx.tx_ref === opts.reference
    const metaMatches =
      tx.meta?.rideId === opts.rideId &&
      tx.meta?.userId === opts.userId &&
      (opts.passengerId ? tx.meta?.passengerId === opts.passengerId : true)
    // Never overstate fees: only report a gateway charge when the charged
    // amount actually exceeds the recorded fare.
    const charged = Number(tx.charge_amount)
    const processingFee =
      Number.isFinite(charged) && charged > opts.amount ? Math.round(charged - opts.amount) : 0
    return {
      success,
      metaMatches,
      processingFee,
      gatewayStatus: success ? 'flutterwave-verified' : 'verification-mismatch',
    }
  } catch {
    return mismatch
  }
}
