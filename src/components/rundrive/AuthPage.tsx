'use client'

// Shared shell for /signin and /signup — a single, quiet card on a plain
// page. No hero, no animations, no marketing copy: a wordmark, the fields
// the account needs, one button, and one link.
import { useState } from 'react'
import CampusRideLogo from '@/components/rundrive/Logo'

const YEAR = new Date().getFullYear()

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
    /* private mode */
  }
}

const inputStyle: React.CSSProperties = {
  background: 'var(--rd-bg)',
  border: '1px solid var(--rd-line)',
  color: 'var(--rd-ink)',
}

function Field({
  label,
  ...rest
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="block text-[13px] font-semibold mb-1.5" style={{ color: 'var(--rd-ink)' }}>
        {label}
      </span>
      <input
        {...rest}
        className="w-full py-2.5 px-3 rounded-[10px] text-[15px] outline-none focus:border-[var(--rd-brand)]"
        style={inputStyle}
      />
    </label>
  )
}

function Submit({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full rounded-[10px] px-4 py-3 font-bold text-[15px] cursor-pointer disabled:opacity-50"
      style={{ background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }}
    >
      {busy ? 'Please wait…' : children}
    </button>
  )
}

type OtpState =
  | { step: 'idle' }
  | { step: 'code'; name: string; channel: string; devCode?: string }

