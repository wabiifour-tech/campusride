'use client'

// CampusRide universal PWA installation manager.
//
// One component decides, per device + browser, HOW this user can install
// the app — and only ever offers paths that genuinely work there:
//
//   - Chromium browsers (Chrome, Edge, Samsung Internet, Brave, Vivaldi,
//     Opera, Yandex, Mi Browser's Chromium engine) fire
//     `beforeinstallprompt`. We capture it and show our own Install
//     button that triggers the native system dialog.
//   - iPhone/iPad Safari never fires it (Apple restricts PWAs to the
//     Share → Add to Home Screen flow): those users get exact manual
//     steps instead. Never a dead button.
//   - macOS Safari 17+ supports Add to Dock; older Safaris and desktop
//     Firefox cannot install web apps at all — they get an honest
//     explanation plus alternatives, and the site stays fully usable.
//
// Already-installed detection: `appinstalled`, the standalone/
// minimal-ui/window-controls-overlay display modes, iOS
// navigator.standalone and getInstalledRelatedApps() (Chrome 108+,
// enabled by the manifest's webapp related-application entry).
//
// Lightweight diagnostics (§9): non-sensitive install events are kept
// in a localStorage ring buffer (no personal data, no full user agent)
// and mirrored to console.debug. Inspect via
// window.__campusrideInstallDiagnostics().

import { useCallback, useEffect, useRef, useState } from 'react'
import { Bookmark, CheckCircle2, ChevronRight, Download, Globe, Info, LayoutGrid, Menu, PlusCircle, RefreshCw, Share2, Smartphone, X } from 'lucide-react'
import CampusRideLogo from '@/components/rundrive/Logo'
import { Btn, SmallBtn } from '@/components/rundrive/ui'

type OS = 'android' | 'ios' | 'ipados' | 'windows' | 'macos' | 'linux' | 'unknown'
type Browser =
  | 'chrome'
  | 'edge'
  | 'samsung'
  | 'brave'
  | 'firefox'
  | 'opera'
  | 'vivaldi'
  | 'yandex'
  | 'mi'
  | 'safari'
  | 'chromium'
  | 'unknown'

// What install paths exist on this os+browser combination.
// 'native'   — beforeinstallprompt may fire; Install button possible.
// 'manual'   — install works via browser menu; manual steps shown.
// 'none'     — this browser cannot install web apps.
// Shared helper: iPhone/iPad in the browser (not yet installed) — the
// notifications panel uses it to explain Apple's Home Screen requirement
// for push alerts.
export function isIosNotStandalone() {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const ios =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true
  return ios && !standalone
}

type Capability = 'native' | 'manual' | 'none'

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

type Env = { os: OS; browser: Browser; safariMajor: number }

// ---- environment detection ----------------------------------------------

function detectOS(ua: string): OS {
  if (/Android/i.test(ua)) return 'android'
  if (/iPad|iPhone|iPod/.test(ua)) return /iPad/.test(ua) ? 'ipados' : 'ios'
  // iPadOS 13+ reports as MacIntel with touch; detect real macOS by no touch
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { maxTouchPoints?: number }
    if (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1) return 'ipados'
  }
  if (/Windows NT/.test(ua)) return 'windows'
  if (/Macintosh/.test(ua)) return 'macos'
  if (/Linux|X11|CrOS/.test(ua)) return 'linux'
  return 'unknown'
}

