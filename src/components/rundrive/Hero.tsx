// CampusRide animated hero — shown to signed-out visitors above the join
// form. A hand-sketched Nigerian campus street scene: a keke napep, a
// Lagos-style yellow taxi, an okada and a danfo bus drive past a sketched
// campus skyline, while location pins float up like ride notifications.
//
// Pure SVG + CSS keyframes. No JS, no libraries — renders on the server,
// hydrates instantly, and every animation collapses under
// prefers-reduced-motion.

import type { CSSProperties } from 'react'

const cssVars = (o: Record<string, string | number>) => o as CSSProperties

const NAVY = '#12306b'
const YELLOW = '#f2a900'
const TAXI_YELLOW = '#f2c400'
const INK = '#0f1c3a'

/* Each vehicle is drawn facing LEFT (the direction they travel). */

// Keke napep — yellow cab body, black stripe, canopy, roof lettering bars.
const Keke = (
  <g>
    <rect x="64" y="2" width="72" height="9" rx="4.5" fill={NAVY} />
    <rect x="68" y="9" width="64" height="34" rx="10" fill={YELLOW} />
    <rect x="68" y="22" width="64" height="7" fill={NAVY} />
    {/* roof lettering bars (like a real keke's painted destination) */}
    <rect x="78" y="4" width="18" height="4" rx="2" fill="#fff" opacity=".9" />
    <rect x="100" y="4" width="10" height="4" rx="2" fill="#fff" opacity=".6" />
    <rect x="70" y="13" width="16" height="9" rx="3" fill={NAVY} opacity=".85" />
    <circle cx="84" cy="46" r="8" fill={INK} />
    <circle cx="84" cy="46" r="3" fill="#fff" />
    <circle cx="118" cy="46" r="8" fill={INK} />
    <circle cx="118" cy="46" r="3" fill="#fff" />
    <path d="M136 18 L146 44" stroke={INK} strokeWidth="4" strokeLinecap="round" />
    <circle cx="148" cy="47" r="6.5" fill={INK} />
  </g>
)

// Lagos-style taxi — yellow body, black fenders, checker stripe, roof sign.
const Taxi = (
  <g>
    <rect x="76" y="16" width="26" height="9" rx="3" fill={INK} />
    <rect x="30" y="24" width="130" height="26" rx="10" fill={TAXI_YELLOW} />
    <rect x="24" y="44" width="24" height="12" rx="6" fill={INK} />
    <rect x="142" y="44" width="24" height="12" rx="6" fill={INK} />
    <rect x="36" y="31" width="118" height="5" fill={INK} opacity=".9" />
    {/* checker squares */}
    {[0, 1, 2, 3, 4, 5].map((i) => (
      <rect key={i} x={44 + i * 19} y="37" width="8" height="8" fill={INK} />
    ))}
    <rect x="52" y="27" width="20" height="12" rx="3" fill={NAVY} opacity=".85" />
    <rect x="86" y="27" width="22" height="12" rx="3" fill={NAVY} opacity=".85" />
    <rect x="122" y="27" width="18" height="12" rx="3" fill={NAVY} opacity=".85" />
    <circle cx="46" cy="56" r="9" fill={INK} />
    <circle cx="46" cy="56" r="3.5" fill="#fff" />
    <circle cx="144" cy="56" r="9" fill={INK} />
    <circle cx="144" cy="56" r="3.5" fill="#fff" />
  </g>
)

// Okada — motorcycle with a rider, weaving through.
const Okada = (
  <g>
    <circle cx="18" cy="40" r="14" fill="none" stroke={INK} strokeWidth="5" />
    <circle cx="112" cy="40" r="14" fill="none" stroke={INK} strokeWidth="5" />
    <path d="M18 40 C34 40 40 22 58 22 L84 22" stroke={NAVY} strokeWidth="6" strokeLinecap="round" fill="none" />
    <path d="M112 40 C98 38 94 30 84 22" stroke={NAVY} strokeWidth="6" strokeLinecap="round" fill="none" />
    <path d="M58 22 C64 30 76 34 92 36 L106 38" stroke={NAVY} strokeWidth="6" strokeLinecap="round" fill="none" />
    {/* rider */}
    <path d="M78 36 C76 24 84 14 94 12" stroke="#fff" strokeWidth="9" strokeLinecap="round" fill="none" />
    <circle cx="97" cy="9" r="8" fill="#fff" />
    <path d="M104 8 L112 12" stroke={INK} strokeWidth="4" strokeLinecap="round" />
    <rect x="99" y="1" width="12" height="5" rx="2.5" fill={YELLOW} />
    <path d="M84 24 L96 20" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
    <circle cx="18" cy="40" r="4" fill={YELLOW} />
    <circle cx="112" cy="40" r="4" fill={YELLOW} />
  </g>
)

