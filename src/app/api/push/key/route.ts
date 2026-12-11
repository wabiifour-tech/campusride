import { NextResponse } from 'next/server'
import { vapidPublicKey, pushConfigured } from '@/lib/rundrive/push'

// GET /api/push/key — the PUBLIC VAPID key. This is by design public: the
// browser needs it to create a push subscription. The private key never
// appears in any client payload.
export async function GET() {
  return NextResponse.json(
    { publicKey: vapidPublicKey(), configured: pushConfigured() },
    { headers: { 'cache-control': 'no-store' } }
  )
}
