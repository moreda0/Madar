import { useState } from 'react'
import { useStore, useUI } from '../lib/store'
import { useIsOwner } from '../lib/sync'
import { useCompanyMap, useUserMap, useVisibleTasks } from '../lib/access'
import { moveTask } from '../lib/files'
import { reviewerOf, reviews, waitsFor } from '../lib/review'
import type { Task } from '../lib/types'
import { fmtDay, fmtTime } from '../lib/utils'
import { Avatar } from './ui'
import { Icon } from './Icon'

const byHandIn = (a: Task, b: Task) => (a.submittedAt ?? '').localeCompare(b.submittedAt ?? '')

/** what is handed in and waits for the person looking: as the reviewer, or as Madar's owner */
function useWaiting(): { toReview: Task[]; toReceive: Task[] } {
  const tasks = useVisibleTasks()
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const isOwner = useIsOwner()
  const s = { memberships }
  return {
    toReview: tasks.filter((t) => waitsFor(s, t) === 'review' && reviews(s, me, t)).sort(byHandIn),
    toReceive: isOwner ? tasks.filter((t) => waitsFor(s, t) === 'receive').sort(byHandIn) : [],
  }
}

/** "it's good" and "send it back", for whoever's turn it is. Sending back asks what to fix */
export function ReviewButtons({ task }: { task: Task }) {
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const updateTask = useStore((s) => s.updateTask)
  const returnTask = useStore((s) => s.returnTask)
  const toast = useUI((s) => s.toast)
  const isOwner = useIsOwner()
  const [note, setNote] = useState<string | null>(null)
  const waits = waitsFor({ memberships }, task)
  const mine = waits === 'review' && reviews({ memberships }, me, task)
  if (!waits || !(mine || isOwner)) return null
  if (note !== null)
    return (
      <form
        className="row wrap"
        style={{ gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!note.trim()) return
          returnTask(task.id, note.trim(), me)
          toast({ title: 'رجعت للموظف', body: task.title, tone: 'ok' })
        }}
      >
        <input className="input" autoFocus style={{ flex: 1, minWidth: 180 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="إيه اللي محتاج يتعدّل؟" aria-label="إيه اللي محتاج يتعدّل" />
        <button className="btn primary" disabled={!note.trim()}>رجّعها</button>
        <button type="button" className="btn ghost" onClick={() => setNote(null)}>إلغاء</button>
      </form>
    )
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      {mine ? (
        <button className="btn primary" onClick={() => { updateTask(task.id, { reviewedAt: new Date().toISOString() }, me); toast({ title: 'اتراجعت، ومستنية الاستلام', body: task.title, tone: 'ok' }) }}><Icon name="check" size={16} /> راجعتها وتمام</button>
      ) : (
        <button className={`btn ${waits === 'receive' ? 'primary' : ''}`} onClick={async () => { if (await moveTask(task.id, 'done', me)) toast({ title: 'استلمت المهمة واتقفلت', body: task.title, tone: 'ok' }) }}><Icon name="check" size={16} /> {waits === 'receive' ? 'استلمت' : 'استلمها من غير مراجعة'}</button>
      )}
      <button className="btn" onClick={() => setNote('')}>رجّعها للتعديل</button>
    </div>
  )
}

/** The way of one task: handed in, reviewed, received */
export function ReviewSteps({ task }: { task: Task }) {
  const memberships = useStore((s) => s.memberships)
  const users = useUserMap()
  const waits = waitsFor({ memberships }, task)
  const reviewer = reviewerOf({ memberships }, task)
  const when = (at?: string) => (at ? <span className="muted" style={{ fontSize: 12 }}>{fmtDay(at)} · <span className="num">{fmtTime(at)}</span></span> : null)
  const done = task.status === 'done'
  const steps = [
    { on: !!waits || done, text: `${users[task.assigneeId ?? '']?.name ?? 'الموظف'} خلّصها وسلّمها`, at: task.submittedAt },
    ...(reviewer || task.reviewedAt ? [{ on: !!task.reviewedAt, text: `مراجعة ${users[task.reviewedBy ?? reviewer ?? '']?.name ?? 'المراجع'}`, at: task.reviewedAt }] : []),
    { on: done, text: task.receivedBy ? `استلام ${users[task.receivedBy]?.name ?? ''}` : 'الاستلام النهائي', at: done ? task.completedAt : undefined },
  ]
  return (
    <section className="card stack" style={{ padding: 14, gap: 10 }}>
      <h3>المراجعة والاستلام</h3>
      {steps.map((x) => (
        <div key={x.text} className="row" style={{ gap: 10 }}>
          <span className={`check ${x.on ? 'on' : ''}`} aria-hidden="true">{x.on && <Icon name="check" size={15} stroke={2.6} />}</span>
          <span style={{ flex: 1, fontSize: 14 }}>{x.text}<span className="sr-only">{x.on ? ' (تم)' : ' (لسه)'}</span></span>
          {x.on && when(x.at)}
        </div>
      ))}
      <ReviewButtons task={task} />
    </section>
  )
}

/** On "اليوم": one list of everything waiting for my word */
export function WaitingForMe() {
  const { toReview, toReceive } = useWaiting()
  return (
    <>
      <List title="مستنية استلامك" tasks={toReceive} />
      <List title="مستنية مراجعتك" tasks={toReview} />
    </>
  )
}

function List({ title, tasks }: { title: string; tasks: Task[] }) {
  const users = useUserMap()
  const companies = useCompanyMap()
  if (!tasks.length) return null
  return (
    <section className="card stack" style={{ gap: 0 }}>
      <div className="card-head" style={{ marginBottom: 4 }}><h2>{title}</h2><span className="num muted">{tasks.length}</span></div>
      {tasks.map((t) => (
        <div key={t.id} className="row wrap" style={{ gap: 10, padding: '10px 0', borderTop: '1px solid var(--line)' }}>
          <Avatar user={users[t.assigneeId ?? '']} size="sm" />
          <button style={{ flex: 1, minWidth: 200, background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', textAlign: 'start', cursor: 'pointer' }} onClick={() => useUI.getState().openTask(t.id)}>
            <span style={{ display: 'block', fontSize: 14.5 }}>{t.title}</span>
            <span className="muted" style={{ fontSize: 12 }}>
              {users[t.assigneeId ?? '']?.name} · {companies[t.companyId]?.short}{t.submittedAt && <> · سلّمها {fmtDay(t.submittedAt)}</>}{t.reviewedBy && <> · راجعها {users[t.reviewedBy]?.name}</>}
            </span>
          </button>
          <ReviewButtons task={t} />
        </div>
      ))}
    </section>
  )
}