export default function AuthPage({ mode }: { mode: 'signin' | 'signup' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  // ---- form state ----
  const [handle, setHandle] = useState('') // matric number OR name
  const [pin, setPin] = useState('')
  const [name, setName] = useState('')
  const [matric, setMatric] = useState('')
  const [staffId, setStaffId] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [as, setAs] = useState<'rider' | 'driver' | 'staff'>('rider')
  // ---- forgot-PIN (OTP) flow ----
  const [forgot, setForgot] = useState(false)
  const [forgotName, setForgotName] = useState('')
  const [otp, setOtp] = useState<OtpState>({ step: 'idle' })
  const [code, setCode] = useState('')
  const [newPin, setNewPin] = useState('')

  // Server answers (5xx) can carry internal error details — never show
  // them raw. A 4xx carries a real user-facing message ("Wrong PIN…").
  const errText = (res: Response, fallback: string) =>
    res.status >= 500
      ? 'CampusRide hit a snag on our side. Please try again in a moment.'
      : fallback

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setOk('')
    setBusy(true)
    try {
      let body: Record<string, unknown>
      if (mode === 'signin') {
        const v = handle.trim()
        // A matriculation number contains slashes (RUN/ACC/23/12345);
        // everything else signs in by name.
        body = v.includes('/')
          ? { matricNo: v, pin }
          : { name: v, pin, mode: 'signin' }
      } else {
        if (pin.length < 4) throw new Error('PIN must be at least 4 characters')
        if (pin !== confirmPin) throw new Error('PINs do not match')
        body =
          as === 'rider'
            ? { role: 'rider', mode: 'signup', name, matricNo: matric, pin }
            : as === 'driver'
              ? { role: 'driver', mode: 'signup', name, pin }
              : { role: 'staff', mode: 'signup', name, staffId, pin }
      }
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(errText(res, data.error || 'Sign in failed'))
        return
      }
      if (data.token) {
        writeLS('rd_tok', data.token)
        // Transport staff land straight on the admin dashboard.
        if (data.isAdmin) writeLS('rd_role', 'admin')
      }
      window.location.replace('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  // ---- forgot-PIN step 1: request the code ----
  const requestCode = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const res = await fetch('/api/auth/otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: forgotName.trim() }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(errText(res, data.error || 'Could not send the code'))
        return
      }
      setOtp({ step: 'code', name: forgotName.trim(), channel: data.channel ?? '', devCode: data.devCode })
    } catch {
      setError('Could not send the code')
    } finally {
      setBusy(false)
    }
  }

  // ---- forgot-PIN step 2: verify + set the new PIN ----
  const resetPin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const res = await fetch('/api/auth/reset', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: otp.step === 'code' ? otp.name : '', otp: code, pin: newPin }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(errText(res, data.error || 'Could not reset the PIN'))
        return
      }
      setOk('PIN updated — sign in with it now.')
      setForgot(false)
      setOtp({ step: 'idle' })
      setCode('')
      setNewPin('')
    } catch {
      setError('Could not reset the PIN')
    } finally {
      setBusy(false)
    }
  }

  const dark = readLS('rd_theme') === 'dark'

  return (
    <div
      className={`rd ${dark ? 'rd-dark' : ''} rd-body min-h-screen grid place-items-center px-4`}
      style={{ background: 'var(--rd-bg)', color: 'var(--rd-ink)' }}
    >
      <main className="w-full" style={{ maxWidth: 400 }}>
        <div className="flex justify-center mb-6">
          <CampusRideLogo />
        </div>

        {!forgot ? (
          <form
            onSubmit={submit}
            className="rounded-2xl p-5"
            style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
          >
            <h1 className="rd-serif font-bold text-[19px] m-0 mb-3">
              {mode === 'signin' ? 'Sign in' : 'Create account'}
            </h1>

            {mode === 'signin' ? (
              <>
                <div className="flex flex-col gap-3">
                  <Field
                    label="Matric number or name"
                    value={handle}
                    maxLength={40}
                    autoComplete="username"
                    placeholder="RUN/ACC/23/12345"
                    onChange={(e) => setHandle(e.target.value)}
                  />
                  <Field
                    label="PIN"
                    type="password"
                    value={pin}
                    maxLength={40}
                    autoComplete="current-password"
                    placeholder="••••"
                    onChange={(e) => setPin(e.target.value)}
                  />
                </div>
                <Submit busy={busy}>Sign in</Submit>
                <button
                  type="button"
                  className="mt-2 w-full text-[13px] underline cursor-pointer bg-transparent border-0 p-0"
                  style={{ color: 'var(--rd-mut)' }}
                  onClick={() => {
                    setForgot(true)
                    setError('')
                    setOk('')
                  }}
                >
                  Forgot PIN?
                </button>
              </>
            ) : (
              <>
                <div
                  className="flex rounded-full border p-[3px] mb-3"
                  style={{ borderColor: 'var(--rd-line)' }}
                >
                  {([
                    ['rider', 'Student'],
                    ['driver', 'Driver'],
                    ['staff', 'Staff'],
                  ] as const).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setAs(v)}
                      className="flex-1 rounded-full px-2 py-1.5 text-[13px] font-semibold cursor-pointer"
                      style={
                        as === v
                          ? { background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }
                          : { color: 'var(--rd-mut)', background: 'transparent', border: 0 }
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-col gap-3">
                  <Field
                    label="Full name"
                    value={name}
                    maxLength={40}
                    autoComplete="name"
                    placeholder="Ada Okafor"
                    onChange={(e) => setName(e.target.value)}
                  />
                  {as === 'rider' && (
                    <Field
                      label="Matric number"
                      value={matric}
                      maxLength={40}
                      autoCapitalize="characters"
                      placeholder="RUN/ACC/23/12345"
                      onChange={(e) => setMatric(e.target.value)}
                    />
                  )}
                  {as === 'staff' && (
                    <Field
                      label="Staff ID"
                      value={staffId}
                      maxLength={40}
                      autoCapitalize="characters"
                      placeholder="RUN/DRIVE/1234"
                      onChange={(e) => setStaffId(e.target.value)}
                    />
                  )}
                  <Field
                    label="PIN (4+ characters)"
                    type="password"
                    value={pin}
                    maxLength={40}
                    autoComplete="new-password"
                    placeholder="••••"
                    onChange={(e) => setPin(e.target.value)}
                  />
                  <Field
                    label="Confirm PIN"
                    type="password"
                    value={confirmPin}
                    maxLength={40}
                    autoComplete="new-password"
                    placeholder="••••"
                    onChange={(e) => setConfirmPin(e.target.value)}
                  />
                </div>
                <Submit busy={busy}>Create account</Submit>
              </>
            )}

            {error && (
              <p className="text-[13px] mt-2 mb-0" style={{ color: 'var(--rd-bad)' }}>
                {error}
              </p>
            )}
            {ok && (
              <p className="text-[13px] mt-2 mb-0" style={{ color: 'var(--rd-ok)' }}>
                {ok}
              </p>
            )}

            <p className="text-[13px] mt-3 mb-0 text-center" style={{ color: 'var(--rd-mut)' }}>
              {mode === 'signin' ? (
                <>
                  New here?{' '}
                  <a className="underline font-semibold" href="/signup" style={{ color: 'var(--rd-brand)' }}>
                    Create account
                  </a>
                </>
              ) : (
                <>
                  Already registered?{' '}
                  <a className="underline font-semibold" href="/signin" style={{ color: 'var(--rd-brand)' }}>
                    Sign in
                  </a>
                </>
              )}
            </p>
          </form>
        ) : (
          <form
            onSubmit={otp.step === 'idle' ? requestCode : resetPin}
            className="rounded-2xl p-5"
            style={{ background: 'var(--rd-card)', border: '1px solid var(--rd-line)' }}
          >
            <h1 className="rd-serif font-bold text-[19px] m-0 mb-1">Reset PIN</h1>
            {otp.step === 'idle' ? (
              <>
                <p className="text-[13px] mt-0 mb-3" style={{ color: 'var(--rd-mut)' }}>
                  We send a 6-digit code to the email or phone on your account.
                </p>
                <Field
                  label="Your full name"
                  value={forgotName}
                  maxLength={40}
                  placeholder="Ada Okafor"
                  onChange={(e) => setForgotName(e.target.value)}
                />
                <Submit busy={busy}>Send code</Submit>
              </>
            ) : (
              <>
                <p className="text-[13px] mt-0 mb-3" style={{ color: 'var(--rd-mut)' }}>
                  Code sent by {otp.channel === 'email' ? 'email' : 'SMS'}
                  {otp.devCode ? (
                    <>
                      {' '}
                      · demo mode: use <b style={{ color: 'var(--rd-ink)' }}>{otp.devCode}</b>
                    </>
                  ) : null}
                  .
                </p>
                <div className="flex flex-col gap-3">
                  <Field
                    label="6-digit code"
                    value={code}
                    maxLength={6}
                    inputMode="numeric"
                    placeholder="123456"
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <Field
                    label="New PIN (4+ characters)"
                    type="password"
                    value={newPin}
                    maxLength={40}
                    autoComplete="new-password"
                    placeholder="••••"
                    onChange={(e) => setNewPin(e.target.value)}
                  />
                </div>
                <Submit busy={busy}>Set new PIN</Submit>
              </>
            )}
            {error && (
              <p className="text-[13px] mt-2 mb-0" style={{ color: 'var(--rd-bad)' }}>
                {error}
              </p>
            )}
            <button
              type="button"
              className="mt-2 w-full text-[13px] underline cursor-pointer bg-transparent border-0 p-0"
              style={{ color: 'var(--rd-mut)' }}
              onClick={() => {
                setForgot(false)
                setOtp({ step: 'idle' })
                setError('')
              }}
            >
              Back to sign in
            </button>
          </form>
        )}

        <p
          className="text-center text-[12px] mt-6 mb-0"
          style={{ color: 'var(--rd-mut)' }}
        >
          © {YEAR} CampusRide · Redeemer&rsquo;s University
        </p>
      </main>
    </div>
  )
}
