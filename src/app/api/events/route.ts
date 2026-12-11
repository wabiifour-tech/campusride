// GET /api/events — Server-Sent Events stream of realtime "state-changed"
// ticks. Every data mutation in the app publishes to the in-process bus
// (src/lib/rundrive/realtime.ts); this route pushes each tick to the
// connected browser instantly, which then refreshes its state — real-time
// ride updates with no polling lag.
//
// Requires a signed session (same as /api/state): the stream itself is
// per-account UI refresh, not public data. Unauthenticated opens get 401
// and the client falls back to polling.
//
// Wire format (text/event-stream):
//   event: hello        — sent once on connect (with the current last tick)
//   data: {"t":...}     — a state-changed tick
//   : keepalive         — comment frame every 20s to hold proxies open

import { getSession } from '@/lib/rundrive/auth'
import { subscribeStateChange, lastTick } from '@/lib/rundrive/realtime'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// Vercel: allow the stream to live long; the EventSource client
// reconnects automatically when the platform recycles it.
export const maxDuration = 60

const KEEPALIVE_MS = 20_000

export async function GET(req: Request) {
  const session = await getSession()
  if (!session) {
    return new Response('unauthorized', {
      status: 401,
      headers: { 'content-type': 'text/plain' },
    })
  }

  const encoder = new TextEncoder()
  let unsubscribe: (() => void) | null = null
  let keepalive: ReturnType<typeof setInterval> | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          // controller closed — the client went away
        }
      }

      // Hello frame: tells the client the stream is live and carries the
      // last tick so a fresh subscriber knows it may have missed events.
      send(`retry: 3000\n`)
      send(`event: hello\ndata: ${JSON.stringify({ t: lastTick() })}\n\n`)

      unsubscribe = subscribeStateChange((tick) => {
        send(`data: ${JSON.stringify(tick)}\n\n`)
      })

      keepalive = setInterval(() => {
        // Comment frame: keeps intermediaries from closing an idle stream.
        send(`: keepalive\n\n`)
      }, KEEPALIVE_MS)

      // Client abort (EventSource close / tab closed / network gone).
      req.signal.addEventListener('abort', () => {
        cleanup()
        try {
          controller.close()
        } catch {
          // already closed
        }
      })
    },
    cancel() {
      cleanup()
    },
  })

  function cleanup() {
    if (keepalive) clearInterval(keepalive)
    keepalive = null
    unsubscribe?.()
    unsubscribe = null
  }

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      // Disable proxy buffering (nginx & friends) so ticks flush instantly.
      'x-accel-buffering': 'no',
    },
  })
}
