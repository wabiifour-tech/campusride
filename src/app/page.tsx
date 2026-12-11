'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Bell, Download, Moon, Sun, X } from 'lucide-react'
import MapView from '@/components/rundrive/MapView'
import RiderPanel from '@/components/rundrive/RiderPanel'
import DriverPanel from '@/components/rundrive/DriverPanel'
import SetupPanel from '@/components/rundrive/SetupPanel'
import AdminPanel from '@/components/rundrive/AdminPanel'
import OwnerPanel from '@/components/rundrive/OwnerPanel'
import { Btn, Hint, Panel } from '@/components/rundrive/ui'
import CampusRideLogo from '@/components/rundrive/Logo'
import Hero from '@/components/rundrive/Hero'
import { km, slug } from '@/lib/rundrive/geo'
import type { LandmarkDTO, Pos, RideDTO, StateDTO, TripType } from '@/lib/rundrive/types'

type Role = 'rider' | 'driver' | 'admin' | 'owner'
type JoinMode = 'signin' | 'signup'
const GPS_LABEL = 'My location'

// ---- background push notifications (Web Push / PWA) ----
// Convert the VAPID public key (base64url) to the buffer the subscribe()
// call expects.
const urlB64ToUint8Array = (b64: string) => {
  const padding = '='.repeat((4 - (b64.length % 4)) % 4)
  const base64 = (b64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(base64)
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

// ---- PWA install (Add to Home Screen / Install app) ----
// The browser's install event: captured so CampusRide can offer Install in
// its own UI instead of Chrome's generic mini-infobar. iOS Safari never
// fires it — those users get the manual steps hint instead.
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

// Apple delivers web push on iPhone ONLY to Home Screen installed apps —
// show those users the required install steps.
const needsIosInstallHint = () => {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const ios =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  return ios && !standalone
}

type DeviceSub = 'checking' | 'enabled' | 'off' | 'denied' | 'unsupported'
type PushSettings = {
  pushRequests: boolean
  pushAcceptance: boolean
  pushSound: boolean
  pushVibrate: boolean
  devices: number
}

// One preferences row in the notifications panel.
function NotifToggle({
  label,
  desc,
  on,
  onClick,
}: {
  label: string
  desc: string
  on: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between gap-3 py-2 text-left cursor-pointer"
      style={{ borderBottom: '1px solid var(--rd-line)' }}
    >
      <span className="min-w-0">
        <span className="block text-[14px] font-semibold" style={{ color: 'var(--rd-ink)' }}>
          {label}
        </span>
        <span className="block text-[12px]" style={{ color: 'var(--rd-mut)' }}>
          {desc}
        </span>
      </span>
      <span
        className="rounded-full px-2.5 py-1 text-[12px] font-bold shrink-0"
        style={
          on
            ? { background: 'var(--rd-acc)', color: 'var(--rd-onacc)' }
            : {
                background: 'var(--rd-bg)',
                color: 'var(--rd-mut)',
                border: '1px solid var(--rd-line)',
              }
        }
      >
        {on ? 'On' : 'Off'}
      </span>
    </button>
  )
}

const readLS = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const writeLS = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* ignore */
  }
}
const removeLS = (k: string) => {
  try {
    localStorage.removeItem(k)
  } catch {
    /* ignore */
  }
}

