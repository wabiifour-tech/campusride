// In-process realtime bus for CampusRide.
//
// API routes publish "state-changed" ticks after every data mutation; the
// SSE endpoint (/api/events) subscribes and streams them to connected
// clients instantly. Runs inside the Next.js server process, so it works
// on any Node host (ZCode Sites, Vercel Node runtime, local dev) with no
// external service. The old socket.io mini-service is retired.
//
// Multi-instance caveat (e.g. serverless autoscaling): the bus is
// per-process. Events emitted in one instance reach only the SSE clients
// of that instance. The client therefore keeps a polling backstop, and
// device-level notifications go through Web Push, which is outbound and
// unaffected.

export type RealtimeTick = { t: number }

type Listener = (tick: RealtimeTick) => void

const globalForRealtime = globalThis as unknown as {
  __campusrideRealtime?: {
    listeners: Set<Listener>
    lastT: number
  }
}

const bus =
  globalForRealtime.__campusrideRealtime ??
  (globalForRealtime.__campusrideRealtime = {
    listeners: new Set<Listener>(),
    lastT: 0,
  })

/** Notify every connected client that ride/driver data changed. */
export function publishStateChange(): number {
  const t = Date.now()
  bus.lastT = t
  for (const l of bus.listeners) {
    try {
      l({ t })
    } catch {
      /* one broken subscriber never blocks the rest */
    }
  }
  return t
}

/** Subscribe to change ticks. Returns an unsubscribe function. */
export function subscribeStateChange(listener: Listener): () => void {
  bus.listeners.add(listener)
  return () => {
    bus.listeners.delete(listener)
  }
}

/** The most recent tick (lets new subscribers catch up via polling). */
export function lastTick(): number {
  return bus.lastT
}
