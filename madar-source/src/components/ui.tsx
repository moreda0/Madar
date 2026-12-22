import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useStore, useUI } from '../lib/store'
import { useMyCompanies } from '../lib/access'
import type { Company, User } from '../lib/types'
import { hexA, ink } from '../lib/utils'
import { Icon } from './Icon'
import { g } from '../lib/words'

export function Overlay({ onClose, children, kind = 'modal', label }: { onClose: () => void; children: ReactNode; kind?: 'modal' | 'drawer'; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const el = box.current!
    const before = document.activeElement as HTMLElement | null
    if (!el.contains(before)) el.focus()
    // the keyboard stays inside the open window, and only the top one answers
    const onKey = (e: KeyboardEvent) => {
      const open = document.querySelectorAll('.overlay')
      if (open[open.length - 1] !== el.parentElement) return
      if (e.key === 'Escape') { close.current(); return }
      if (e.key !== 'Tab') return
      const items = [...el.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled):not([hidden]), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')].filter((x) => x.offsetParent)
      if (!items.length) { e.preventDefault(); return }
      const at = document.activeElement
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey ? at === first || at === el || !el.contains(at) : at === last || !el.contains(at)) { e.preventDefault(); (e.shiftKey ? last : first).focus() }
    }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
      before?.focus?.()
    }
  }, [])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} tabIndex={-1} style={{ outline: 'none' }} className={kind} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  )
}

export function Avatar({ user, size }: { user?: User; size?: 'sm' | 'lg' }) {
  return (
    <span className={`avatar ${size ?? ''}`} title={user?.name}>
      {user?.initials ?? '؟'}
    </span>
  )
}

export function CompanyTag({ company }: { company?: Company }) {
  if (!company) return null
  return (
    <span className="pill" style={{ background: hexA(company.color, 0.12), color: ink(company.color) }}>
      <span className="cdot" style={{ background: company.color }} />
      {company.short}
    </span>
  )
}

export function CompanyChips() {
  const companies = useMyCompanies()
  const filter = useUI((s) => s.companyFilter)
  const setFilter = useUI((s) => s.setCompanyFilter)
  if (companies.length < 2) return null
  return (
    <div className="chips" role="group" aria-label="فلتر الشركات">
      <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>
        كل الشركات
      </button>
      {companies.map((c) => {
        const on = filter === c.id
        return (
          <button
            key={c.id}
            className="chip"
            aria-pressed={on}
            onClick={() => setFilter(on ? 'all' : c.id)}
            style={on ? { background: ink(c.color), color: '#FFFFFF', borderColor: ink(c.color), fontWeight: 600 } : { borderColor: hexA(c.color, 0.45), color: ink(c.color) }}
          >
            {c.short}
          </button>
        )
      })}
    </div>
  )
}

export function Ring({ value, total, size = 92, label, color = 'var(--cyan-2)' }: { value: number; total: number; size?: number; label?: string; color?: string }) {
  const r = size / 2 - 8
  const c = 2 * Math.PI * r
  const pct = total ? value / total : 0
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label ?? `${value} من ${total}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(139,76,168,0.12)" strokeWidth="9" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${pct * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        style={{ transition: 'stroke-dasharray .5s ease' }}
      />
      <text x={size / 2} y={size / 2 + 7} textAnchor="middle" fill="#16101B" fontFamily="Readex Pro" fontSize={size / 4.2} fontWeight="700">
        {value}/{total}
      </text>
    </svg>
  )
}

export function Stars({ value, onChange, size = 18, label }: { value: number; onChange?: (v: number) => void; size?: number; label?: string }) {
  return (
    <span className="row" style={{ gap: 2 }} role={onChange ? 'radiogroup' : 'img'} aria-label={label ?? `${value} من 5`}>
      {[1, 2, 3, 4, 5].map((n) =>
        onChange ? (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} من 5`} onClick={() => onChange(n)}
            style={{ background: 'none', border: 0, padding: 4, cursor: 'pointer', color: n <= value ? '#B45309' : 'rgba(139,76,168,0.25)' }}>
            <svg width={size + 6} height={size + 6} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
          </button>
        ) : (
          <svg key={n} width={size} height={size} viewBox="0 0 24 24" fill={n <= value ? '#B45309' : 'rgba(139,76,168,0.2)'} aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
        ),
      )}
    </span>
  )
}

export function Toasts() {
  const toasts = useUI((s) => s.toasts)
  const dismiss = useUI((s) => s.dismissToast)
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone ?? ''}`}>
          <span className="ic">
            <Icon name={t.tone === 'ok' ? 'check' : t.tone === 'warn' ? 'alert' : 'bell'} size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 14 }}>{t.title}</div>
            {t.body && <div className="soft" style={{ fontSize: 13 }}>{t.body}</div>}
          </div>
          <button className="btn ghost icon sm" onClick={() => dismiss(t.id)} aria-label="إغلاق">
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </div>
  )
}

export function Empty({ icon = 'sparkle', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={32} />
      <div style={{ fontSize: 15, color: 'var(--soft)' }}>{title}</div>
      {children}
    </div>
  )
}

export function useUnreadCount() {
  const me = useStore((s) => s.currentUserId)
  return useStore((s) => s.notifications.filter((n) => n.userId === me && !n.read).length)
}

export function ConfirmDialog() {
  const req = useUI((s) => s.confirmReq)
  return req && <Confirm key={req.message} req={req} />
}

function Confirm({ req }: { req: NonNullable<ReturnType<typeof useUI.getState>['confirmReq']> }) {
  const [typed, setTyped] = useState('')
  const ready = !req.word || typed.trim() === req.word.trim()
  return (
    <Overlay onClose={() => req.resolve(false)} label="تأكيد">
      <div className="stack" style={{ gap: 18 }}>
        <h2 style={{ lineHeight: 1.5 }}>{req.message}</h2>
        {req.word && (
          <label className="field"><span>{g('للتأكيد اكتبي: ')}<b style={{ userSelect: 'all' }}>{req.word}</b></span>
            <input className="input" autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={() => req.resolve(false)}>لأ</button>
          <button className="btn danger" autoFocus={!req.word} disabled={!ready} onClick={() => req.resolve(true)}>{g('أيوه، كمّلي')}</button>
        </div>
      </div>
    </Overlay>
  )
}