// Danfo bus — yellow minibus, black stripe, window row.
const Danfo = (
  <g>
    <rect x="8" y="10" width="164" height="52" rx="12" fill={TAXI_YELLOW} />
    <rect x="8" y="36" width="164" height="10" fill={INK} />
    <rect x="16" y="17" width="22" height="13" rx="3" fill={NAVY} opacity=".85" />
    <rect x="44" y="17" width="22" height="13" rx="3" fill={NAVY} opacity=".85" />
    <rect x="72" y="17" width="22" height="13" rx="3" fill={NAVY} opacity=".85" />
    <rect x="100" y="17" width="22" height="13" rx="3" fill={NAVY} opacity=".85" />
    <rect x="128" y="17" width="22" height="13" rx="3" fill={NAVY} opacity=".85" />
    <rect x="154" y="22" width="14" height="8" rx="2" fill={YELLOW} />
    <circle cx="34" cy="64" r="10" fill={INK} />
    <circle cx="34" cy="64" r="4" fill="#fff" />
    <circle cx="146" cy="64" r="10" fill={INK} />
    <circle cx="146" cy="64" r="4" fill="#fff" />
    <rect x="8" y="52" width="10" height="6" fill="#fff" opacity=".5" />
    <rect x="162" y="52" width="10" height="6" fill="#fff" opacity=".5" />
  </g>
)

// A floating location pin (like a ride notification popping up).
// Outer g carries the x placement (SVG attribute); the inner g carries
// the CSS animation — CSS transform would override the attribute if both
// lived on the same element.
const Pin = ({ x, delay, dur }: { x: number; delay: number; dur: number }) => (
  <g transform={`translate(${x},0)`}>
    <g
      className="cr-pin"
      style={cssVars({ animationDelay: `${delay}s`, animationDuration: `${dur}s` })}
    >
      <path
        d="M0 0 C-11 -20 -16 -26 -16 -34 A16 16 0 1 1 16 -34 C16 -26 11 -20 0 0 Z"
        fill={YELLOW}
      />
      <circle cx="0" cy="-34" r="6.5" fill="#fff" />
    </g>
  </g>
)

