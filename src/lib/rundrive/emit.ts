// Server-side helper: notify the realtime layer that data changed.
//
// Publishes to the in-process realtime bus (src/lib/rundrive/realtime.ts),
// which streams "state-changed" ticks to every connected /api/events
// client. Best-effort like the old socket.io relay was: clients always
// have the polling backstop, and Web Push is a separate channel.

import { publishStateChange } from '@/lib/rundrive/realtime'

export async function emitUpdate() {
  try {
    publishStateChange()
  } catch {
    // Realtime is best-effort; clients also poll as a fallback.
  }
}
