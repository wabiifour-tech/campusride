/* CampusRide service worker — installable PWA with offline support and
 * background push notifications.
 *
 * Registered from the main page (registration itself never asks for
 * permission — only the explicit "Enable Notifications" button does).
 *
 * Caching model (v3):
 *   - Install: precaches the app shell (/, manifest, icons, logo) so the
 *     installed app can start offline right after the first visit.
 *   - Navigations: network-first (users always get the freshest build when
 *     online); offline they get the cached shell, and — before the shell
 *     has ever cached — a small branded offline page.
 *   - Static assets (_next/static, images, fonts, styles): cache-first.
 *   - /api/*: NEVER cached or intercepted — ride state, sessions and
 *     payments are live data; the app already degrades to polling when
 *     the network returns.
 *
 * Push: receives Web Push events (delivered by the browser even when the
 * page is minimized, in another tab, or closed, wherever the OS supports
 * it) and shows a persistent system notification via showNotification().
 */

const VERSION = 'v4'
// v4: cache purge after the 2026-12 rebrand. v3 kept serving the OLD
// amber-logo icons from the runtime cache after the app itself had already
// switched to the new green mark (same icon URLs, cache-first, never
// revalidated) — installed apps and repeat visitors saw one logo on their
// home screen and a different one inside the app. Bumping the version
// renames both caches; activate() then deletes every v3 cache and the
// icons are re-fetched fresh once.
const SHELL_CACHE = `rundrive-shell-${VERSION}`
const RUNTIME_CACHE = `rundrive-runtime-${VERSION}`

const APP_URL = '/'

// Precached on install so the app opens offline from the very first
// visit. Individual failures are tolerated (best-effort): a missing
// asset must never block installation — push would stop working too.
const APP_SHELL = [
  APP_URL,
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/logo.svg',
]

// Last-resort response when the user is offline and the shell was never
// cached (e.g. the very first load was interrupted). Branded, tiny, no
// external references so it renders with zero network access.
const OFFLINE_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>CampusRide — offline</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f6f4;color:#171a20;
font:16px/1.5 -apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;text-align:center;padding:24px}
@media (prefers-color-scheme:dark){body{background:#111214;color:#ececea}}
.card{max-width:340px}
.logo{font:800 30px/1 -apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#171a20}.logo b{color:#0e6b3f}
@media (prefers-color-scheme:dark){.logo{color:#ececea}.logo b{color:#35b478}}
h1{font:700 20px/1.2 inherit;margin:18px 0 8px}
p{margin:0 0 18px;opacity:.75;font-size:14px}
button{border:0;border-radius:12px;padding:13px 26px;font:700 16px inherit;cursor:pointer;
background:#0e6b3f;color:#ffffff}
</style></head><body><div class="card">
<div class="logo">Campus<b>Ride</b></div>
<h1>You're offline</h1>
<p>CampusRide needs a connection to book and track rides. Reconnect and try again.</p>
<button onclick="location.reload()">Retry</button>
</div></body></html>`

// ---- Install/activate ----
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(SHELL_CACHE)
        await Promise.allSettled(APP_SHELL.map((u) => cache.add(u)))
      } catch (e) {
        /* best-effort precache */
      }
      await self.skipWaiting()
    })()
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Drop every cache from previous service worker versions.
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      )
      // Take over immediately so pushes are handled from the very first
      // subscribe.
      await self.clients.claim()
    })()
  )
})

// New version ready? The page can ask it to take over at once.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

// ---- Fetch: offline support ----
// Only same-origin GETs are handled. POST/PATCH (bookings, payments,
// auth) always go straight to the network.
self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  // Live data and sessions: never cached, never synthesized offline.
  if (url.pathname.startsWith('/api/')) return

  // App navigation: network-first for the freshest build; offline, fall
  // back to the cached shell; before that, the branded offline page.
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req)
          if (fresh && fresh.ok) {
            try {
              const cache = await caches.open(SHELL_CACHE)
              // Keep the newest document under '/' so the offline
              // fallback is always the latest shell.
              await cache.put(APP_URL, fresh.clone())
            } catch (e) {
              /* caching is best-effort */
            }
          }
          return fresh
        } catch (e) {
          const cached = await caches.match(APP_URL, { cacheName: SHELL_CACHE })
          if (cached) return cached
          return new Response(OFFLINE_PAGE, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          })
        }
      })()
    )
    return
  }

  // Static assets (hashed build output, icons, fonts, styles):
  // cache-first — they are immutable or cheap to refresh on next deploy.
  const isStatic =
    url.pathname.startsWith('/_next/static/') ||
    url.pathname === '/sw.js' ||
    /\.(png|svg|jpg|jpeg|webp|gif|ico|woff2?|ttf|css|js|webmanifest|txt|xml)$/i.test(
      url.pathname
    )
  if (isStatic) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(req)
        if (cached) return cached
        try {
          const fresh = await fetch(req)
          if (fresh && fresh.ok) {
            try {
              const cache = await caches.open(RUNTIME_CACHE)
              await cache.put(req, fresh.clone())
            } catch (e) {
              /* best-effort */
            }
          }
          return fresh
        } catch (e) {
          return Response.error()
        }
      })()
    )
  }
  // Anything else (same-origin GET that is neither navigation nor a
  // known static type) passes through untouched.
})

// ---- Push: display the notification ----
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch (e) {
    data = {}
  }
  if (!data || !data.title || !data.id) return

  const options = {
    body: String(data.body || ''),
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    // tag = event id: if the same event is ever delivered twice, the new
    // notification replaces the old one instead of stacking a duplicate.
    tag: String(data.id),
    data: { url: String(data.url || APP_URL), id: String(data.id) },
    // Ride requests stay on screen until the driver acts on them.
    requireInteraction: data.type === 'new-request',
  }
  if (Array.isArray(data.vibrate) && data.vibrate.length) {
    options.vibrate = data.vibrate.map((v) => Number(v) || 0)
  }
  if (data.silent) options.silent = true

  event.waitUntil(self.registration.showNotification(String(data.title), options))
})

// ---- Click: open (or focus) the CampusRide ride view ----
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || APP_URL
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            if (client.navigate) client.navigate(url).catch(() => undefined)
            return client.focus()
          }
        }
        return self.clients.openWindow(url)
      })
  )
})

// ---- Dismissal: nothing to sync; the app refreshes its own state ----
self.addEventListener('notificationclose', (event) => {
  /* the notification is closed by the OS; no action needed */
})