export default function Home() {
  const [mounted, setMounted] = useState(false)
  const [role, setRoleState] = useState<Role | null>(null)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [state, setState] = useState<StateDTO | null>(null)
  const [gps, setGps] = useState<'off' | 'live' | 'denied'>('off')
  const [pos, setPos] = useState<Pos | null>(null)
  const [from, setFromState] = useState('')
  const [to, setToState] = useState('')
  const [tripType, setTripTypeState] = useState<TripType>('shared')
  const [payingSeat, setPayingSeat] = useState(false)
  const [sentOffers, setSentOffers] = useState<Record<string, number>>({})
  const [toastMsg, setToastMsg] = useState<{ text: string; key: number } | null>(null)
  const [joinName, setJoinName] = useState('')
  const [joinPin, setJoinPin] = useState('')
  const [joinMode, setJoinMode] = useState<JoinMode>('signup')
  const [joinAs, setJoinAs] = useState<'rider' | 'driver' | 'admin'>('rider')
  const [staffId, setStaffId] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  // Rider accounts authenticate with their matriculation number.
  const [joinMatric, setJoinMatric] = useState('')
  // Legacy rider accounts (created before matriculation numbers existed)
  // can still sign in by name + PIN from the rider tab.
  const [legacyNameSignin, setLegacyNameSignin] = useState(false)
  // Account-update flow: a signed-in legacy rider adds their matric number.
  const [addMatric, setAddMatric] = useState('')
  const [addMatricPin, setAddMatricPin] = useState('')
  const [matricBusy, setMatricBusy] = useState(false)
  // Owner & Developer Console claim flow (§9): any signed-in account can
  // present the server-held owner code to unlock the owner console.
  const [ownerOpen, setOwnerOpen] = useState(false)
  const [ownerCode, setOwnerCode] = useState('')
  const [ownerBusy, setOwnerBusy] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [pubLandmarks, setPubLandmarks] = useState<LandmarkDTO[]>([])
  // Administrator's full directory view (includes awaiting-verification
  // entries — the setup panel pins/verifies them on the ground).
  const [adminLocations, setAdminLocations] = useState<(LandmarkDTO & { archived?: boolean })[]>([])
  // ---- notification state ----
  const [notifOpen, setNotifOpen] = useState(false)
  const [deviceSub, setDeviceSub] = useState<DeviceSub>('checking')
  const [pushSettings, setPushSettings] = useState<PushSettings | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  // ---- PWA install state ----
  // installEvt: the browser is ready to show its install dialog.
  // standaloneMode: already running as an installed app.
  // installDismissed: the user closed the banner (sticky via localStorage).
  const [installEvt, setInstallEvt] = useState<InstallPromptEvent | null>(null)
  const [standaloneMode, setStandaloneMode] = useState(false)
  const [installDismissed, setInstallDismissed] = useState(false)
  // Server-time timestamp: done-but-unrated rides created BEFORE this moment
  // have already been dealt with on the completion card (rated, "Done", or
  // the automatic return fired), so they no longer count as an active ride
  // and the rider stays on the "Where to?" booking screen — across reloads.
  const [doneSeenAt, setDoneSeenAt] = useState(0)

  const posRef = useRef<Pos | null>(null)
  const roleRef = useRef<Role | null>(null)
  // The role explicitly chosen at the sign-in screen. Lets a fresh
  // "I drive on campus" sign-in keep the driver view while its driver
  // profile is still pending registration (see the identity guard below).
  const roleChosen = useRef<Role | null>(null)
  const activeIdRef = useRef<string | null>(null)
  const watchRef = useRef<number | null>(null)
  const lastPush = useRef(0)
  const skew = useRef(0)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pubLmRef = useRef(false)

  const toast = useCallback((text: string) => {
    setToastMsg({ text, key: Date.now() })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToastMsg(null), 2600)
  }, [])

  // ---- role & theme are UI PREFERENCES only (never permissions) ----
  useEffect(() => {
    setMounted(true)
    const r = readLS('rd_role')
    if (r === 'rider' || r === 'driver' || r === 'admin' || r === 'owner') setRoleState(r)
    const t = readLS('rd_theme')
    const prefersDark =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
    setTheme(t === 'dark' || t === 'light' ? t : prefersDark ? 'dark' : 'light')
    const seen = parseInt(readLS('rd_done_seen') || '0', 10)
    if (Number.isFinite(seen) && seen > 0) setDoneSeenAt(seen)
  }, [])

  // ---- identity comes from the server session ----
  const me = state?.me ?? null
  useEffect(() => {
    if (me && !role) setRole('rider')
    // 'admin' is only valid while the session actually carries admin rights.
    if (me && !me.isAdmin && role === 'admin') setRoleState('rider')
    // 'owner' is only valid while the account actually holds owner rights
    // (granted exclusively through the owner-code claim).
    if (me && !me.isOwner && role === 'owner') setRoleState('rider')
    // 'driver' is only valid for accounts that actually have a driver
    // profile — a plain rider cannot switch into the driver view. The only
    // exception is a fresh "I drive on campus" sign-in that has not
    // registered its profile yet, so the registration form stays reachable.
    if (
      me &&
      role === 'driver' &&
      !me.driver?.registered &&
      roleChosen.current !== 'driver'
    ) {
      setRole('rider')
    }
    // 'rider' is not valid for a registered driver (staff exempt): a driver
    // cannot switch into the rider view, and a stale saved 'rider' role
    // falls back to the driver view.
    if (me && !me.isAdmin && me.driver?.registered && role === 'rider') {
      setRole('driver')
    }
  }, [me, role])

  // ---- background push: register the service worker early (no permission
  // prompt — that only happens on the explicit Enable button), then report
  // whether THIS device has an active push subscription.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) {
      setDeviceSub('unsupported')
      return
    }
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    if (!('PushManager' in window) || typeof Notification === 'undefined') {
      setDeviceSub('unsupported')
      return
    }
    if (Notification.permission === 'denied') {
      setDeviceSub('denied')
      return
    }
    navigator.serviceWorker.ready
      .then((r) => r.pushManager.getSubscription())
      .then((s) => setDeviceSub(s ? 'enabled' : 'off'))
      .catch(() => setDeviceSub('off'))
  }, [])

  // ---- PWA install: capture the browser's install prompt so the app can
  // offer "Install" in its own UI (Chrome/Edge/Android). iOS Safari never
  // fires beforeinstallprompt — those users get the manual steps hint.
  // Hidden entirely once the app runs installed (display-mode: standalone)
  // or the user dismissed the banner.
  useEffect(() => {
    const mq = window.matchMedia?.('(display-mode: standalone)')
    const isStandalone = () =>
      (mq?.matches ?? false) ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    setStandaloneMode(isStandalone())
    const onModeChange = () => setStandaloneMode(isStandalone())
    mq?.addEventListener?.('change', onModeChange)

    setInstallDismissed(readLS('rd_install_hide') === '1')

    const onBeforeInstall = (e: Event) => {
      // Suppress the browser's own mini-infobar; CampusRide shows its banner.
      e.preventDefault()
      setInstallEvt(e as InstallPromptEvent)
    }
    const onInstalled = () => {
      setInstallEvt(null)
      setStandaloneMode(true)
      toast('CampusRide installed on this device.')
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
      mq?.removeEventListener?.('change', onModeChange)
    }
  }, [toast])

  // ---- state fetching (signed server session identifies the viewer) ----
  // The token travels as an httpOnly cookie when the browser allows it,
  // and as an Authorization bearer header when cookies are blocked
  // (embedded iframes) — same signed token either way.
  const apiFetch = useCallback((url: string, init: RequestInit = {}) => {
    const tok = readLS('rd_tok')
    const h = new Headers(init.headers)
    if (tok) h.set('authorization', `Bearer ${tok}`)
    return fetch(url, { ...init, headers: h })
  }, [])

  // Show the browser's native install dialog (one shot: after prompt()
  // resolves, the event cannot be reused — a new one fires on next load).
  const installApp = useCallback(async () => {
    if (!installEvt) return
    const evt = installEvt
    setInstallEvt(null)
    try {
      await evt.prompt()
      await evt.userChoice // 'accepted' → appinstalled fires and toasts
    } catch {
      /* the dialog failing to open is not fatal */
    }
  }, [installEvt])

  const dismissInstall = useCallback(() => {
    setInstallDismissed(true)
    writeLS('rd_install_hide', '1')
  }, [])

  const fetchState = useCallback(async () => {
    try {
      const res = await apiFetch('/api/state', { cache: 'no-store' })
      if (res.status === 401) {
        // expired or missing session: back to the sign-in screen safely.
        // Still load the public campus map so landmarks stay visible.
        removeLS('rd_tok')
        setState(null)
        if (!pubLmRef.current) {
          pubLmRef.current = true
          fetch('/api/landmarks')
            .then((r) => (r.ok ? r.json() : { locations: [] }))
            .then((d: { locations?: LandmarkDTO[] } | LandmarkDTO[]) =>
              setPubLandmarks((prev) =>
                prev.length ? prev : Array.isArray(d) ? d : (d.locations ?? [])
              )
            )
            .catch(() => {
              pubLmRef.current = false
            })
        }
        return
      }
      if (res.ok) {
        const data = (await res.json()) as StateDTO
        skew.current = data.serverTime - Date.now()
        setState(data)
      }
    } catch {
      /* offline; will retry */
    }
  }, [apiFetch])

  useEffect(() => {
    fetchState()
    // ---- realtime: SSE first, polling as backstop ----
    // /api/events streams "state-changed" ticks the instant any data
    // mutation happens (booking accepted, driver online, position moved…)
    // and fetchState() runs on every tick — real time. While the stream is
    // live the poll slows to a 30s safety net (missed-tick recovery);
    // whenever it drops (proxy hiccup, signed out) the poll returns to 6s.
    let poll = setInterval(fetchState, 6000)
    let es: EventSource | null = null

    const openStream = () => {
      if (typeof EventSource === 'undefined') return
      es = new EventSource('/api/events')
      es.onmessage = () => {
        fetchState()
      }
      es.onopen = () => {
        clearInterval(poll)
        poll = setInterval(fetchState, 30_000)
      }
      es.onerror = () => {
        clearInterval(poll)
        poll = setInterval(fetchState, 6000)
      }
    }
    openStream()

    return () => {
      clearInterval(poll)
      es?.close()
    }
  }, [fetchState])

  // ---- notification preferences for the signed-in account ----
  const refreshPushSettings = useCallback(() => {
    if (!me) {
      setPushSettings(null)
      return
    }
    apiFetch('/api/push/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => {
        if (s) setPushSettings(s)
      })
      .catch(() => undefined)
  }, [apiFetch, me])

  useEffect(() => {
    refreshPushSettings()
  }, [refreshPushSettings])

  // Driver heartbeat: keeps the online status fresh; a closed tab goes
  // stale within 45s server-side even if the toggle was left on.
  useEffect(() => {
    if (!me?.driver?.isOnline) return
    const beat = setInterval(() => {
      apiFetch('/api/drivers', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ heartbeat: true }),
      }).catch(() => {})
    }, 15000)
    return () => clearInterval(beat)
  }, [me?.driver?.isOnline, apiFetch])

  // ---- derived helpers ----
  // Roles offered in the top-right view switch. A registered driver never
  // gets the 'rider' option (drivers cannot switch to the rider view); an
  // admin always keeps 'rider' + 'admin' (plus 'driver' if they also have a
  // driver profile). Hidden entirely when there is nothing to switch between.
  const switchRoles: Role[] = !me
    ? []
    : !me.isAdmin && me.driver?.registered
      ? (['driver'] as Role[]).concat(me.isOwner ? (['owner'] as Role[]) : [])
      : (['rider'] as Role[]).concat(
          me.driver?.registered ? (['driver'] as Role[]) : [],
          me.isAdmin ? (['admin'] as Role[]) : [],
          me.isOwner ? (['owner'] as Role[]) : []
        )
  const landmarks = useMemo(
    () =>
      (state ? Object.values(state.landmarks) : pubLandmarks).sort((a: LandmarkDTO, b: LandmarkDTO) =>
        a.name.localeCompare(b.name)
      ),
    [state, pubLandmarks]
  )
  // Booking defaults drawn ONCE from the central directory: pickup at the
  // Senate Building (central campus), destination the University Library —
  // falling back to the first eligible directory locations.
  const dirDefaultsRef = useRef(false)
  useEffect(() => {
    if (dirDefaultsRef.current || landmarks.length === 0) return
    dirDefaultsRef.current = true
    const pickup =
      landmarks.find((l) => l.name === 'Senate Building' && l.pickupEligible !== false) ??
      landmarks.find((l) => l.pickupEligible !== false)
    const dest =
      landmarks.find((l) => l.name === 'University Library' && l.dropoffEligible !== false) ??
      landmarks.find((l) => l.dropoffEligible !== false && l.id !== pickup?.id)
    if (from === '' && pickup) setFromState(pickup.name)
    if (to === '' && dest) setToState(dest.name)
  }, [landmarks, from, to])
  // Administrator's full directory (active + awaiting verification) for the
  // campus setup panel — pins are how awaiting locations get verified.
  useEffect(() => {
    if (!state?.me?.isAdmin || adminLocations.length) return
    apiFetch('/api/landmarks', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { locations: [] }))
      .then((d: { locations?: (LandmarkDTO & { archived?: boolean })[] }) =>
        setAdminLocations((d.locations ?? []).filter((l) => !l.archived))
      )
      .catch(() => {})
  }, [state?.me?.isAdmin, adminLocations.length])

  const landmarkCoords = useCallback(
    (name: string): Pos | null => {
      if (name === 'gps') return posRef.current
      const l = state?.landmarks[slug(name)]
      return l ? { lat: l.lat, lng: l.lng } : null
    },
    [state]
  )
  const activeRide = useMemo<[string, RideDTO] | null>(() => {
    if (!state || !me || !role) return null
    const list = state.rides
      .filter((r) => {
        if (role === 'rider') {
          const mine = r.myPassenger
          if (['open', 'pending'].includes(r.status)) return r.riderId === me.id
          if (['accepted', 'started'].includes(r.status))
            return !!mine && ['pending', 'hold', 'confirmed'].includes(mine.status)
          // A completed trip stays "active" ONLY until the rider has dealt
          // with the completion card — then the dashboard returns to
          // "Where to?".
          if (r.status === 'done')
            return !!mine && mine.rating == null && r.at > doneSeenAt
          return false
        }
        return r.driverId === me.id && ['accepted', 'started'].includes(r.status)
      })
      .sort((a, b) => b.at - a.at)
    return list[0] ? [list[0].id, list[0]] : null
  }, [state, me, role, doneSeenAt])

  // Choose-Your-Driver request sent to me (driver view).
  const targetedRequest = useMemo<[string, RideDTO] | null>(() => {
    if (!state || !me || role !== 'driver') return null
    const r = state.rides.find(
      (x) => x.status === 'pending' && x.targetedDriverId === me.id
    )
    return r ? [r.id, r] : null
  }, [state, me, role])

  // Fresh declined/expired outcome for the rider.
  const outcome = useMemo(() => {
    if (!state || !me || role !== 'rider') return null
    const r = state.rides.find(
      (x) =>
        x.riderId === me.id &&
        (x.status === 'declined' || x.status === 'expired') &&
        Date.now() + skew.current - x.at < 120000
    )
    return r ? (r.status as 'declined' | 'expired') : null
  }, [state, me, role])

  // ---- completed-ride handling (rider) ----
  // Called when the rider is finished with the completion card — they rated
  // the ride, tapped Done, or the automatic return fired. Marks every
  // done-but-unrated ride from before "now" as handled so the dashboard
  // settles on the "Where to?" booking screen and stays there (also after a
  // page reload — the timestamp lives in localStorage, in server time via
  // the clock skew so it compares correctly against ride creation times).
  const dismissDoneRide = useCallback(() => {
    const now = Date.now() + skew.current
    setDoneSeenAt((prev) => (now > prev ? now : prev))
    writeLS('rd_done_seen', String(now))
  }, [])

  // Live completion detection: toast exactly once, at the moment a ride the
  // rider is watching flips to 'done' (DB-confirmed via /api/state — driven
  // by the socket event and the 6s poll, no refresh needed). A page that
  // loads already-completed shows the completion card without a toast, and
  // an idle dashboard never fires, so there are no repeated toasts/redirects.
  const prevRideRef = useRef<{ id: string; status: string } | null>(null)
  useEffect(() => {
    if (role !== 'rider' || !activeRide) {
      prevRideRef.current = null
      return
    }
    const cur = { id: activeRide[0], status: activeRide[1].status }
    const prev = prevRideRef.current
    prevRideRef.current = cur
    if (cur.status === 'done' && prev && prev.id === cur.id && prev.status !== 'done') {
      toast('Ride completed successfully')
    }
  }, [activeRide, role, toast])

  // Keep refs in sync for the GPS callback.
  useEffect(() => {
    roleRef.current = role
  }, [role])
  useEffect(() => {
    posRef.current = pos
  }, [pos])
  useEffect(() => {
    activeIdRef.current = activeRide ? activeRide[0] : null
  }, [activeRide])

  // ---- GPS ----
  const stopGps = useCallback(() => {
    if (watchRef.current != null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = null
    }
    setGps('off')
    setPos(null)
    posRef.current = null
  }, [])

  // Location updates stop the moment there is no active ride.
  useEffect(() => {
    if (!activeRide && watchRef.current != null) stopGps()
  }, [activeRide, stopGps])

  const startGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGps('denied')
      return
    }
    if (watchRef.current != null) return
    watchRef.current = navigator.geolocation.watchPosition(
      (p) => {
        const np = { lat: p.coords.latitude, lng: p.coords.longitude }
        setPos(np)
        posRef.current = np
        setGps('live')
        const rid = activeIdRef.current
        if (rid && Date.now() - lastPush.current >= 6000) {
          lastPush.current = Date.now()
          apiFetch('/api/position', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ rideId: rid, lat: np.lat, lng: np.lng }),
          }).catch(() => {})
        }
      },
      () => setGps('denied'),
      { enableHighAccuracy: true, maximumAge: 3000 }
    )
  }, [apiFetch])

  // ---- actions ----
  const api = useCallback(
    async (url: string, body: unknown, method = 'POST') => {
      try {
        const res = await apiFetch(url, {
          method,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          throw new Error(data.error || 'Request failed')
        }
        await fetchState()
        return true
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Something went wrong. Try again.')
        return false
      }
    },
    [apiFetch, fetchState, toast]
  )

  const login = (r: Role, modeOverride?: JoinMode) => {
    const mode = modeOverride ?? joinMode
    const pin = joinPin
    if (pin.length < 4) {
      toast('Enter a password of at least 4 characters.')
      return
    }
    // The request body depends on the selected role tab — each tab offers
    // exactly ONE account-creation action (rider tabs never create driver
    // accounts and vice versa).
    let body: Record<string, unknown>
    if (joinAs === 'rider' && (mode === 'signup' || !legacyNameSignin)) {
      // Rider flow: the matriculation number identifies the account.
      const matric = joinMatric.trim().replace(/\s+/g, '').toUpperCase()
      if (!matric) {
        toast('Enter your matriculation number.')
        return
      }
      // Campus format RUN/<department>/<year>/<serial> — any 3-letter
      // department code. The server re-validates; this is convenience only.
      if (mode === 'signup' && !/^RUN\/[A-Z]{3}\/\d{2}\/\d{5}$/.test(matric)) {
        toast('Matriculation number must look like RUN/ACC/23/12345.')
        return
      }
      if (mode === 'signup') {
        const name = joinName.trim().slice(0, 40)
        if (name.length < 2) {
          toast('Enter your full name (at least 2 characters).')
          return
        }
        body = { role: 'rider', mode, name, matricNo: matric, pin }
      } else {
        body = { role: 'rider', mode, matricNo: matric, pin }
      }
    } else {
      // Driver, transport staff, or a legacy rider signing in by name.
      const name = joinName.trim().slice(0, 40)
      if (name.length < 2) {
        toast('Enter your name (at least 2 characters).')
        return
      }
      // Transport staff register with their campus ID (RUN/DRIVE/1234) and
      // a confirmed password, exactly like a normal registration.
      const staff = joinAs === 'admin' ? staffId.trim().toUpperCase() : ''
      if (joinAs === 'admin' && mode === 'signup') {
        if (!/^RUN\/DRIVE\/\d{3,6}$/.test(staff)) {
          toast('Enter your staff ID in the format RUN/DRIVE/1234.')
          return
        }
        if (pin !== confirmPin) {
          toast('Passwords do not match.')
          return
        }
      }
      body = {
        name,
        pin,
        mode,
        role: joinAs === 'admin' ? 'staff' : joinAs === 'driver' ? 'driver' : 'rider',
        ...(joinAs === 'admin' && mode === 'signup' ? { staffId: staff } : {}),
      }
    }
    setSigningIn(true)
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          // Cross-device sign-in: name-based flows would hit "name taken"
          // on a returning user's NEW device — silently sign them in with
          // the same name + PIN instead. The matriculation-number flow is
          // EXCLUDED: a 409 there is a genuine duplicate registration and
          // must surface as a clear error.
          if (
            res.status === 409 &&
            mode === 'signup' &&
            modeOverride !== 'signin' &&
            (joinAs !== 'rider' || legacyNameSignin)
          ) {
            toast('Account found — signing you in…')
            login(r, 'signin')
            return
          }
          throw new Error(data.error || 'Sign in failed')
        }
        const data = await res.json()
        // Keep the signed session token for the bearer fallback (iframe
        // contexts where cookies are blocked); the httpOnly cookie remains
        // the primary channel wherever the browser accepts it.
        if (data.token) writeLS('rd_tok', data.token)
        // Transport staff land straight on the admin dashboard.
        const roleToSet: Role = data.isAdmin ? 'admin' : r
        if (joinAs === 'admin' && !data.isAdmin) {
          toast('This account is not registered as transport staff.')
        }
        roleChosen.current = roleToSet
        writeLS('rd_role', roleToSet)
        setRoleState(roleToSet)
        setJoinPin('')
        setConfirmPin('')
        await fetchState()
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Sign in failed'))
      .finally(() => setSigningIn(false))
  }

  // The main join button: create the account (no verification step) or
  // sign in — one click, exactly like the original CampusRide flow.
  const handleJoin = (r: Role) => {
    login(r)
  }

  const logout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    removeLS('rd_tok')
    stopGps()
    setState(null)
    setRoleState(null)
    removeLS('rd_role')
    roleChosen.current = null
  }

  const setRole = (r: Role) => {
    setRoleState(r)
    writeLS('rd_role', r)
  }
  const setThemeAndSave = (t: 'light' | 'dark') => {
    setTheme(t)
    writeLS('rd_theme', t)
  }
  const setFrom = (v: string) => {
    setFromState(v)
  }
  const setTo = (v: string) => {
    setToState(v)
  }

  const setTripType = (t: TripType) => {
    setTripTypeState(t)
  }
  // Fares are FIXED by the university's approved destination register and
  // always recomputed on the backend — the browser never sends a price.
  const request = (targetedDriverId?: string) => {
    api('/api/rides', {
      fromLabel: from === 'gps' ? GPS_LABEL : from,
      toLabel: to,
      fromPos: landmarkCoords(from),
      toPos: landmarkCoords(to),
      riderPos: posRef.current,
      tripType,
      ...(targetedDriverId ? { targetedDriverId } : {}),
    })
  }
  const acceptOffer = (id: string, driverId: string) =>
    api('/api/rides', { id, action: 'accept', driverId }, 'PATCH')
  const cancelRide = (id: string) => api('/api/rides', { id, action: 'cancel' }, 'PATCH')
  const rateRide = (id: string, rating: number) =>
    api('/api/rides', { id, action: 'rate', rating }, 'PATCH')
  const startTrip = (id: string) => api('/api/rides', { id, action: 'start' }, 'PATCH')
  const completeTrip = (id: string) => api('/api/rides', { id, action: 'complete' }, 'PATCH')
  const acceptDirect = (id: string) => api('/api/rides', { id, action: 'acceptDirect' }, 'PATCH')
  const declineDirect = (id: string) => api('/api/rides', { id, action: 'decline' }, 'PATCH')
  const acceptPassenger = (id: string, passengerId: string) =>
    api('/api/rides', { id, action: 'acceptPassenger', passengerId }, 'PATCH')
  const declinePassenger = (id: string, passengerId: string) =>
    api('/api/rides', { id, action: 'declinePassenger', passengerId }, 'PATCH')
  const cancelSeat = (id: string, passengerId: string) =>
    api('/api/rides', { id, action: 'cancelSeat', passengerId }, 'PATCH')
  const cancelTrip = (id: string) => api('/api/rides', { id, action: 'cancel' }, 'PATCH')

  // Platform payment for a reserved seat / charter booking. With a real
  // gateway configured, the rider completes checkout at the authorization
  // URL and the signed webhook confirms the seat; on gateway-less servers
  // the dev settlement endpoint finalises it immediately. Either way the
  // seat is only confirmed after the server records a successful payment.
  const paySeat = async (passengerId: string) => {
    setPayingSeat(true)
    try {
      const res = await apiFetch('/api/payments/init', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ passengerId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast(data.error || 'Could not start the payment.')
        return
      }
      if (data.authorizationUrl) {
        window.open(data.authorizationUrl, '_blank', 'noopener')
        toast('Complete the payment in the new tab — your seat confirms automatically.')
        return
      }
      if (data.simulated && data.reference) {
        const ok = await api('/api/payments/simulate', { reference: data.reference })
        if (ok) toast('Payment successful — seat confirmed.')
      }
    } catch {
      toast('Could not start the payment. Try again.')
    } finally {
      setPayingSeat(false)
    }
  }
  const sendOffer = async (rideId: string) => {
    // The server computes the approved register price (shared per-seat fare
    // / charter fare for this driver's vehicle) — no price is sent. The
    // returned price is only used to show "offer sent" locally.
    try {
      const res = await apiFetch('/api/rides/offers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rideId }),
      })
      const data = (await res.json().catch(() => ({}))) as { price?: number; error?: string }
      if (!res.ok) {
        toast(data.error || 'Could not send the offer')
        return
      }
      if (typeof data.price === 'number') setSentOffers((s) => ({ ...s, [rideId]: data.price as number }))
      await fetchState()
      toast('Offer sent at the university-approved fare')
    } catch {
      toast('Could not send the offer. Try again.')
    }
  }
  const registerDriver = (
    vehicle: string,
    plate: string,
    vehicleModel: string,
    vehicleColour: string,
    bankName: string,
    accountNumber: string,
    accountName: string
  ) => {
    api('/api/drivers', {
      vehicle,
      plate,
      vehicleModel,
      vehicleColour,
      bankName,
      accountNumber,
      accountName,
    }).then((ok) => ok && toast('Registered — an admin will approve you shortly.'))
  }
  const toggleOnline = (online: boolean) =>
    api('/api/drivers', { isOnline: online }, 'PATCH').then((ok) => {
      if (ok) toast(online ? 'You are online.' : 'You are offline.')
    })
  const setDriverStatus = (driverId: string, patch: Record<string, boolean>) =>
    api('/api/admin/drivers', { driverId, ...patch }, 'PATCH')
  const deleteDriver = (driverId: string) =>
    api('/api/admin/drivers', { driverId, delete: true }, 'PATCH').then((ok) => {
      if (ok) toast('Driver deleted.')
    })
  const pinLandmark = (id: string) => {
    const p = posRef.current
    if (!p) return
    api('/api/landmarks', { action: 'pin', id, lat: p.lat, lng: p.lng }).then((ok) => {
      if (ok) toast('Location pinned and verified.')
    })
  }

  // Account-update flow for legacy rider accounts: attach a matriculation
  // number to the signed-in account (PIN re-confirmation required) so it
  // can be used for sign-in from then on. No new account is created.
  const saveMatric = async () => {
    const matric = addMatric.trim()
    if (!matric) {
      toast('Enter your matriculation number.')
      return
    }
    if (addMatricPin.length < 4) {
      toast('Enter your PIN to confirm.')
      return
    }
    setMatricBusy(true)
    try {
      const res = await apiFetch('/api/auth/matric', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ matricNo: matric, pin: addMatricPin }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast(data.error || 'Could not save the matriculation number.')
        return
      }
      toast('Saved — next time sign in with your matriculation number and PIN.')
      setAddMatric('')
      setAddMatricPin('')
      await fetchState()
    } catch {
      toast('Could not save the matriculation number. Try again.')
    } finally {
      setMatricBusy(false)
    }
  }

  // ---- Owner & Developer Console claim (§9) ----
  // Presenting the server-held owner code grants THIS account owner
  // rights (constant-time compared server-side). School administrators
  // never receive developer privileges from their staff role.
  const claimOwner = async () => {
    if (!ownerCode.trim()) {
      toast('Enter the owner code.')
      return
    }
    setOwnerBusy(true)
    try {
      const res = await apiFetch('/api/owner/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: ownerCode }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast(data.error || 'That owner code is not correct.')
        return
      }
      setOwnerCode('')
      setOwnerOpen(false)
      toast('Owner & Developer Console unlocked.')
      await fetchState()
      setRole('owner')
    } catch {
      toast('Could not reach the server. Try again.')
    } finally {
      setOwnerBusy(false)
    }
  }

  // ---- background push: enable / disable / preferences ----
  // Permission is requested ONLY inside this handler — i.e. after an
  // explicit button click, never on page load.
  const enablePush = async () => {
    if (
      typeof Notification === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      setDeviceSub('unsupported')
      toast('This browser does not support background notifications.')
      return
    }
    setPushBusy(true)
    try {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') {
        setDeviceSub(perm === 'denied' ? 'denied' : 'off')
        toast('Notification permission was not granted.')
        return
      }
      const reg = await navigator.serviceWorker.ready
      const keyRes = await fetch('/api/push/key')
        .then((r) => r.json())
        .catch(() => null)
      const publicKey = keyRes?.publicKey
      if (!publicKey) {
        toast('Notifications are not configured on the server yet.')
        return
      }
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(publicKey),
      })
      const ok = await api('/api/push/subscribe', {
        subscription: sub.toJSON(),
        platform: navigator.userAgent,
      })
      if (ok) {
        setDeviceSub('enabled')
        toast('Notifications enabled on this device.')
        refreshPushSettings()
      }
    } catch {
      toast('Could not enable notifications. Try again.')
    } finally {
      setPushBusy(false)
    }
  }

  const disablePush = async () => {
    setPushBusy(true)
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = reg ? await reg.pushManager.getSubscription() : null
      if (sub) {
        const endpoint = sub.endpoint
        await sub.unsubscribe().catch(() => undefined)
        await api('/api/push/unsubscribe', { endpoint })
      } else {
        await api('/api/push/unsubscribe', {})
      }
      setDeviceSub('off')
      refreshPushSettings()
    } catch {
      toast('Could not disable notifications.')
    } finally {
      setPushBusy(false)
    }
  }

  const togglePushSetting = (k: keyof Omit<PushSettings, 'devices'>) => {
    if (!pushSettings) return
    const prev = pushSettings
    const next = { ...pushSettings, [k]: !pushSettings[k] }
    setPushSettings(next)
    api('/api/push/settings', { [k]: next[k] }, 'PUT').then((ok) => {
      if (!ok) setPushSettings(prev)
      else refreshPushSettings()
    })
  }

  // ---- render ----
  // suppressHydrationWarning: browser extensions (e.g. Bitwarden) inject
  // bis_* attributes into these root elements before React hydrates.
  //
  // The pre-mount branch is what crawlers see in the raw HTML (the app is
  // client-rendered after hydration — Googlebot executes JavaScript and
  // then sees the full UI). It renders real brand content so the page has
  // meaningful indexable text even before JS runs. Server and client
  // initial renders produce this exact same markup, so hydration is safe.
  if (!mounted)
    return (
      <div
        className="rd rd-body min-h-screen"
        style={{ background: 'var(--rd-bg, #f3f1ea)', color: 'var(--rd-ink, #1a1a1a)' }}
        suppressHydrationWarning
      >
        <div className="max-w-[480px] mx-auto px-3.5 pt-3 pb-10">
          <CampusRideLogo />
          <h1 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1 mt-3">
            CampusRide — Student Transportation and Ride Booking Platform
          </h1>
          <p className="text-[13px] m-0" style={{ color: 'var(--rd-mut, #6b6455)' }}>
            CampusRide is a student-focused transportation platform that simplifies campus mobility
            by connecting students with available campus drivers. Fares are fixed by the
            university's approved destination register, drivers accept at that fare, and every ride is
            tracked live on the campus map. Loading the live app…
          </p>
        </div>
      </div>
    )

  const wrapperClass = `rd rd-body min-h-screen ${theme === 'dark' ? 'rd-dark' : ''}`

  return (
    <div
      className={wrapperClass}
      style={{ background: 'var(--rd-bg)', color: 'var(--rd-ink)' }}
      suppressHydrationWarning
    >
      <div className="max-w-[480px] mx-auto px-3.5 pt-3 pb-10">
        {/* Header */}
        <header className="flex items-center justify-between gap-2.5 mb-3">
          <div>
            {/* Brand logo — inline SVG lockup, theme-aware (light/dark) */}
            <CampusRideLogo />
            <div className="text-[13px] mt-1" style={{ color: 'var(--rd-mut)' }}>
              {me ? `Hi ${me.name}${me.isAdmin ? ' · admin' : ''} · ` : ''}Fixed university fares. Live on campus.
            </div>
          </div>
          <div className="flex items-center gap-2">
            {/* View switch: 'driver' only for accounts that actually have a
                driver profile (riders cannot switch into the driver view),
                'admin' only for transport staff. Hidden entirely when there
                is nothing to switch between. */}
            {me && switchRoles.length > 1 && (
              <div
                className="flex rounded-full border p-[3px]"
                style={{ background: 'var(--rd-card)', borderColor: 'var(--rd-line)' }}
              >
                {switchRoles.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRole(r)}
                      className="rounded-full px-3.5 py-1.5 text-[14px] font-semibold cursor-pointer capitalize"
                      style={
                        role === r
                          ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                          : { color: 'var(--rd-mut)' }
                      }
                    >
                      {r}
                    </button>
                  ))}
              </div>
            )}
            {/* Notifications (bell): only for signed-in users — push
                subscriptions are tied to the account. The dot signals that
                this device is not yet subscribed. */}
            {me && (
              <button
                type="button"
                aria-label="Notifications"
                aria-expanded={notifOpen}
                onClick={() => setNotifOpen((o) => !o)}
                className="w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer relative shrink-0"
                style={{
                  borderColor: 'var(--rd-line)',
                  background: 'var(--rd-card)',
                  color: notifOpen ? 'var(--rd-acc)' : 'var(--rd-mut)',
                }}
              >
                <Bell size={18} />
                {deviceSub !== 'enabled' && deviceSub !== 'unsupported' && (
                  <span
                    className="absolute top-1 right-1 w-2 h-2 rounded-full"
                    style={{ background: 'var(--rd-acc)' }}
                  />
                )}
              </button>
            )}
            <button
              type="button"
              aria-label="Toggle theme"
              onClick={() => setThemeAndSave(theme === 'dark' ? 'light' : 'dark')}
              className="w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer shrink-0"
              style={{
                borderColor: 'var(--rd-line)',
                background: 'var(--rd-card)',
                color: 'var(--rd-mut)',
              }}
            >
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>

        {/* Animated hero — signed-out visitors only */}
        {!me && <Hero />}

        {/* Notifications panel (background push settings) */}
        {me && notifOpen && (
          <Panel className="!mt-2">
            <h2 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
              Notifications
            </h2>
            <Hint>
              {deviceSub === 'enabled'
                ? 'Enabled on this device — you will be alerted even when CampusRide is minimized or closed, wherever your device supports it.'
                : deviceSub === 'denied'
                  ? 'Blocked in this browser. Allow notifications for this site in your browser settings, then tap Enable again.'
                  : deviceSub === 'unsupported'
                    ? 'This browser does not support background notifications.'
                    : deviceSub === 'checking'
                      ? 'Checking this device…'
                      : 'Not enabled on this device. Enable to get alerted even when CampusRide is minimized or closed.'}
            </Hint>
            {pushSettings && pushSettings.devices > 0 && (
              <Hint>
                {pushSettings.devices === 1
                  ? '1 device is subscribed to your account.'
                  : `${pushSettings.devices} devices are subscribed to your account.`}
              </Hint>
            )}
            {deviceSub === 'enabled' ? (
              <Btn alt disabled={pushBusy} onClick={disablePush}>
                {pushBusy ? 'Working…' : 'Disable on this device'}
              </Btn>
            ) : (
              deviceSub !== 'unsupported' && (
                <Btn disabled={pushBusy} onClick={enablePush}>
                  {pushBusy ? 'Working…' : 'Enable Notifications'}
                </Btn>
              )
            )}
            {needsIosInstallHint() && (
              <Hint>
                On iPhone: tap Share → “Add to Home Screen”, open CampusRide from
                your Home Screen, then enable notifications — Apple requires
                the Home Screen app for alerts.
              </Hint>
            )}
            {pushSettings && (
              <div className="mt-3">
                <NotifToggle
                  label="New ride requests"
                  desc="When a rider selects you (drivers)"
                  on={pushSettings.pushRequests}
                  onClick={() => togglePushSetting('pushRequests')}
                />
                <NotifToggle
                  label="Ride accepted"
                  desc="When a ride is confirmed"
                  on={pushSettings.pushAcceptance}
                  onClick={() => togglePushSetting('pushAcceptance')}
                />
                <NotifToggle
                  label="Sound"
                  desc="Your device's default notification sound"
                  on={pushSettings.pushSound}
                  onClick={() => togglePushSetting('pushSound')}
                />
                <NotifToggle
                  label="Vibration"
                  desc="Where your device supports it"
                  on={pushSettings.pushVibrate}
                  onClick={() => togglePushSetting('pushVibrate')}
                />
              </div>
            )}
          </Panel>
        )}

        {/* PWA install offer. Browsers that expose the install prompt
            (Chrome/Edge/Android) get a one-tap Install button; iPhone/iPad
            users get the manual Add to Home Screen steps. Hidden once the
            app runs installed (standalone) or the user dismissed it. */}
        {!standaloneMode && !installDismissed && (installEvt || needsIosInstallHint()) && (
          <div
            className="mt-3 rounded-2xl border px-3 pt-3 pb-3"
            style={{ background: 'var(--rd-card)', borderColor: 'var(--rd-line)' }}
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                style={{ background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }}
              >
                <Download size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold leading-tight" style={{ color: 'var(--rd-ink)' }}>
                  Install the CampusRide app
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss install offer"
                onClick={dismissInstall}
                className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                style={{ color: 'var(--rd-mut)' }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="text-[12px] leading-snug mt-2" style={{ color: 'var(--rd-mut)' }}>
              {installEvt
                ? 'Full-screen app that keeps you connected on campus — works offline, alerts you the moment a ride changes.'
                : 'On iPhone/iPad: tap Share, then “Add to Home Screen”.'}
            </div>
            {installEvt && (
              <Btn className="w-full mt-2" onClick={installApp}>
                Install
              </Btn>
            )}
          </div>
        )}

        {/* Live map */}
        <MapView
          landmarks={landmarks}
          me={pos}
          ride={activeRide ? activeRide[1] : null}
          role={role === 'admin' || role === 'owner' ? null : role}
        />

        <div className="mt-3">
          {/* Sign-in / sign-up screen (server-side session required) */}
          {!state ? (
            <>
            <Panel id="join">
              {/* ---------------- Join / sign in ---------------- */}
              <>
              <h1 className="rd-serif font-bold text-[19px] leading-tight m-0 mb-1">Join CampusRide</h1>
              <div className="text-[13px] mb-2" style={{ color: 'var(--rd-mut)' }}>
                {joinAs === 'admin'
                  ? joinMode === 'signup'
                    ? 'Transport staff: register with your name, staff ID and password.'
                    : 'Transport staff: sign in with your name and password.'
                  : joinAs === 'driver'
                    ? joinMode === 'signup'
                      ? 'Create your driver account with a name and PIN, then register your vehicle.'
                      : 'Welcome back — sign in with the name and PIN you created.'
                    : joinMode === 'signup'
                      ? 'Create your rider account with your full name, matriculation number and PIN.'
                      : legacyNameSignin
                        ? 'Existing account: sign in with the name and PIN you created.'
                        : 'Welcome back — sign in with your matriculation number and PIN.'}
              </div>

              {/* Sign in / Create account switch */}
              <div
                className="flex rounded-full border p-[3px] mb-3"
                style={{ background: 'var(--rd-bg)', borderColor: 'var(--rd-line)' }}
              >
                {(['signup', 'signin'] as JoinMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setJoinMode(m)}
                    className="flex-1 rounded-full px-3 py-1.5 text-[14px] font-semibold cursor-pointer"
                    style={
                      joinMode === m
                        ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                        : { color: 'var(--rd-mut)' }
                    }
                  >
                    {m === 'signup' ? 'Create account' : 'Sign in'}
                  </button>
                ))}
              </div>

              {/* Who are you joining as? */}
              <div
                className="flex rounded-full border p-[3px] mb-3"
                style={{ background: 'var(--rd-bg)', borderColor: 'var(--rd-line)' }}
              >
                {([
                  ['rider', 'Rider'],
                  ['driver', 'Driver'],
                  ['admin', 'Transport staff'],
                ] as const).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setJoinAs(v)
                      setLegacyNameSignin(false)
                    }}
                    className="flex-1 rounded-full px-2 py-1.5 text-[13px] font-semibold cursor-pointer"
                    style={
                      joinAs === v
                        ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                        : { color: 'var(--rd-mut)' }
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Full name — riders (registration), drivers and staff.
                  Rider SIGN-IN is by matriculation number, so the name field
                  is hidden there unless the legacy name fallback is on. */}
              {(joinAs !== 'rider' || joinMode === 'signup' || legacyNameSignin) && (
                <input
                  aria-label="Your name"
                  value={joinName}
                  maxLength={40}
                  placeholder={joinAs === 'rider' ? 'Your full name' : 'Your name'}
                  autoComplete="username"
                  onChange={(e) => setJoinName(e.target.value)}
                  className="w-full py-3 px-3 rounded-[10px] border"
                  style={{
                    borderColor: 'var(--rd-line)',
                    background: 'var(--rd-bg)',
                    color: 'var(--rd-ink)',
                  }}
                />
              )}
              {/* Matriculation number — riders only. On the sign-in tab it is
                  the FIRST field (the account is looked up by it). */}
              {joinAs === 'rider' && !(joinMode === 'signin' && legacyNameSignin) && (
                <>
                <input
                  aria-label="Your matriculation number"
                  value={joinMatric}
                  maxLength={40}
                  placeholder="Your matriculation number"
                  autoCapitalize="characters"
                  autoComplete="username"
                  onChange={(e) => setJoinMatric(e.target.value)}
                  className={`w-full py-3 px-3 rounded-[10px] border ${
                    joinMode === 'signup' ? 'mt-2' : ''
                  }`}
                  style={{
                    borderColor: 'var(--rd-line)',
                    background: 'var(--rd-bg)',
                    color: 'var(--rd-ink)',
                  }}
                />
                {joinMode === 'signup' && (
                  <Hint>
                    Format: RUN/ACC/23/12345 — your department code, entry year and serial
                    number. Your matriculation number and journey records may be reviewed by
                    authorised university administrators for transportation accountability.
                  </Hint>
                )}
                </>
              )}
              {/* Staff ID — registration only, exactly like a normal form field */}
              {joinAs === 'admin' && joinMode === 'signup' && (
                <input
                  aria-label="Staff ID number"
                  value={staffId}
                  maxLength={20}
                  placeholder="Staff ID number (RUN/DRIVE/1234)"
                  autoCapitalize="characters"
                  onChange={(e) => setStaffId(e.target.value.toUpperCase())}
                  className="w-full py-3 px-3 rounded-[10px] border mt-2"
                  style={{
                    borderColor: 'var(--rd-line)',
                    background: 'var(--rd-bg)',
                    color: 'var(--rd-ink)',
                  }}
                />
              )}
              <input
                aria-label={joinAs === 'admin' ? 'Password' : 'Your PIN'}
                value={joinPin}
                maxLength={64}
                type="password"
                placeholder={
                  joinAs === 'admin'
                    ? 'Password (at least 4 characters)'
                    : joinAs === 'rider'
                      ? joinMode === 'signup'
                        ? 'Create a PIN (minimum 4 characters)'
                        : 'Your PIN'
                      : 'PIN (at least 4 characters)'
                }
                autoComplete={joinMode === 'signup' ? 'new-password' : 'current-password'}
                onChange={(e) => setJoinPin(e.target.value)}
                className="w-full py-3 px-3 rounded-[10px] border mt-2"
                style={{
                  borderColor: 'var(--rd-line)',
                  background: 'var(--rd-bg)',
                  color: 'var(--rd-ink)',
                }}
              />
              {joinAs === 'admin' && joinMode === 'signup' && (
                <input
                  aria-label="Confirm password"
                  value={confirmPin}
                  maxLength={64}
                  type="password"
                  placeholder="Confirm password"
                  autoComplete="new-password"
                  onChange={(e) => setConfirmPin(e.target.value)}
                  className="w-full py-3 px-3 rounded-[10px] border mt-2"
                  style={{
                    borderColor: 'var(--rd-line)',
                    background: 'var(--rd-bg)',
                    color: 'var(--rd-ink)',
                  }}
                />
              )}
              {/* Legacy fallback: rider accounts from before matriculation
                  numbers still sign in by name + PIN (they can add their
                  matriculation number once signed in). */}
              {joinAs === 'rider' && joinMode === 'signin' && (
                <button
                  type="button"
                  onClick={() => setLegacyNameSignin((v) => !v)}
                  className="mt-2 text-[12px] underline cursor-pointer"
                  style={{ color: 'var(--rd-mut)', background: 'none', border: 'none', padding: 0 }}
                >
                  {legacyNameSignin
                    ? 'I have a matriculation number — use it instead'
                    : 'Account without a matriculation number? Sign in with your name'}
                </button>
              )}
              {/* One primary action per role — the rider tab only ever
                  creates a rider account, the driver tab only a driver
                  account, transport staff keeps its own registration. */}
              {joinAs === 'admin' ? (
                <Btn
                  alt
                  disabled={signingIn}
                  onClick={() => handleJoin('admin')}
                >
                  {signingIn
                    ? 'Signing in…'
                    : joinMode === 'signup'
                      ? 'Register — transport staff'
                      : 'Sign in — transport staff'}
                </Btn>
              ) : joinAs === 'driver' ? (
                <Btn disabled={signingIn} onClick={() => handleJoin('driver')}>
                  {signingIn
                    ? 'Signing in…'
                    : joinMode === 'signup'
                      ? 'Create account — I drive on campus'
                      : 'Sign in — I drive on campus'}
                </Btn>
              ) : (
                <Btn disabled={signingIn} onClick={() => handleJoin('rider')}>
                  {signingIn
                    ? 'Signing in…'
                    : joinMode === 'signup'
                    ? 'Create account — I need rides'
                    : 'Sign in — I need rides'}
                </Btn>
              )}

              </>
            </Panel>

            {/* ---- About CampusRide (public content, below the join form) ----
                  Factual only: every line describes a feature that actually
                  exists in the app. No invented partnerships, reviews or
                  service locations. */}
              <Panel>
                <h2 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
                  What is CampusRide?
                </h2>
                <Hint>
                  CampusRide is a student transportation platform for campus mobility. It connects
                  students who need rides with available campus drivers — every fare is fixed by
                  the university's approved destination register (₦150 or ₦200 per passenger on
                  shared rides; approved whole-vehicle charter fares by vehicle type), drivers
                  accept at exactly that fare, and the trip is tracked live on the campus map. It
                  is built for three groups: students who need rides, drivers who provide them,
                  and campus transport staff who oversee the service.
                </Hint>
              </Panel>

              <Panel>
                <h2 id="how" className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
                  How student ride booking works
                </h2>
                <Hint>
                  <span className="block py-1">
                    1. Pick your pickup point and destination — the fixed university fare for
                    your destination (₦150 or ₦200 per passenger) is shown automatically.
                  </span>
                  <span className="block py-1">
                    2. Choose how to book — broadcast your request to all online drivers, or
                    select a specific driver you prefer.
                  </span>
                  <span className="block py-1">
                    3. Drivers respond — a driver accepts at the approved fare; on a charter,
                    each driver's offer shows the approved fare for their vehicle type.
                  </span>
                  <span className="block py-1">
                    4. Ride and rate — track the trip live on the map, then rate the driver when
                    you arrive.
                  </span>
                </Hint>
              </Panel>

              <Panel>
                <h2 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
                  For drivers
                </h2>
                <Hint>
                  Campus drivers register with their vehicle type and plate number. Once a
                  transport-staff administrator approves the profile, the driver can go online,
                  see ride requests, and accept them at the university-approved fare (shared
                  per-seat fare, or the approved charter fare for their vehicle type — never
                  negotiable). Completed rides and ratings build each driver's public track
                  record.
                </Hint>
              </Panel>

              <Panel>
                <h2 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
                  Safety and security
                </h2>
                <Hint>
                  Every driver profile is reviewed and approved by campus transport staff before
                  it becomes visible to riders, and staff can suspend or remove a driver at any
                  time. Accounts are protected by a PIN or password, and a driver's vehicle and
                  plate number are shown to riders before the ride starts. Live GPS positions are
                  shared only between the rider and their matched driver, and only while a ride
                  is active. Payments and completed transactions are recorded for administrative
                  audit.
                </Hint>
              </Panel>
            </>
          ) : (
            <>
              {/* Legacy rider account without a matriculation number yet:
                  account-update flow — attach one (PIN-confirmed) so the
                  account can sign in with matric number + PIN from now on. */}
              {me && !me.isAdmin && !me.driver?.registered && !me.hasMatric && role !== 'driver' && role !== 'admin' && role !== 'owner' && (
                <Panel>
                  <h2 className="rd-serif font-bold text-[17px] leading-tight m-0 mb-1">
                    Add your matriculation number
                  </h2>
                  <Hint>
                    Your account was created before matriculation numbers were introduced. Add
                    yours once — after that you can sign in with your matriculation number and
                    PIN instead of your name. Your rides and account stay exactly as they are.
                  </Hint>
                  <input
                    aria-label="Your matriculation number"
                    value={addMatric}
                    maxLength={40}
                    placeholder="Your matriculation number"
                    autoCapitalize="characters"
                    onChange={(e) => setAddMatric(e.target.value)}
                    className="w-full py-3 px-3 rounded-[10px] border"
                    style={{
                      borderColor: 'var(--rd-line)',
                      background: 'var(--rd-bg)',
                      color: 'var(--rd-ink)',
                    }}
                  />
                  <input
                    aria-label="Confirm with your PIN"
                    value={addMatricPin}
                    maxLength={64}
                    type="password"
                    placeholder="Confirm with your PIN"
                    autoComplete="current-password"
                    onChange={(e) => setAddMatricPin(e.target.value)}
                    className="w-full py-3 px-3 rounded-[10px] border mt-2"
                    style={{
                      borderColor: 'var(--rd-line)',
                      background: 'var(--rd-bg)',
                      color: 'var(--rd-ink)',
                    }}
                  />
                  <Btn alt disabled={matricBusy} onClick={saveMatric}>
                    {matricBusy ? 'Saving…' : 'Save matriculation number'}
                  </Btn>
                </Panel>
              )}
              {role === 'driver' ? (
                <DriverPanel
                  me={me!.id}
                  myDriver={state.drivers[me!.id] ?? null}
                  activeRide={activeRide}
                  targetedRequest={targetedRequest}
                  openRides={state.rides
                    .filter(
                      (r) =>
                        !activeRide &&
                        r.status === 'open' &&
                        Date.now() + skew.current - r.at < 1800000 &&
                        r.riderId !== me!.id
                    )
                    .sort((a, b) => b.at - a.at)
                    .map((r) => [r.id, r] as [string, RideDTO])}
                  earnings={state.myEarnings ?? null}
                  names={state.names}
                  pos={pos}
                  sentOffers={sentOffers}
                  register={registerDriver}
                  sendOffer={sendOffer}
                  startTrip={startTrip}
                  completeTrip={completeTrip}
                  acceptDirect={acceptDirect}
                  declineDirect={declineDirect}
                  acceptPassenger={acceptPassenger}
                  declinePassenger={declinePassenger}
                  cancelTrip={cancelTrip}
                  toggleOnline={toggleOnline}
                />
              ) : role === 'admin' ? (
                <AdminPanel
                  drivers={state.allDrivers ?? {}}
                  names={state.names}
                  payments={state.payments ?? []}
                  stats={state.adminStats}
                  transactions={state.transactions ?? []}
                  setStatus={setDriverStatus}
                  deleteDriver={deleteDriver}
                />
              ) : role === 'owner' ? (
                <OwnerPanel />
              ) : (
                <RiderPanel
                  me={me!.id}
                  activeRide={activeRide}
                  outcome={outcome}
                  offers={activeRide ? state.offers[activeRide[0]] ?? [] : []}
                  drivers={state.drivers}
                  availableDrivers={state.availableDrivers}
                  names={state.names}
                  landmarks={landmarks}
                  from={from}
                  to={to}
                  tripType={tripType}
                  setFrom={setFrom}
                  setTo={setTo}
                  setTripType={setTripType}
                  paying={payingSeat}
                  request={() => request()}
                  requestToDriver={(driverId) => request(driverId)}
                  acceptOffer={acceptOffer}
                  cancelRide={cancelRide}
                  cancelSeat={cancelSeat}
                  rateRide={rateRide}
                  paySeat={paySeat}
                  dismissDone={dismissDoneRide}
                />
              )}

              {/* GPS box (riders and drivers only) */}
              {role !== 'admin' && role !== 'owner' &&
                (gps === 'live' ? (
                <Panel>
                  <div className="text-[13px]" style={{ color: 'var(--rd-mut)' }}>
                    GPS is live during your ride. It stops automatically when the ride ends.
                  </div>
                  <Btn alt onClick={stopGps}>
                    Stop GPS
                  </Btn>
                </Panel>
              ) : (
                <Panel>
                  <div className="text-[13px]" style={{ color: 'var(--rd-mut)' }}>
                    {gps === 'denied'
                      ? 'GPS is blocked. Allow location for this page in your browser settings.'
                      : 'Live location is shared only with your driver during an active ride.'}
                  </div>
                  <Btn alt onClick={startGps}>
                    Turn on GPS
                  </Btn>
                </Panel>
              ))}

              <SetupPanel
                landmarks={me!.isAdmin && adminLocations.length ? adminLocations : landmarks}
                pos={pos}
                pin={pinLandmark}
                canPin={me!.isAdmin}
              />

              {/* Owner & Developer Console claim — collapsed by default.
                  Any signed-in account can present the server-held owner
                  code; school-administrator accounts stay strictly separate
                  from developer privileges (§9). */}
              {me && !me.isOwner && (
                <Panel>
                  {!ownerOpen ? (
                    <button
                      type="button"
                      onClick={() => setOwnerOpen(true)}
                      className="text-[12px] underline cursor-pointer"
                      style={{ color: 'var(--rd-mut)', background: 'none', border: 'none', padding: 0 }}
                    >
                      Owner &amp; Developer Console
                    </button>
                  ) : (
                    <>
                      <h2 className="rd-serif font-bold text-[16px] leading-tight m-0 mb-1">
                        Owner &amp; Developer Console
                      </h2>
                      <Hint>
                        Platform-owner access only. Enter the server-held owner code to unlock
                        oversight of student transportation records, driver transactions and
                        administrative access logs. School administrators do not receive
                        developer privileges.
                      </Hint>
                      <input
                        aria-label="Owner code"
                        value={ownerCode}
                        type="password"
                        maxLength={80}
                        placeholder="Owner code"
                        autoComplete="off"
                        onChange={(e) => setOwnerCode(e.target.value)}
                        className="w-full py-3 px-3 rounded-[10px] border mt-1"
                        style={{
                          borderColor: 'var(--rd-line)',
                          background: 'var(--rd-bg)',
                          color: 'var(--rd-ink)',
                        }}
                      />
                      <Btn alt disabled={ownerBusy} onClick={claimOwner}>
                        {ownerBusy ? 'Checking…' : 'Unlock console'}
                      </Btn>
                    </>
                  )}
                </Panel>
              )}
              <Panel>
                <Btn alt onClick={logout}>
                  Sign out
                </Btn>
              </Panel>
            </>
          )}
        </div>
      </div>

      {/* Toast */}
      <div
        aria-live="polite"
        className="fixed left-1/2 -translate-x-1/2 rounded-[10px] px-4 py-2.5 text-[14px] transition-opacity duration-200 pointer-events-none"
        style={{
          bottom: 'calc(20px + env(safe-area-inset-bottom, 0px))',
          background: 'var(--rd-ink)',
          color: 'var(--rd-bg)',
          maxWidth: '90%',
          opacity: toastMsg ? 1 : 0,
        }}
      >
        {toastMsg?.text}
      </div>
    </div>
  )
}
