// CampusRide brand lockup — theme-aware (light/dark), no image files.
// The keke-napep-in-a-C mark drawn as inline SVG + the wordmark:
// "Campus" in the theme ink colour, "Ride" in the single brand accent.
// Used in the header on every screen, light and dark alike.

const MARK = 40

export default function CampusRideLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 select-none" aria-label="CampusRide">
      <svg
        width={MARK}
        height={MARK}
        viewBox="0 0 512 512"
        role="img"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="8" y="8" width="496" height="496" rx="112" fill="#0e6b3f" />
        {/* C-road */}
        <g transform="translate(256,256) scale(.82) translate(-256,-256)">
          <path
            d="M 352.4 141.1 A 150 150 0 1 0 352.4 370.9"
            fill="none"
            stroke="#ffffff"
            strokeWidth="64"
            strokeLinecap="round"
          />
          <path
            d="M 352.4 141.1 A 150 150 0 1 0 352.4 370.9"
            fill="none"
            stroke="#0e6b3f"
            strokeWidth="7"
            strokeDasharray="20 24"
            opacity=".95"
          />
          {/* keke napep */}
          <rect x="190" y="202" width="132" height="10" rx="5" fill="#fff" />
          <rect x="196" y="208" width="120" height="78" rx="16" fill="#fff" />
          <rect x="282" y="216" width="26" height="38" rx="9" fill="#0e6b3f" />
          <circle cx="312" cy="230" r="5" fill="#fff" />
          <circle cx="232" cy="298" r="16" fill="#fff" />
          <circle cx="232" cy="298" r="6.5" fill="#0e6b3f" />
          <circle cx="300" cy="298" r="16" fill="#fff" />
          <circle cx="300" cy="298" r="6.5" fill="#0e6b3f" />
          <path d="M318 262 L331 291" stroke="#fff" strokeWidth="7" strokeLinecap="round" />
          <path d="M324 258 L340 252" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
          <circle cx="336" cy="296" r="10.5" fill="#fff" />
          <circle cx="336" cy="296" r="4.5" fill="#0e6b3f" />
          <g stroke="#fff" strokeWidth="9" strokeLinecap="round">
            <line x1="148" y1="238" x2="176" y2="238" opacity=".95" />
            <line x1="138" y1="256" x2="170" y2="256" opacity=".55" />
            <line x1="150" y1="274" x2="176" y2="274" opacity=".3" />
          </g>
        </g>
      </svg>
      {!compact && (
        <span
          className="rd-serif leading-none"
          style={{ color: 'var(--rd-ink, #171a20)' }}
        >
          <span style={{ fontWeight: 800, fontSize: 21 }}>Campus</span>
          <span style={{ fontWeight: 800, fontSize: 21, color: 'var(--rd-brand, #0e6b3f)' }}>
            Ride
          </span>
        </span>
      )}
    </span>
  )
}
