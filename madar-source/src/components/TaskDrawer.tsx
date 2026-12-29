import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ask, useStore, useUI } from '../lib/store'
import { canEditTask, canSeeTask, canWorkOn, roleIn, stepOwners, teamOf, useCompanyMap, useUserMap } from '../lib/access'
import { dueLabel, fmtDay, fmtTime, PRIORITY_COLOR, PRIORITY_LABEL, REMIND_OPTIONS, STATUS_LABEL, STATUS_ORDER, uid, UNIT_LABEL } from '../lib/utils'
import { Avatar, CompanyTag, Overlay, Stars } from './ui'
import { canChangeStep, canTickStep } from '../lib/steps'
import { needsReceipt, reviews } from '../lib/review'
import { useIsOwner } from '../lib/sync'
import { ReviewSteps } from './Review'
import { seenList, workersOf } from '../lib/receipts'
import { PostponeCard } from './Postpone'
import { TaskEditor } from './TaskForm'
import { Icon } from './Icon'
import { TaskFiles } from './TaskFiles'
import { moveTask, photoMissing } from '../lib/files'
import { toTemplate } from '../lib/templates'
import { taskMessage, waLink, waNumber } from '../lib/whatsapp'

export function TaskDrawer() {
  const id = useUI((s) => s.openTaskId)
  const close = () => useUI.getState().openTask(null)
  const task = useStore((s) => s.tasks.find((t) => t.id === id))
  const me = useStore((s) => s.currentUserId)!
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const updateTask = useStore((s) => s.updateTask)
  const removeTask = useStore((s) => s.removeTask)
  const addComment = useStore((s) => s.addComment)
  const rateTask = useStore((s) => s.rateTask)
  const toast = useUI((s) => s.toast)
  const companies = useCompanyMap()
  const users = useUserMap()
  const [editing, setEditing] = useState(false)
  const [comment, setComment] = useState('')
  const [newSub, setNewSub] = useState('')
  const nav = useNavigate()
  const isOwner = useIsOwner()
  const meeting = useStore((s) => s.meetings.find((m) => m.id === task?.meetingId))

  const receipts = useStore((s) => s.receipts)
  const seeTask = useStore((s) => s.seeTask)
  useEffect(() => { if (task) seeTask(task.id, me) }, [task, me, seeTask])

  if (!id || !task || !canSeeTask({ units, memberships }, me, task)) return null

  const role = roleIn(memberships, me, task.companyId)
  const canEdit = canEditTask({ units, memberships }, me, task)
  const canWork = canWorkOn({ units, memberships }, me, task)
  const canTalk = canWork || stepOwners(task).includes(me) || reviews({ memberships }, me, task)
  const given = needsReceipt(task) // finished only when the owner receives it
  const closed = given && !isOwner && !!task.receivedBy
  const canDelete = role === 'admin' || task.creatorId === me
  // the stars feed the score, so they belong to whoever leads this person
  const canRate = task.assigneeId !== me && (role === 'admin' || teamOf({ units, memberships }, me, task.companyId).some((m) => m.userId === task.assigneeId))
  const unit = units.find((u) => u.id === task.unitId)
  const due = dueLabel(task.dueAt)
  const subDone = task.subtasks.filter((s) => s.done).length
  const company = companies[task.companyId]
  const assignee = users[task.assigneeId ?? '']

  const seen = seenList({ units, memberships, receipts }, me, task)
  const watched = task.creatorId !== me && workersOf(task).includes(me)

  if (editing)
    return (
      <Overlay onClose={() => setEditing(false)} kind="drawer" label="تعديل المهمة">
        <TaskEditor
          initial={task}
          submitLabel="احفظ"
          onCancel={() => setEditing(false)}
          onSubmit={async (t) => {
            const why = await photoMissing({ ...task, needsPhoto: t.needsPhoto }, t.status)
            if (why) return toast({ title: 'المهمة دي لازم صورة', body: why, tone: 'warn' })
            updateTask(task.id, t, me)
            setEditing(false)
            toast({ title: 'اتحفظت التعديلات', tone: 'ok' })
          }}
        />
      </Overlay>
    )

  return (
    <Overlay onClose={close} kind="drawer" label={task.title}>
      <div className="stack" style={{ gap: 18 }}>
        <div className="row">
          <CompanyTag company={company} />
          <span className="pill" style={{ background: 'rgba(139,76,168,.08)', color: PRIORITY_COLOR[task.priority] }}>
            <Icon name="flag" size={12} /> {PRIORITY_LABEL[task.priority]}
          </span>
          <span className="spacer" />
          {canEdit && <button className="btn ghost icon" onClick={() => setEditing(true)} aria-label="تعديل"><Icon name="edit" /></button>}
          <button className="btn ghost icon" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        </div>

        <div>
          <h2 style={{ fontSize: 22, lineHeight: 1.4 }}>{task.title}</h2>
          {task.description && <p className="soft" style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>{task.description}</p>}
          {meeting && (
            <button className="btn ghost sm" style={{ marginTop: 8 }} onClick={() => { close(); nav(`/meetings?m=${meeting.id}`) }}>
              <Icon name="mic" size={14} /> من اجتماع: {meeting.title}
            </button>
          )}
        </div>

        <div className="seg" role="group" aria-label="الحالة" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
          {STATUS_ORDER.filter((s) => !given || isOwner || s !== 'done' || task.status === 'done').map((s) => (
            <button key={s} className={task.status === s ? 'on' : ''} aria-pressed={task.status === s} disabled={!canWork || closed} onClick={() => moveTask(task.id, s, me)}>
              {s === 'done' && <Icon name="check" size={14} />}
              {given && s === 'review' ? 'خلصت وسلّمتها' : given && s === 'done' ? 'اتستلمت' : STATUS_LABEL[s]}
            </button>
          ))}
        </div>

        {given && <ReviewSteps task={task} />}

        <div className="grid grid-2" style={{ gap: 10 }}>
          <Info label="المسؤول">
            <span className="row" style={{ gap: 8 }}><Avatar user={users[task.assigneeId ?? '']} size="sm" />{users[task.assigneeId ?? '']?.name ?? 'محدش'}</span>
          </Info>
          <Info label="الميعاد">
            {task.dueAt ? (
              <span className={`tone-${task.status === 'done' || (given && task.status === 'review') ? 'muted' : due.tone}`}>{fmtDay(task.dueAt)} · <span className="num">{fmtTime(task.dueAt)}</span></span>
            ) : 'بدون ميعاد'}
          </Info>
          <Info label="تذكير قبل الميعاد">{REMIND_OPTIONS.find((o) => o.v === task.remindBefore)?.label ?? `قبلها بـ ${task.remindBefore} دقيقة`}</Info>
          <Info label="تابعة لـ">{unit ? `${UNIT_LABEL[unit.type]}: ${unit.name}` : 'الشركة كلها'}</Info>
          <Info label={task.peer ? 'طلبها' : 'أنشأها'}>{users[task.creatorId]?.name ?? '—'}</Info>
          {!given && task.submittedAt && <Info label="اتسلمت للمراجعة">{fmtDay(task.submittedAt)} · <span className="num">{fmtTime(task.submittedAt)}</span></Info>}
          {!given && task.completedAt && <Info label="خلصت">{fmtDay(task.completedAt)} · <span className="num">{fmtTime(task.completedAt)}</span></Info>}
        </div>

        {seen.length > 0 && (
          <div className="stack seen" style={{ gap: 6 }}>
            {seen.map((x) => (
              <div key={x.userId} className="row" style={{ gap: 8, fontSize: 14, color: x.at ? 'var(--green-2)' : 'var(--muted)' }}>
                <Icon name="eye" size={17} />
                <span>{x.at ? <>اتشافت: {users[x.userId]?.name} · {fmtDay(x.at)} · <span className="num">{fmtTime(x.at)}</span></> : `لسه ما اتشافتش: ${users[x.userId]?.name ?? ''}`}</span>
              </div>
            ))}
          </div>
        )}
        {watched && <div className="muted row" style={{ gap: 8, fontSize: 13 }}><Icon name="eye" size={16} />{`وقت ما فتحت المهمة بيظهر لـ ${users[task.creatorId]?.name ?? 'اللي طلبها'} ولمديرينك`}</div>}
        <PostponeCard key={task.id} task={task} />

        {assignee && assignee.id !== me && (
          waNumber(assignee.phone) ? (
            <a className="btn wa" href={waLink(assignee.phone, taskMessage(task, assignee, company))} target="_blank" rel="noreferrer">
              <Icon name="whatsapp" size={18} />{' ابعتها لـ '}{assignee.name} على واتساب
            </a>
          ) : role === 'admin' && (
            <div className="muted" style={{ fontSize: 13 }}>
              <Icon name="whatsapp" size={14} />{' عشان تبعتها لـ '}{assignee.name}{' على واتساب، ضيف رقمه من'}{' '}
              <button className="btn ghost sm" onClick={() => { close(); nav('/org') }}>الهيكل التنظيمي</button>
            </div>
          )
        )}

        {task.status === 'done' && (task.rating || canRate) && (
          <section className="card row wrap" style={{ padding: 14, justifyContent: 'space-between' }}>
            <div>
              <h3>جودة الشغل</h3>
              <div className="muted" style={{ fontSize: 12 }}>{task.rating ? `قيّمها ${users[task.ratedBy ?? '']?.name ?? ''}` : 'قيّم المهمة، والتقييم بيدخل في درجة الالتزام'}</div>
            </div>
            <Stars value={task.rating ?? 0} onChange={canRate ? (v) => rateTask(task.id, v, me) : undefined} label="تقييم جودة المهمة" />
          </section>
        )}

        <section className="card" style={{ padding: 14 }}>
          <div className="card-head" style={{ marginBottom: 8 }}>
            <h3>المهام الفرعية</h3>
            <span className="spacer" />
            {task.subtasks.length > 0 && <span className="num muted">{subDone}/{task.subtasks.length}</span>}
          </div>
          {task.subtasks.length > 0 && <div className="progress" style={{ marginBottom: 10 }}><i style={{ width: `${(subDone / task.subtasks.length) * 100}%` }} /></div>}
          <div className="stack" style={{ gap: 6 }}>
            {task.subtasks.map((s) => (
              <div key={s.id} className="row">
                <button
                  className={`check ${s.done ? 'on' : ''}`}
                  aria-label={s.title}
                  aria-pressed={s.done}
                  disabled={!canTickStep({ units, memberships }, me, task, s, canEdit)}
                  onClick={() => updateTask(task.id, { subtasks: task.subtasks.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) }, me)}
                >
                  {s.done && <Icon name="check" size={15} stroke={2.6} />}
                </button>
                <span style={{ flex: 1, textDecoration: s.done ? 'line-through' : 'none', color: s.done ? 'var(--muted)' : undefined }}>
                  {s.title}
                  {(s.assigneeId || s.dueAt) && (
                    <span className="row wrap" style={{ gap: 8, fontSize: 12, marginTop: 2 }}>
                      {s.assigneeId && <span className="muted">{s.assigneeId === me ? 'عليك' : users[s.assigneeId]?.name}</span>}
                      {s.dueAt && <span className={`tone-${s.done ? 'muted' : dueLabel(s.dueAt).tone}`}>{fmtDay(s.dueAt)} · <span className="num">{fmtTime(s.dueAt)}</span></span>}
                    </span>
                  )}
                </span>
                {canChangeStep({ units, memberships }, me, task, s, canEdit) && (
                  <button className="btn ghost icon sm" aria-label="شيل الخطوة" onClick={() => updateTask(task.id, { subtasks: task.subtasks.filter((x) => x.id !== s.id) }, me)}>
                    <Icon name="close" size={15} />
                  </button>
                )}
              </div>
            ))}
            {canWork && <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault()
                if (!newSub.trim()) return
                updateTask(task.id, { subtasks: [...task.subtasks, { id: uid('s_'), title: newSub.trim(), done: false }] }, me)
                setNewSub('')
              }}
            >
              <input className="input" value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="خطوة جديدة" aria-label="خطوة جديدة" />
              <button className="btn icon" aria-label="ضيف"><Icon name="plus" /></button>
            </form>}
          </div>
        </section>

        <TaskFiles key={task.id} task={task} />

        <section className="stack">
          <h3>التعليقات</h3>
          {task.comments.length === 0 && <span className="muted" style={{ fontSize: 14 }}>مفيش تعليقات لسه</span>}
          {task.comments.map((c) => (
            <div key={c.id} className="row" style={{ alignItems: 'flex-start' }}>
              <Avatar user={users[c.userId]} size="sm" />
              <div style={{ flex: 1, background: 'var(--panel)', border: '1px solid var(--line)', padding: '8px 12px', borderRadius: 14 }}>
                <div className="row" style={{ fontSize: 12 }}>
                  <b style={{ fontWeight: 600 }}>{users[c.userId]?.name}</b>
                  <span className="muted num">{fmtTime(c.at)}</span>
                </div>
                <div style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{c.text}</div>
              </div>
            </div>
          ))}
          {canTalk && <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              if (!comment.trim()) return
              addComment(task.id, me, comment.trim())
              setComment('')
            }}
          >
            <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="اكتب تعليق أو تحديث…" aria-label="تعليق" />
            <button className="btn primary" disabled={!comment.trim()}>ابعت</button>
          </form>}
        </section>

        {role === 'admin' && company && task.subtasks.length > 0 && (
          <button className="btn ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { close(); useUI.getState().openTemplates({ companyId: company.id, draft: toTemplate(task, company) }) }}>
            <Icon name="review" size={18} />{' احفظ خطواتها كقالب'}
          </button>
        )}

        {canDelete && (
          <button
            className="btn danger"
            style={{ alignSelf: 'flex-start' }}
            onClick={async () => {
              if (await ask('متأكد إنك عايز تمسح المهمة دي؟')) {
                removeTask(task.id)
                close()
              }
            }}
          >
            <Icon name="trash" size={18} />{' امسح المهمة'}
          </button>
        )}
      </div>
    </Overlay>
  )
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--panel)', border: '1px solid var(--line)' }}>
      <div className="muted" style={{ fontSize: 12, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 14 }}>{children}</div>
    </div>
  )
}
