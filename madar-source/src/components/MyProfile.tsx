import { useState } from 'react'
import { useStore, useUI } from '../lib/store'
import { useMe } from '../lib/access'
import { cleanPhone, waNumber } from '../lib/whatsapp'
import { Avatar, Overlay } from './ui'
import { Icon } from './Icon'

/** Opened from a person's own picture. Their WhatsApp number is the one thing they change here; the rest is the admin's */
export function MyProfile({ role, onClose }: { role: string; onClose: () => void }) {
  const me = useMe()!
  const users = useStore((s) => s.users)
  const updateUser = useStore((s) => s.updateUser)
  const toast = useUI((s) => s.toast)
  const [phone, setPhone] = useState(me.phone ?? '')
  const [error, setError] = useState<string>()

  const save = () => {
    const n = cleanPhone(phone)
    if (!n) return setError('الرقم مش مظبوط. اكتبه زي 01012345678، ولو مش مصري ابدأ بـ + وكود البلد.')
    // the server checks this too, for people this device can't see
    if (users.some((u) => u.id !== me.id && waNumber(u.phone).slice(-10) === n.slice(-10))) return setError('الرقم ده متسجل لحد تاني في مدار.')
    if (n !== me.phone) updateUser(me.id, { phone: n })
    toast({ title: 'رقمك اتحفظ', tone: 'ok' })
    onClose()
  }

  return (
    <Overlay onClose={onClose} label="ملفي">
      <form className="stack" style={{ gap: 16 }} noValidate onSubmit={(e) => { e.preventDefault(); save() }}>
        <div className="row" style={{ gap: 12 }}>
          <Avatar user={me} size="lg" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2>{me.name}</h2>
            <div className="muted" style={{ fontSize: 13 }}>{role}</div>
          </div>
          <button type="button" className="btn ghost icon sm" onClick={onClose} aria-label="إغلاق"><Icon name="close" size={18} /></button>
        </div>
        <label className="field"><span>رقم الواتساب بتاعك</span>
          <input className="input num" dir="ltr" type="tel" inputMode="tel" autoComplete="tel" value={phone} placeholder="01xxxxxxxxx" aria-invalid={!!error} onChange={(e) => { setPhone(e.target.value); setError(undefined) }} />
        </label>
        {error && <p role="alert" style={{ margin: 0, color: 'var(--rose)', fontSize: 14 }}>{error}</p>}
        <div className="row"><button className="btn primary" disabled={!phone.trim()}>احفظ</button></div>
      </form>
    </Overlay>
  )
}