function detectBrowser(ua: string): Browser {
  if (/SamsungBrowser\//.test(ua)) return 'samsung'
  // Xiaomi's system browser (Redmi / POCO / MIUI / HyperOS). The UA token
  // varies by version: older builds report "MiuiBrowser/", newer HyperOS
  // builds "MiBrowser/" or "XiaoMi/MiBrowser". All variants must map to
  // the Redmi-calibrated guide, never to the generic Chrome steps.
  if (/(MiuiBrowser|MiBrowser|XiaoMi\/MiBrowser)\//.test(ua) || /Mi Browser/.test(ua)) return 'mi'
  if (/YaBrowser\//.test(ua)) return 'yandex'
  if (/OPR\/|Opera/.test(ua)) return 'opera'
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'edge'
  if (/Vivaldi\//.test(ua)) return 'vivaldi'
  if (/Firefox\//.test(ua) && !/SeaMonkey|FxiOS/.test(ua)) return 'firefox'
  if (/FxiOS\//.test(ua)) return 'firefox' // Firefox on iOS
  if (/CriOS\//.test(ua)) return 'chrome' // Chrome on iOS
  if (/Chrome\//.test(ua)) return 'chrome' // Chrome/Chromium on desktop+Android
  if (/Safari\//.test(ua)) return 'safari'
  return 'unknown'
}

function detectEnv(): Env {
  if (typeof navigator === 'undefined') return { os: 'unknown', browser: 'unknown', safariMajor: 0 }
  const ua = navigator.userAgent
  const vMatch = /Version\/(\d+)/.exec(ua) // Safari desktop UA carries Version/
  return {
    os: detectOS(ua),
    browser: detectBrowser(ua),
    safariMajor: vMatch ? parseInt(vMatch[1], 10) || 0 : 0,
  }
}

function capabilityFor(env: Env): Capability {
  const { os, browser, safariMajor } = env
  if (os === 'ios' || os === 'ipados') {
    // iOS/iPadOS: only Safari can add the app to the home screen.
    return browser === 'safari' ? 'manual' : 'manual' // steps tell non-Safari users to open Safari first
  }
  if (os === 'android') {
    if (browser === 'firefox' || browser === 'mi') return 'manual'
    return 'native' // Chrome, Edge, Samsung, Brave, Opera, Vivaldi, Yandex, Chromium
  }
  // Desktop: Chromium browsers support real PWA install.
  if (browser === 'chrome' || browser === 'edge' || browser === 'brave' || browser === 'vivaldi' || browser === 'yandex' || browser === 'chromium' || browser === 'opera') {
    return 'native'
  }
  if (browser === 'safari' && os === 'macos') return safariMajor >= 17 ? 'manual' : 'none'
  if (browser === 'firefox') return 'none' // desktop Firefox has no PWA install
  return 'manual'
}

const LABEL_OS: Record<OS, string> = {
  android: 'Android',
  ios: 'iPhone',
  ipados: 'iPad',
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  unknown: 'your device',
}
const LABEL_BROWSER: Record<Browser, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  samsung: 'Samsung Internet',
  brave: 'Brave',
  firefox: 'Firefox',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  yandex: 'Yandex Browser',
  mi: 'Mi Browser',
  safari: 'Safari',
  chromium: 'Chromium',
  unknown: 'browser',
}

// ---- per-environment manual install steps (§5/§6) -------------------------
// Only procedures that actually exist on that browser/OS combination.
// Each guide carries a small illustration icon per step (menu, share,
// add…) so the steps read at a glance on small screens.

type StepIcon = 'menu' | 'share' | 'add' | 'check' | 'download' | 'apps' | 'file' | 'globe' | 'update' | 'info' | 'bookmark'

const STEP_ICONS: Record<StepIcon, typeof Menu> = {
  menu: Menu,
  share: Share2,
  add: PlusCircle,
  check: CheckCircle2,
  download: Download,
  apps: LayoutGrid,
  file: Menu, // File-menu step, drawn as a menu
  globe: Globe,
  update: RefreshCw,
  info: Info,
  bookmark: Bookmark,
}

type Guide = { heading: string; steps: string[]; icons?: StepIcon[]; note?: string }

function guideFor(env: Env): Guide {
  const { os, browser, safariMajor } = env

  if (os === 'android') {
    switch (browser) {
      case 'samsung':
        return {
          heading: 'Android · Samsung Internet',
          steps: [
            'Tap the ☰ menu (bottom right of Samsung Internet).',
            'Tap “Add page to”, then choose “Home screen”.',
            'Tap “Add” — the CampusRide icon appears on your home screen.',
          ],
          icons: ['menu', 'add', 'check'],
        }
      case 'firefox':
        return {
          heading: 'Android · Firefox',
          steps: [
            'Tap the ⋮ menu (top right).',
            'Tap “Install” (or “Add to Home screen” on older versions).',
            'Confirm — the CampusRide icon appears on your home screen.',
          ],
          icons: ['menu', 'add', 'check'],
        }
      case 'mi':
        return {
          heading: 'Android · Mi Browser (Redmi / MIUI / HyperOS)',
          steps: [
            'Open the ☰ menu at the bottom of Mi Browser.',
            'Tap “Add to home screen” if your version shows it (older versions call it “Add shortcut”).',
            'No such option? Your Mi Browser version does not support installing web apps — open this page in Chrome instead and install from there.',
          ],
          icons: ['menu', 'add', 'globe'],
          note: 'Mi Browser’s install support varies by MIUI/HyperOS and browser version; Chrome on the same Redmi device gives the full app-like CampusRide experience with notifications.',
        }
      case 'edge':
        return {
          heading: 'Android · Edge',
          steps: [
            'Tap the ⋯ menu at the bottom.',
            'Tap “Add to phone”, then “Install”.',
            'Confirm — the CampusRide icon appears on your home screen.',
          ],
          icons: ['menu', 'add', 'check'],
        }
      case 'opera':
        return {
          heading: 'Android · Opera',
          steps: [
            'Tap the ⋁ profile / ☰ menu.',
            'Tap “Add to” → “Home screen”.',
            'Confirm — the CampusRide icon appears on your home screen.',
          ],
          icons: ['menu', 'add', 'check'],
        }
      default:
        // Chrome, Brave, Vivaldi, Yandex, generic Chromium
        return {
          heading: `Android · ${LABEL_BROWSER[browser]}`,
          steps: [
            'Tap the ⋮ menu (top right).',
            'Tap “Install app” (or “Add to Home screen”).',
            'Tap “Install” — the CampusRide icon appears on your home screen.',
          ],
          icons: ['menu', 'add', 'check'],
        }
    }
  }

  if (os === 'ios' || os === 'ipados') {
    if (browser === 'safari') {
      return {
        heading: `${LABEL_OS[os]} · Safari`,
        steps: [
          'Tap the Share button — the square with an arrow, in Safari’s toolbar.',
          'Scroll down and tap “Add to Home Screen”.',
          'Tap “Add” — CampusRide appears on your home screen with its own icon.',
        ],
        icons: ['share', 'add', 'check'],
        note: 'On iPhone, CampusRide notifications only work in the installed app — after installing, open it from your home screen.',
      }
    }
    return {
      heading: `${LABEL_OS[os]} · ${LABEL_BROWSER[browser]}`,
      steps: [
        'iOS only allows installing web apps from Safari.',
        'Tap this browser’s ⋯ menu and choose “Open in Safari” (or copy this page’s link into Safari).',
        'In Safari: tap Share → “Add to Home Screen” → “Add”.',
      ],
      icons: ['info', 'share', 'add'],
    }
  }

  // Desktop Firefox cannot install web apps on ANY desktop OS — say so
  // honestly (with the Chrome alternative and bookmark fallback) instead of
  // showing Chrome steps that cannot work there.
  if ((os === 'windows' || os === 'macos' || os === 'linux') && browser === 'firefox') {
    return {
      heading: `${LABEL_OS[os]} · Firefox`,
      steps: [
        'Firefox on desktop does not support installing web apps.',
        'Use a Chromium-based browser (Chrome, Edge, Brave, Vivaldi) here for the full app experience.',
        'Until then, bookmark CampusRide (Ctrl+D / ⌘D) and use it as a website.',
      ],
      icons: ['info', 'globe', 'bookmark'],
    }
  }

  if (os === 'windows') {
    if (browser === 'edge') {
      return {
        heading: 'Windows · Edge',
        steps: [
          'Click the ⋯ menu (top right of Edge).',
          'Click “Apps”, then “Install this site as an app”.',
          'Click “Install” — CampusRide gets its own window, taskbar icon and Start-menu entry.',
        ],
        icons: ['menu', 'apps', 'check'],
      }
    }
    return {
      heading: 'Windows · Chrome',
      steps: [
        'Click the install icon in the address bar (a screen with a down-arrow), or open the ⋮ menu.',
        'Click “Install CampusRide”.',
        'CampusRide opens in its own window — find it in your Start menu.',
      ],
      icons: ['download', 'add', 'check'],
    }
  }

  if (os === 'macos') {
    if (browser === 'safari') {
      return safariMajor >= 17
        ? {
            heading: 'macOS · Safari',
            steps: [
              'Open Safari’s “File” menu.',
              'Click “Add to Dock…”.',
              'Click “Add” — CampusRide appears in your Dock with its own window.',
            ],
            icons: ['file', 'add', 'check'],
          }
        : {
            heading: 'macOS · Safari',
            steps: [
              'This Safari version does not support installing web apps (Add to Dock needs Safari 17 / macOS Sonoma or later).',
              'Update macOS/Safari, or use Chrome or Edge here for the full app experience.',
              'Until then, you can bookmark CampusRide (⌘D) and use it as a website.',
            ],
            icons: ['info', 'update', 'bookmark'],
          }
    }
    return {
      heading: `macOS · ${LABEL_BROWSER[browser]}`,
      steps: [
        'Click the install icon in the address bar, or open the browser menu (⋮ or ⋯).',
        'Click “Install CampusRide” (Edge: “Install this site as an app”).',
        'CampusRide opens in its own window — it lives in Launchpad and can be kept in the Dock.',
      ],
      icons: ['download', 'add', 'check'],
    }
  }

  if (os === 'linux') {
    return {
      heading: `Linux · ${LABEL_BROWSER[browser]}`,
      steps: [
        'Open the browser menu (⋮).',
        'Click “Install CampusRide…” (newer versions: “Save and share” → “Install page as app”, or “More tools” → “Create shortcut…” with “Open as window” ticked).',
        'CampusRide opens in its own window and appears in your app launcher.',
      ],
      icons: ['menu', 'add', 'check'],
    }
  }

  return {
    heading: 'Install CampusRide',
    steps: [
      'Open your browser menu (usually ⋮ or ⋯).',
      'Look for “Install app”, “Add to Home screen” or “Add to Dock”.',
      'Confirm — the CampusRide icon is added to your home screen or launcher.',
    ],
    icons: ['menu', 'add', 'check'],
  }
}

// ---- lightweight diagnostics (§9) ----------------------------------------
// Non-sensitive events only: what happened, when, on which coarse OS and
// browser label. No user agent string, no account, no personal data.

type DiagEvent = {
  t: number
  event: string
  detail?: string
  os: string
  browser: string
}

const DIAG_KEY = 'rd_install_diag'
let diagEnv: Env = { os: 'unknown', browser: 'unknown', safariMajor: 0 }

function logInstallEvent(event: string, detail?: string) {
  try {
    const all = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]') as DiagEvent[]
    all.push({ t: Date.now(), event, detail, os: diagEnv.os, browser: diagEnv.browser })
    while (all.length > 100) all.shift()
    localStorage.setItem(DIAG_KEY, JSON.stringify(all))
  } catch {
    /* diagnostics are best-effort */
  }
  if (process.env.NODE_ENV !== 'production') {
    // eslint-disable-next-line no-console
    console.debug(`[install] ${event}${detail ? ` (${detail})` : ''}`)
  }
}

declare global {
  interface Window {
    __campusrideInstallDiagnostics?: () => DiagEvent[]
  }
}

// ---- the component ---------------------------------------------------------

export default function InstallManager() {
  const [env, setEnv] = useState<Env | null>(null)
  const [capability, setCapability] = useState<Capability>('manual')
  // promptEvt: the browser confirmed CampusRide meets its install
  // criteria and handed us its native dialog.
  const [promptEvt, setPromptEvt] = useState<InstallPromptEvent | null>(null)
  const [standalone, setStandalone] = useState(false)
  const [installed, setInstalled] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const installBusy = useRef(false)

  // Detect environment, Brave (only detectable via an async API), and
  // already-installed state once, after mount (all APIs are client-side).
  useEffect(() => {
    const e = detectEnv()
    // Brave looks like Chrome in the UA string; its own API identifies it.
    const brave = (navigator as Navigator & { brave?: { isBrave?: () => Promise<boolean> } }).brave
    if (brave?.isBrave) {
      brave
        .isBrave()
        .then((yes) => {
          if (yes) {
            const braveEnv = { ...e, browser: 'brave' as Browser }
            diagEnv = braveEnv
            setEnv(braveEnv)
            setCapability(capabilityFor(braveEnv))
          }
        })
        .catch(() => undefined)
    }
    diagEnv = e
    setEnv(e)
    setCapability(capabilityFor(e))

    if (typeof window !== 'undefined') {
      window.__campusrideInstallDiagnostics = () => {
        try {
          return JSON.parse(localStorage.getItem(DIAG_KEY) || '[]') as DiagEvent[]
        } catch {
          return []
        }
      }
    }

    // Dismissal is sticky across visits (same key the original banner used).
    try {
      setDismissed(localStorage.getItem('rd_install_hide') === '1')
    } catch {
      /* ignore */
    }

    // Standalone = running as the installed app (any installed display mode).
    const modes = ['standalone', 'minimal-ui', 'window-controls-overlay']
    const mqs = modes
      .map((m) => window.matchMedia?.(`(display-mode: ${m})`))
      .filter((m): m is MediaQueryList => Boolean(m))
    const isStandalone = () =>
      mqs.some((m) => m.matches) ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    setStandalone(isStandalone())
    const onMode = () => setStandalone(isStandalone())
    mqs.forEach((m) => m.addEventListener?.('change', onMode))

    // Chrome 108+ can report the installed PWA itself (manifest declares
    // the webapp related-application entry that makes this work).
    const nav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform: string }>>
    }
    nav.getInstalledRelatedApps?.()
      .then((apps) => {
        if (apps.some((a) => a.platform === 'webapp')) setInstalled(true)
      })
      .catch(() => undefined)

    // Capture the browser's install event → own Install button.
    const onBeforeInstall = (ev: Event) => {
      ev.preventDefault() // keep the browser's mini-infobar out of the way
      setPromptEvt(ev as InstallPromptEvent)
      logInstallEvent('prompt_available')
    }
    const onInstalled = () => {
      setPromptEvt(null)
      setInstalled(true)
      setConfirmOpen(true)
      logInstallEvent('install_completed')
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)

    if (capabilityFor(e) === 'manual') logInstallEvent('method_unavailable')

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
      mqs.forEach((m) => m.removeEventListener?.('change', onMode))
    }
  }, [])

  // Show the browser's native install dialog (one shot per event).
  const installApp = useCallback(async () => {
    if (!promptEvt || installBusy.current) return
    installBusy.current = true
    const evt = promptEvt
    setPromptEvt(null)
    try {
      await evt.prompt()
      const choice = await evt.userChoice
      logInstallEvent(
        choice.outcome === 'accepted' ? 'prompt_accepted' : 'prompt_dismissed'
      )
    } catch {
      /* the dialog failing to open is not fatal */
    } finally {
      installBusy.current = false
    }
  }, [promptEvt])

  const openGuide = useCallback(() => {
    setGuideOpen(true)
    logInstallEvent('guide_opened')
  }, [])

  const dismissInstall = useCallback(() => {
    setDismissed(true)
    try {
      localStorage.setItem('rd_install_hide', '1')
    } catch {
      /* ignore */
    }
    logInstallEvent('banner_dismissed')
  }, [])

  // Running as the installed app: no install UI at all.
  if (standalone) return null

  const guide = guideFor(env ?? { os: 'unknown', browser: 'unknown', safariMajor: 0 })
  const showBanner = !dismissed && !installed && capability !== 'none'

  return (
    <>
      {/* Confirmation after a successful install (§6) */}
      {installed && confirmOpen && (
        <div
          className="mt-3 rounded-2xl border px-3 py-3"
          style={{ background: 'var(--rd-card)', borderColor: 'var(--rd-acc)' }}
          role="status"
        >
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
              style={{ background: 'var(--rd-acc)', color: 'var(--rd-onacc)' }}
            >
              <CheckCircle2 size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <div
                className="text-[14px] font-semibold leading-tight"
                style={{ color: 'var(--rd-ink)' }}
              >
                CampusRide installed
              </div>
              <div className="text-[12px] leading-snug" style={{ color: 'var(--rd-mut)' }}>
                Launch it from your home screen or app list any time.
              </div>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setConfirmOpen(false)}
              className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
              style={{ color: 'var(--rd-mut)' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Install banner — only where a real install path exists */}
      {showBanner && (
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
              <div
                className="text-[14px] font-semibold leading-tight"
                style={{ color: 'var(--rd-ink)' }}
              >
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
            Full-screen app with the CampusRide icon on your home screen — works offline and
            alerts you the moment a ride changes.
          </div>
          {promptEvt ? (
            <>
              <Btn className="w-full mt-2" onClick={installApp}>
                Install
              </Btn>
              <button
                type="button"
                onClick={openGuide}
                className="text-[12px] underline cursor-pointer mt-2 block w-full text-center"
                style={{ color: 'var(--rd-mut)', background: 'none', border: 'none', padding: 0 }}
              >
                Other ways to install
              </button>
            </>
          ) : (
            <Btn className="w-full mt-2" onClick={openGuide}>
              Show me how
            </Btn>
          )}
        </div>
      )}

      {/* Quiet permanent link: reopen the guide after dismissal or on
          browsers that cannot install (§6 — “view instructions again”). */}
      {!showBanner && !installed && (
        <div className="mt-3">
          <button
            type="button"
            onClick={openGuide}
            className="text-[12px] underline cursor-pointer inline-flex items-center gap-1"
            style={{ color: 'var(--rd-mut)', background: 'none', border: 'none', padding: 0 }}
          >
            <Smartphone size={13} aria-hidden="true" />
            Install the CampusRide app
          </button>
        </div>
      )}

      {/* Installation guide (§6): responsive, matches the app design,
          works on phones, tablets and desktop. */}
      {guideOpen && (
        <div
          className="fixed inset-0 flex items-end sm:items-center justify-center p-0 sm:p-4"
          style={{ background: 'rgba(10, 18, 38, 0.55)', zIndex: 60 }}
          role="dialog"
          aria-modal="true"
          aria-label="Install CampusRide"
          onClick={() => setGuideOpen(false)}
        >
          <div
            className="w-full sm:max-w-[440px] rounded-t-3xl sm:rounded-3xl border overflow-hidden"
            style={{
              background: 'var(--rd-card)',
              borderColor: 'var(--rd-line)',
              maxHeight: '86vh',
              display: 'flex',
              flexDirection: 'column',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="px-4 pt-4 pb-3 overflow-y-auto"
              style={{ borderTop: '4px solid var(--rd-acc)' }}
            >
              <div className="flex items-start justify-between gap-3">
                <CampusRideLogo />
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setGuideOpen(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                  style={{ color: 'var(--rd-mut)' }}
                >
                  <X size={16} />
                </button>
              </div>

              <h2
                className="rd-serif font-bold text-[19px] leading-tight m-0 mt-3"
                style={{ color: 'var(--rd-ink)' }}
              >
                Install CampusRide
              </h2>
              <p className="text-[13px] leading-snug m-0 mt-1" style={{ color: 'var(--rd-mut)' }}>
                Put CampusRide on your home screen: it opens full-screen like an app, starts
                faster, works offline, and can alert you about your rides even when it is closed
                (where your device supports it).
              </p>

              {/* Prominent native install button — only when genuinely
                  available (§4: never a non-functional button). */}
              {promptEvt ? (
                <Btn
                  className="mt-3"
                  onClick={() => {
                    setGuideOpen(false)
                    installApp()
                  }}
                >
                  Install now
                </Btn>
              ) : capability === 'native' ? (
                <p
                  className="text-[12px] leading-snug mt-3 rounded-xl px-3 py-2"
                  style={{ background: 'var(--rd-bg)', color: 'var(--rd-mut)' }}
                >
                  If this page was just opened, your browser may still be checking install
                  readiness — reopen the guide in a moment, or use the menu steps below.
                </p>
              ) : null}

              {/* Browser-specific manual steps */}
              <div className="mt-3">
                <div
                  className="text-[11px] font-bold uppercase tracking-wide"
                  style={{ color: 'var(--rd-mut)' }}
                >
                  {guide.heading}
                </div>
                <ol className="m-0 mt-2 p-0 list-none">
                  {guide.steps.map((s, i) => {
                    const StepIcon = guide.icons?.[i] ? STEP_ICONS[guide.icons[i]] : null
                    return (
                      <li key={i} className="flex gap-2.5 items-start mb-2">
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-[11px] font-bold mt-0.5"
                          style={{ background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }}
                        >
                          {i + 1}
                        </span>
                        <span className="text-[14px] leading-snug min-w-0" style={{ color: 'var(--rd-ink)' }}>
                          {StepIcon && (
                            <StepIcon
                              size={15}
                              aria-hidden="true"
                              className="inline-block align-[-2px] mr-1.5 shrink-0"
                              style={{ color: 'var(--rd-acc)' }}
                            />
                          )}
                          {s}
                        </span>
                      </li>
                    )
                  })}
                </ol>
                {guide.note && (
                  <p className="text-[12px] leading-snug m-0 mt-1" style={{ color: 'var(--rd-mut)' }}>
                    {guide.note}
                  </p>
                )}
              </div>

              {/* Troubleshooting */}
              <details className="mt-3 rounded-xl border" style={{ borderColor: 'var(--rd-line)' }}>
                <summary
                  className="px-3 py-2.5 text-[13px] font-semibold cursor-pointer flex items-center justify-between"
                  style={{ color: 'var(--rd-ink)' }}
                >
                  Not working? Troubleshooting
                  <ChevronRight size={15} aria-hidden="true" className="shrink-0" />
                </summary>
                <div className="px-3 pb-3 text-[13px] leading-relaxed" style={{ color: 'var(--rd-mut)' }}>
                  <ul className="m-0 pl-4">
                    <li>
                      No install option in the menu? Update your browser, or use{' '}
                      <b>Chrome</b> or <b>Edge</b> (Android, Windows, macOS, Linux) or{' '}
                      <b>Safari</b> (iPhone, iPad, macOS 17+).
                    </li>
                    <li>
                      On Redmi/Xiaomi (MIUI/HyperOS): if Mi Browser shows no “Add to home
                      screen” option, that version doesn’t support installing web apps —
                      install with <b>Chrome</b> on the same phone instead.
                    </li>
                    <li>
                      Already installed? Launch CampusRide from your home screen or app
                      launcher instead of the browser.
                    </li>
                    <li>
                      Notifications on iPhone and iPad only work in the installed app — open
                      CampusRide from the home screen, then enable notifications inside it.
                    </li>
                    <li>
                      Offline: the app shell opens without a connection, but booking and
                      tracking rides needs to be online.
                    </li>
                  </ul>
                </div>
              </details>

              <div className="flex gap-2 mt-3 pb-1">
                <SmallBtn ghost onClick={() => setGuideOpen(false)}>
                  Close
                </SmallBtn>
                {promptEvt && (
                  <SmallBtn
                    onClick={() => {
                      setGuideOpen(false)
                      installApp()
                    }}
                  >
                    Install now
                  </SmallBtn>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
