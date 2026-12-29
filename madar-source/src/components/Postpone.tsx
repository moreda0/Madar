import { useState } from 'react'
import { useUserMap } from '../lib/access'
import { canAcceptPostpone, goodPostpone, latestPostpone, POSTPONE_DAYS, POSTPONE_MAX, postponeState, REASON_MIN } from '../lib/postpone'
import { useStore, useUI } from '../lib/store'
import type { Task } from '../lib/types'
import { fmtDay, fmtTime, fromLocalInput, toLocalInput } from '../lib/utils'
import { Icon } from './Icon'

const when = (iso: string) => <>{fmtDay(iso)} · <span className="num">{fmtTime(iso)}</span></>
const nextDay = (iso: string) => new Date(Date.parse(iso) + 864e5).toISOString()

/** Putting the deadline off with a reason, for the person doing the task; what was put off so far, for everyone who sees it */
export function PostponeCard({ task }: { task: Task }) {
  const me = useStore((s) => s.currentUserId)!
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const postponeTask = useStore((s) => s.postponeTask)
  const acceptPostpone = useStore((s) => s.acceptPostpone)
  const toast = useUI((s) => s.toast)
  const users = useUserMap()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState<string>()
  const [reason, setReason] = useState('')

  const list = task.postpones ?? []
  const can = postponeState({ units, memberships }, me, task)
  const accept = canAcceptPostpone({ units, memberships }, me, task)
  const lead = users[task.creatorId]?.name
  if (!can && !list.length) return null

  const date = to ?? (task.dueAt && nextDay(task.dueAt))
  const ready = !!task.dueAt && goodPostpone(task.dueAt, date) && reason.trim().length >= REASON_MIN

  return (
    <section className="card stack" style={{ padding: 14, gap: 10 }} aria-label="تأجيل الميعاد">
      {list.length > 0 && <h3>اتأجلت {list.length === 1 ? 'مرة' : list.length === 2 ? 'مرتين' : `${list.length} مرات`}</h3>}
      {list.map((p) => (
        <div key={p.id} style={{ fontSize: 14 }}>
          <div className="muted" style={{ fontSize: 12 }}>{users[p.by]?.name ?? '—'}: من {when(p.from)} لـ {when(p.to)}</div>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{p.reason}</div>
          {p.okBy && <div className="muted" style={{ fontSize: 12 }}><Icon name="check" size={12} /> السبب اتقبل من {users[p.okBy]?.name ?? '—'}</div>}
        </div>
      ))}
      {task.agreedDue && !task.peer && (
        <small className="soft">الدرجة لسه بتتحسب على الميعاد الأصلي: {when(task.agreedDue)}{accept ? '. لو السبب مقنع، اقبله والميعاد الجديد هو اللي هيتحسب' : ''}</small>
      )}
      {accept && (
        <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => { acceptPostpone(task.id, me); toast({ title: 'اتقبل السبب', body: 'الميعاد الجديد هو اللي بيتحسب', tone: 'ok' }) }}>
          <Icon name="check" size={18} /> السبب مقبول
        </button>
      )}

      {can && (can.late || !can.left) && (
        <small className="soft">{can.late ? 'الميعاد فات، فمش هينفع تأجله' : `أجّلتها ${POSTPONE_MAX === 2 ? 'مرتين' : `${POSTPONE_MAX} مرات`}، وده الحد الأقصى`}. لو محتاج وقت، اكتب تعليق لـ {lead ?? 'المدير'}.</small>
      )}
      {can && !can.late && can.left > 0 && !open && (
        <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}><Icon name="clock" size={18} /> أجّل الميعاد</button>
      )}
      {can && !can.late && can.left > 0 && open && task.dueAt && (
        <form
          className="stack"
          style={{ gap: 10 }}
          onSubmit={(e) => {
            e.preventDefault()
            if (!ready || !date) return
            const done = postponeTask(task.id, date, reason, me)
            toast(done ? { title: 'اتأجل الميعاد', body: `السبب وصل لـ ${lead ?? 'المدير'}`, tone: 'ok' } : { title: 'الميعاد ما اتأجلش', body: 'الميعاد فات أو اتغيّر، راجع المهمة', tone: 'warn' })
            setOpen(false); setTo(undefined); setReason('')
          }}
        >
          <label className="field">
            <span>الميعاد الجديد</span>
            <input className="input" type="datetime-local" required min={toLocalInput(task.dueAt)} max={toLocalInput(latestPostpone(task.dueAt))} value={toLocalInput(date)} onChange={(e) => setTo(fromLocalInput(e.target.value) ?? '')} />
            {!goodPostpone(task.dueAt, date) && <small className="tone-late">اختار ميعاد بعد الحالي، وبحد أقصى {POSTPONE_DAYS} أيام</small>}
          </label>
          <label className="field">
            <span>سبب التأجيل</span>
            <textarea className="textarea" autoFocus required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثلاً: مستني رد المورد على السعر" />
          </label>
          <small className="soft">
            {can.left === 1 ? 'دي آخر مرة تقدر تأجل فيها المهمة دي' : `تقدر تأجل المهمة دي ${can.left === 2 ? 'مرتين' : `${can.left} مرات`} بس`}.
            {!task.peer && ` درجتك هتفضل على الميعاد الأصلي لحد ما ${lead ?? 'المدير'} يقبل السبب.`}
          </small>
          <div className="row">
            <button className="btn primary" disabled={!ready}>أجّل</button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>إلغاء</button>
          </div>
        </form>
      )}
    </section>
  )
}