export default function Hero() {
  return (
    <section
      className="mt-3 rounded-2xl border overflow-hidden"
      style={{ borderColor: 'var(--rd-line)', background: 'var(--rd-card)' }}
      aria-label="CampusRide — campus rides, the Nigerian way"
    >
      <style>{`
        .cr-scene { display:block; width:100%; height:auto; }
        .cr-vehicle { animation: cr-drive var(--dur,18s) linear infinite; animation-delay: var(--delay,0s); will-change: transform; }
        @keyframes cr-drive { from { transform: translateX(430px); } to { transform: translateX(-240px); } }
        .cr-pin { animation: cr-pin var(--dur,7s) ease-out infinite; animation-delay: var(--delay,0s); opacity: 0; }
        @keyframes cr-pin { 0% { opacity: 0; transform: translateY(6px); } 18% { opacity: .75; } 55% { opacity: .55; } 100% { opacity: 0; transform: translateY(-38px); } }
        .cr-cloud { animation: cr-cloud 46s linear infinite; }
        @keyframes cr-cloud { from { transform: translateX(40px); } to { transform: translateX(-440px); } }
        .cr-bump { animation: cr-bump 2.6s ease-in-out infinite; }
        @keyframes cr-bump { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-1.6px); } }
        @media (prefers-reduced-motion: reduce) {
          .cr-vehicle, .cr-pin, .cr-cloud, .cr-bump { animation: none !important; }
        }
        /* dark theme: lift the sketch lines so the skyline stays visible
           on the deep navy background. */
        .rd-dark .cr-skyline { opacity: .7; }
      `}</style>

      <svg
        className="cr-scene"
        viewBox="0 0 400 235"
        role="img"
        aria-label="Keke napep, taxi, okada and danfo bus driving past the campus on CampusRide"
      >
        {/* sky */}
        <rect width="400" height="235" fill="var(--rd-bg, #f3f1ea)" />
        {/* drifting cloud (sketch style) */}
        <g
          className="cr-cloud"
          opacity=".5"
          stroke="var(--rd-mut, #5d6882)"
          strokeWidth="2"
          fill="none"
          strokeLinecap="round"
          strokeDasharray="7 5"
        >
          <path d="M70 40 h34 M64 47 h46 M74 54 h26" />
        </g>

        {/* hand-sketched campus skyline */}
        <g
          className="cr-skyline"
          stroke="var(--rd-mut, #5d6882)"
          strokeWidth="2"
          fill="none"
          opacity=".45"
          strokeLinecap="round"
          strokeDasharray="6 4"
        >
          {/* library block + dome (Chapel of Power) */}
          <rect x="52" y="86" width="58" height="52" rx="4" />
          <path d="M148 138 v-30 a26 26 0 0 1 52 0 v30" />
          <path d="M170 108 v-14" />
          <circle cx="170" cy="90" r="3.5" />
          {/* faculty blocks */}
          <rect x="220" y="98" width="46" height="40" rx="3" />
          <rect x="276" y="84" width="40" height="54" rx="3" />
          <path d="M276 100 h40 M276 116 h40" />
          {/* flag pole */}
          <path d="M352 138 V78" />
          <path d="M352 80 l22 7 -22 7z" fill="var(--rd-mut, #5d6882)" stroke="none" opacity=".8" />
          {/* trees */}
          <path d="M30 138 c0-16 8-24 8-24 M38 114 c-10 2 -18 -6 -16 -14 c8 -6 18 -2 16 14z" />
          <path d="M330 138 v-16 m0 0 c-12 0 -14 -12 -4 -16 c10 -4 16 6 4 16z" />
        </g>

        {/* road */}
        <rect y="150" width="400" height="60" fill={NAVY} />
        <rect y="150" width="400" height="4" fill="#fff" opacity=".25" />
        <g stroke="#fff" strokeWidth="5" strokeDasharray="26 20" opacity=".85">
          <line x1="0" y1="182" x2="400" y2="182" />
        </g>

        {/* floating pins above the road */}
        <g transform="translate(0,150)">
          <Pin x={88} delay={0.5} dur={7} />
          <Pin x={208} delay={3.2} dur={8} />
          <Pin x={318} delay={5.6} dur={7.5} />
        </g>

        {/* vehicles: outer g = lane placement (SVG attribute), inner g =
            CSS drive animation — kept separate because a CSS transform
            overrides the transform attribute. Back lane (small, slow) →
            front lane (big, fast). */}
        <g transform="translate(0,138) scale(.52)">
          <g className="cr-vehicle" style={cssVars({ '--dur': '30s', '--delay': '-4s' })}>
            {Danfo}
          </g>
        </g>
        <g transform="translate(0,150) scale(.62)">
          <g className="cr-vehicle" style={cssVars({ '--dur': '22s', '--delay': '-13s' })}>
            {Taxi}
          </g>
        </g>
        <g transform="translate(0,168) scale(.72)">
          <g className="cr-vehicle" style={cssVars({ '--dur': '16s', '--delay': '-2s' })}>
            <g className="cr-bump">{Keke}</g>
          </g>
        </g>
        <g transform="translate(0,164) scale(.8)">
          <g className="cr-vehicle" style={cssVars({ '--dur': '11s', '--delay': '-6s' })}>
            {Okada}
          </g>
        </g>
      </svg>

      {/* copy + CTA */}
      <div className="px-4 pt-3 pb-4">
        <h1
          className="rd-serif font-bold text-[21px] leading-tight m-0 mb-1"
          style={{ color: 'var(--rd-ink)' }}
        >
          Campus rides, the Nigerian way.
        </h1>
        <p className="text-[13px] leading-relaxed m-0" style={{ color: 'var(--rd-mut)' }}>
          Keke napeps, campus taxis and shuttles — fixed university fares
          (₦150/₦200 per passenger), drivers you can hold accountable, and
          every trip live on the campus map.
        </p>
        <div className="flex gap-2 mt-3">
          <a
            href="#join"
            className="flex-1 text-center rounded-[12px] px-3 py-3 text-[15px] font-bold no-underline"
            style={{ background: 'var(--rd-acc, #f2a900)', color: 'var(--rd-onacc, #1a1400)' }}
          >
            Join CampusRide — free
          </a>
          <a
            href="#how"
            className="flex-1 text-center rounded-[12px] px-3 py-3 text-[15px] font-semibold no-underline border"
            style={{
              borderColor: 'var(--rd-line)',
              color: 'var(--rd-ink)',
              background: 'var(--rd-card)',
            }}
          >
            How it works
          </a>
        </div>
      </div>
    </section>
  )
}
