'use client'

import type { ReactNode } from 'react'

export const naira = (n: number) => '₦' + (Number(n) || 0).toLocaleString('en-NG')

export function Panel({ children, className = '', id }: { children: ReactNode; className?: string; id?: string }) {
  return (
    <section
      id={id}
      className={`rounded-2xl border p-4 mt-3 ${className}`}
      style={{ background: 'var(--rd-card)', borderColor: 'var(--rd-line)' }}
    >
      {children}
    </section>
  )
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-snug" style={{ color: 'var(--rd-mut)' }}>{children}</p>
}

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-[13px] mt-3 mb-1" style={{ color: 'var(--rd-mut)' }}>
      {children}
    </label>
  )
}

export function Btn({
  children,
  onClick,
  disabled,
  alt = false,
  className = '',
  ariaLabel,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  alt?: boolean
  className?: string
  ariaLabel?: string
  type?: 'button' | 'submit'
}) {
  return (
    <button
      type={type}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-xl px-4 py-3.5 font-bold text-[16px] mt-3 transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${className}`}
      style={
        alt
          ? { background: 'transparent', border: '1.5px solid var(--rd-line)', color: 'var(--rd-ink)' }
          : { background: 'var(--rd-acc)', color: 'var(--rd-onacc)', border: '1.5px solid transparent' }
      }
    >
      {children}
    </button>
  )
}

export function SmallBtn({
  children,
  onClick,
  disabled,
  ghost = false,
  ariaLabel,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  ghost?: boolean
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className="rounded-lg px-3 py-2 text-[14px] font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
      style={
        ghost
          ? { background: 'transparent', border: '1.5px solid var(--rd-line)', color: 'var(--rd-ink)' }
          : { background: 'var(--rd-acc)', color: 'var(--rd-onacc)' }
      }
    >
      {children}
    </button>
  )
}

export function Avatar({ children }: { children: ReactNode }) {
  return (
    <div
      className="w-[42px] h-[42px] rounded-full flex items-center justify-center text-[20px] shrink-0"
      style={{ background: 'var(--rd-brand)', color: 'var(--rd-onbrand)' }}
    >
      {children}
    </div>
  )
}

export function Price({ children }: { children: ReactNode }) {
  return <div className="rd-serif font-extrabold text-[20px] whitespace-nowrap">{children}</div>
}
