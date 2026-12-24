import { useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { roleIn, useUserMap, watchedBy } from '../lib/access'
import type { Company, Leave } from '../lib/types'
import { fmtShortDate } from '../lib/utils'
import { Avatar, Overlay } from './ui'
import { Icon } from './Icon'
import { g } from '../lib/words'

export const LEAVE_TYPES = ['اعتيادي', 'مرضي', 'عارضة', 'مأمورية', 'من غير مرتب']
const STATUS: Record<NonNullable<Leave['status']>, { t: string; c: string }> = {
  pending: { t: 'مستنية موافقة', c: 'var(--amber)' },
  approved: { t: 'موافق عليها', c: 'var(--green)' },
  rejected: { t: 'مرفوضة', c: 'var(--rose)' },
}
const lastDay = (l: Leave) => new Date(Date.parse(l.to) - 1)
const range = (l: Leave) => (fmtShortDate(l.from) === fmtShortDate(lastDay(l)) ? fmtShortDate(l.from) : `${fmtShortDate(l.from)} لـ ${fmtShortDate(lastDay(l))}`)

/** Ask for time off, and (for whoever leads people here) answer their requests */
export function LeavesCard({ company }: { company: Company }) {
  const me = useStore((s) => s.currentUserId)!
  const leaves = useStore((s) => s.leaves)
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const decide = useStore((s) => s.decideLeave)
  const removeLeave = useStore((s) => s.removeLeave)
  const users = useUserMap()
  const [asking, setAsking] = useState(false)
  const readOnly = roleIn(memberships, me, company.id) === 'viewer'
  const team = new Set(watchedBy({ units, memberships }, me, company.id).map((m) => m.userId))
  const here = leaves.filter((l) => l.companyId === company.id && l.userId)
  const waiting = here.filter((l) => l.status === 'pending' && team.has(l.userId!)).sort((a, b) => a.from.localeCompare(b.from))
  const now = new Date().toISOString()
  const upcoming = here.filter((l) => (l.status ?? 'approved') === 'approved' && l.userId !== me && team.has(l.userId!) && l.to > now).sort((a, b) => a.from.localeCompare(b.from)).slice(0, 8)
  const mine = here.filter((l) => l.userId === me).sort((a, b) => b.from.localeCompare(a.from)).slice(0, 8)

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="card-head" style={{ marginBottom: 0 }}>
        <h3>الإجازات</h3>
        <span className="spacer" />
        <button className="btn sm" onClick={() => setAsking(true)}><Icon name="plus" size={16} />{g(' اطلبي إجازة')}</button>
      </div>

      {waiting.length > 0 && <div className="soft" style={{ fontSize: 13, fontWeight: 600 }}>{readOnly ? 'مستنية رد المدير' : 'مستنية ردك'}</div>}
      {waiting.map((l) => (
        <div key={l.id} className="row wrap" style={{ gap: 10 }}>
          <Avatar user={users[l.userId!]} size="sm" />
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontWeight: 600 }}>{users[l.userId!]?.name}</div>
            <div className="soft" style={{ fontSize: 13 }}>{l.type} · {range(l)}{l.note ? ` · ${l.note}` : ''}</div>
          </div>
          {!readOnly && <><button className="btn primary sm" onClick={() => decide(l.id, true, me)}>موافقة</button>
          <button className="btn ghost sm" onClick={() => decide(l.id, false, me)}>رفض</button></>}
        </div>
      ))}

      {upcoming.length > 0 && <div className="soft" style={{ fontSize: 13, fontWeight: 600 }}>إجازات الفريق الجاية</div>}
      {upcoming.map((l) => <div key={l.id}>{users[l.userId!]?.name} <span className="soft" style={{ fontSize: 13 }}>· {l.type} · {range(l)}</span></div>)}
      {upcoming.length > 0 && mine.length > 0 && <div className="soft" style={{ fontSize: 13, fontWeight: 600 }}>إجازاتي</div>}

      {!mine.length && !waiting.length && !upcoming.length && <span className="muted" style={{ fontSize: 14 }}>مفيش إجازات مسجلة.</span>}
      {mine.map((l) => {
        const st = STATUS[l.status ?? 'approved']
        return (
          <div key={l.id} className="row" style={{ gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>{l.type} <span className="soft" style={{ fontSize: 13 }}>· {range(l)}{l.source === 'odoo' ? ' · أودو' : ''}</span></div>
            <span style={{ color: st.c, fontSize: 13 }}>{st.t}</span>
            {l.status === 'pending' && l.source === 'madar' && <button className="btn ghost icon sm" aria-label="إلغاء الطلب" onClick={async () => (await ask('نلغي طلب الإجازة؟')) && removeLeave(l.id)}><Icon name="close" size={16} /></button>}
          </div>
        )
      })}
      {asking && <AskLeave company={company} self={roleIn(memberships, me, company.id) === 'admin'} onClose={() => setAsking(false)} />}
    </div>
  )
}

function AskLeave({ company, self, onClose }: { company: Company; self: boolean; onClose: () => void }) {
  const me = useStore((s) => s.currentUserId)!
  const askLeave = useStore((s) => s.askLeave)
  const toast = useUI((s) => s.toast)
  const today = new Date().toLocaleDateString('en-CA')
  const [type, setType] = useState(LEAVE_TYPES[0])
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [note, setNote] = useState('')
  return (
    <Overlay onClose={onClose} label="طلب إجازة">
      <form
        className="stack"
        style={{ gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          const end = new Date(`${to < from ? from : to}T00:00`)
          end.setDate(end.getDate() + 1) // up to the end of the last day
          askLeave({ companyId: company.id, type, from: new Date(`${from}T00:00`).toISOString(), to: end.toISOString(), note: note.trim() || undefined }, me)
          toast(self ? { title: 'اتسجلت الإجازة', tone: 'ok' } : { title: 'الطلب راح لمديرك', body: 'هيوصلك تنبيه أول ما يرد', tone: 'ok' })
          onClose()
        }}
      >
        <h2>طلب إجازة من {company.short}</h2>
        <label className="field"><span>النوع</span>
          <select className="select" value={type} onChange={(e) => setType(e.target.value)}>{LEAVE_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
        </label>
        <div className="grid grid-2" style={{ gap: 10 }}>
          <label className="field"><span>من يوم</span><input className="input" type="date" required value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value) }} /></label>
          <label className="field"><span>لحد يوم</span><input className="input" type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <label className="field"><span>ملاحظة (اختياري)</span><input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
          <button className="btn primary">{self ? g('سجليها') : g('ابعتي الطلب')}</button>
        </div>
      </form>
    </Overlay>
  )
}
