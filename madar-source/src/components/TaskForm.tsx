import { useMemo, useState } from 'react'
import { useStore, useUI } from '../lib/store'
import { assignableUsers, isPeerWork, taskGroups, useMyCompanies } from '../lib/access'
import type { ID, Priority, Task, TaskStatus } from '../lib/types'
import { fromLocalInput, peopleCount, PRIORITY_LABEL, REMIND_OPTIONS, STATUS_LABEL, STATUS_ORDER, toLocalInput, uid, UNIT_LABEL } from '../lib/utils'
import { Overlay } from './ui'
import { Icon } from './Icon'
import { useHasFiles } from '../lib/files'
import { canChangeStep } from '../lib/steps'
import { waNumber } from '../lib/whatsapp'
import { fromTemplate, moveSteps, templatesOf, type StepPlan } from '../lib/templates'

/** the choice in "المسؤول" that opens the list of people */
const GROUP = '*'

const defaultDue = () => {
  const d = new Date()
  d.setHours(d.getHours() + 3, 0, 0, 0)
  return d.toISOString()
}

export function NewTaskModal() {
  const preset = useUI((s) => s.newTask)
  const close = useUI((s) => s.closeNewTask)
  const filter = useUI((s) => s.companyFilter)
  const toast = useUI((s) => s.toast)
  const me = useStore((s) => s.currentUserId)!
  const addTask = useStore((s) => s.addTask)
  const addTaskFor = useStore((s) => s.addTaskFor)
  const companies = useMyCompanies()
  if (!preset) return null
  const companyId = preset.companyId ?? (filter !== 'all' ? filter : companies[0]?.id)
  if (!companyId)
    return (
      <Overlay onClose={close} label="مهمة جديدة">
        <h2>مفيش شركات لسه</h2>
        <p className="soft">ضيف شركة الأول من صفحة الهيكل التنظيمي، وبعدها تقدر تضيف مهام.</p>
        <button className="btn" onClick={close}>تمام</button>
      </Overlay>
    )
  return (
    <Overlay onClose={close} label="مهمة جديدة">
      <TaskEditor
        initial={{
          companyId,
          title: preset.title ?? '',
          description: '',
          status: preset.status ?? 'todo',
          priority: preset.priority ?? 'medium',
          assigneeId: preset.assigneeId, // empty: whoever writes the task picks
          creatorId: me,
          dueAt: preset.dueAt ?? defaultDue(),
          remindBefore: 30,
          subtasks: [],
        }}
        submitLabel="ضيف المهمة"
        onCancel={close}
        allowGroup
        onVoice={() => { close(); useUI.getState().openVoice(true) }}
        templates={{ start: preset.templateId, dueAt: preset.dueAt }}
        onSubmit={(t, group) => {
          if (group) {
            addTaskFor(t, group, me)
            toast({ title: `اتضافت المهمة لـ ${peopleCount(group.length)}`, body: t.title, tone: 'ok' })
            close()
            return
          }
          const id = addTask(t, me)
          const assignee = useStore.getState().users.find((u) => u.id === t.assigneeId)
          const viaWa = t.assigneeId !== me && !!waNumber(assignee?.phone)
          toast({ title: 'اتضافت المهمة', body: viaWa ? `ابعتها لـ ${assignee!.name} على واتساب من الزرار الأخضر` : t.title, tone: 'ok' })
          close()
          // straight to the task so the WhatsApp button is one tap away
          if (viaWa) useUI.getState().openTask(id)
        }}
      />
    </Overlay>
  )
}

type Draft = Omit<Task, 'id' | 'createdAt' | 'comments'>

/** allowGroup: a new task can go to several people. Then onSubmit gets their ids, two or more.
 *  onVoice: leaves the form to say the tasks instead.
 *  templates: a new task can start from one. start = already picked, dueAt = a deadline to keep */
export function TaskEditor({ initial, onSubmit, onCancel, submitLabel, allowGroup, templates, onVoice }: { onVoice?: () => void; initial: Draft | Task; allowGroup?: boolean; templates?: { start?: ID; dueAt?: string }; onSubmit: (t: Draft, group?: ID[]) => void; onCancel: () => void; submitLabel: string }) {
  const [newSub, setNewSub] = useState('')
  const [group, setGroup] = useState<ID[] | null>(null)
  const me = useStore((s) => s.currentUserId)!
  const users = useStore((s) => s.users)
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const companies = useMyCompanies()
  /** the form after picking a template, or none ('') : the last one's steps go, steps typed by hand stay */
  const withTemplate = (x: Draft, id: string, old: StepPlan | null, oldIds: ID[]): { t: Draft; plan: StepPlan | null; ids: ID[] } => {
    const company = companies.find((c) => c.id === x.companyId)
    const tpl = templatesOf(company).find((y) => y.id === id)
    const typed = x.subtasks.filter((s) => !oldIds.includes(s.id))
    if (!company || !tpl) return { t: old ? { ...x, title: initial.title, description: initial.description, priority: initial.priority, dueAt: initial.dueAt, subtasks: typed } : x, plan: null, ids: [] }
    const can = assignableUsers({ users, units, memberships }, me, company.id).map((u) => u.id)
    const { fields, plan } = fromTemplate(tpl, company, can, templates?.dueAt)
    return { t: { ...x, dueAt: initial.dueAt, ...fields, subtasks: [...fields.subtasks, ...typed] }, plan, ids: fields.subtasks.map((s) => s.id) }
  }
  const [first] = useState(() => withTemplate(initial, templates?.start ?? '', null, []))
  const [t, setT] = useState<Draft>(first.t)
  const [plan, setPlan] = useState(first.plan)
  const [planIds, setPlanIds] = useState(first.ids)
  const pickTemplate = (id: string) => {
    const next = withTemplate(t, id, plan, planIds)
    setT(next.t); setPlan(next.plan); setPlanIds(next.ids)
  }
  const ready = templates ? templatesOf(companies.find((c) => c.id === t.companyId)) : []
  const people = useMemo(() => {
    const list = assignableUsers({ users, units, memberships }, me, t.companyId)
    const current = users.find((u) => u.id === t.assigneeId)
    return current && !list.includes(current) ? [...list, current] : list
  }, [users, units, memberships, me, t.companyId, t.assigneeId])
  const groups = useMemo(() => (group ? taskGroups({ users, units, memberships }, me, t.companyId) : []), [group, users, units, memberships, me, t.companyId])
  const peers = (group ?? []).some((id) => isPeerWork({ units, memberships }, me, { ...t, assigneeId: id }))
  const stepPeople = (current?: ID) => users.filter((u) => u.id === current || (u.id !== t.assigneeId && people.includes(u)))
  const companyUnits = units.filter((u) => u.companyId === t.companyId)
  const hasFiles = useHasFiles(t.companyId)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setT((x) => ({ ...x, [k]: v }))

  return (
    <form
      className="stack"
      style={{ gap: 14 }}
      onSubmit={(e) => {
        e.preventDefault()
        if (!t.title.trim() || !(group ? group.length : t.assigneeId)) return
        const extra = newSub.trim() ? [{ id: uid('s_'), title: newSub.trim(), done: false }] : []
        // a template can name the very person who got the task: then it's simply theirs
        const steps = templates && !group ? t.subtasks.map((s) => (s.assigneeId && s.assigneeId === t.assigneeId ? { ...s, assigneeId: undefined } : s)) : t.subtasks
        const out = { ...t, title: t.title.trim(), subtasks: [...steps, ...extra] }
        if (group && group.length > 1) onSubmit(out, group)
        else onSubmit(group ? { ...out, assigneeId: group[0] } : out)
      }}
    >
      <div className="row">
        <h2>{submitLabel === 'احفظ' ? 'تعديل المهمة' : 'مهمة جديدة'}</h2>
        <span className="spacer" />
        {onVoice && <button type="button" className="btn sm" onClick={onVoice}><Icon name="mic" size={16} /> قولهم بالصوت</button>}
        <button type="button" className="btn ghost icon" onClick={onCancel} aria-label="إغلاق"><Icon name="close" /></button>
      </div>
      {ready.length > 0 && (
        <label className="field">
          <span>ابدأ من قالب جاهز (اختياري)</span>
          <select className="select" value={plan?.id ?? ''} onChange={(e) => pickTemplate(e.target.value)}>
            <option value="">من غير قالب</option>
            {ready.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select>
          {plan && <small className="soft">الخطوات ومواعيدها اتكتبت تحت، وتقدر تعدّل فيها. لو أخّرت ميعاد المهمة، مواعيد الخطوات هتتأخر معاه</small>}
        </label>
      )}
      <label className="field">
        <span>المهمة</span>
        <input className="input" autoFocus value={t.title} onChange={(e) => set('title', e.target.value)} placeholder="مثلاً: مراجعة عقد المورد" required />
      </label>
      <div className="grid grid-2" style={{ gap: 12 }}>
        <label className="field">
          <span>الشركة</span>
          <select className="select" value={t.companyId} onChange={(e) => { setT((x) => ({ ...x, companyId: e.target.value, unitId: undefined, assigneeId: undefined, subtasks: x.subtasks.map((s) => ({ ...s, assigneeId: undefined })) })); setGroup((g) => g && []); setPlan(null); setPlanIds([]) }}>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>المسؤول</span>
          <select className="select" required value={group ? GROUP : t.assigneeId ?? ''} onChange={(e) => {
            if (e.target.value === GROUP) return setGroup(t.assigneeId && t.assigneeId !== me ? [t.assigneeId] : [])
            setGroup(null)
            set('assigneeId', e.target.value || undefined)
          }}>
            {!group && !t.assigneeId && <option value="" disabled>اختار المسؤول</option>}
            {allowGroup && people.length > 2 && <option value={GROUP}>مجموعة موظفين أو قسم…</option>}
            {people.map((u) => <option key={u.id} value={u.id}>{u.id === me ? `أنا (${u.name})` : u.name}</option>)}
          </select>
          {!group && !t.assigneeId && <small className="soft">لازم تختار المسؤول عشان المهمة تتضاف</small>}
          {!group && t.assigneeId && (t.assigneeId === initial.assigneeId && t.companyId === initial.companyId ? initial.peer : isPeerWork({ units, memberships }, me, t)) && <small className="soft">هيوصله إشعار باسمك، ومش بيتحسب في درجة أدائه</small>}
        </label>
        {group && (
          <div className="field group-pick" role="group" aria-label="المهمة لمين">
            <span>{group.length ? `المهمة لـ ${peopleCount(group.length)}` : 'اختار الأشخاص، أو قسم كامل'}</span>
            <div className="row wrap" style={{ gap: 8 }}>
              {groups.map((g) => {
                const on = g.ids.every((id) => group.includes(id))
                return (
                  <button key={g.id} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on}
                    onClick={() => setGroup(on ? group.filter((id) => !g.ids.includes(id)) : [...new Set([...group, ...g.ids])])}>
                    {g.name} <span className="num">{g.ids.length}</span>
                  </button>
                )
              })}
            </div>
            <div className="group-people">
              {people.map((u) => (
                <label key={u.id}>
                  <input type="checkbox" checked={group.includes(u.id)} onChange={(e) => setGroup(e.target.checked ? [...group, u.id] : group.filter((id) => id !== u.id))} />
                  {u.id === me ? `أنا (${u.name})` : u.name}
                </label>
              ))}
            </div>
            <small className="soft">كل واحد هتنزله نسخته من المهمة بنفس الميعاد والخطوات، ويخلّصها لوحده{t.subtasks.some((s) => s.assigneeId) ? '، وكل الخطوات بتبقى عليه هو' : ''}{peers ? '. واللي مش في فريقك هتوصله كطلب منك، ومش بتتحسب في درجة أدائه' : ''}</small>
          </div>
        )}
        <label className="field">
          <span>الميعاد</span>
          <input className="input" type="datetime-local" value={toLocalInput(t.dueAt)} onChange={(e) => { const dueAt = fromLocalInput(e.target.value); setT((x) => ({ ...x, dueAt, subtasks: plan ? moveSteps(plan, x.subtasks, x.dueAt, dueAt) : x.subtasks })) }} />
        </label>
        <label className="field">
          <span>تذكير قبل الميعاد</span>
          <select className="select" value={t.remindBefore} onChange={(e) => set('remindBefore', Number(e.target.value))}>
            {REMIND_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
          </select>
          <small className="soft">غير كده، المسؤول بيوصله تذكير كل 10 دقايق في مواعيد الشغل لحد ما يخلصها</small>
        </label>
        <label className="field">
          <span>الأولوية</span>
          <select className="select" value={t.priority} onChange={(e) => set('priority', e.target.value as Priority)}>
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
        <label className="field">
          <span>الحالة</span>
          <select className="select" value={t.status} onChange={(e) => set('status', e.target.value as TaskStatus)}>
            {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
      </div>
      {companyUnits.length > 0 && (
        <label className="field">
          <span>تابعة لـ (اختياري)</span>
          <select className="select" value={t.unitId ?? ''} onChange={(e) => set('unitId', e.target.value || undefined)}>
            <option value="">الشركة كلها</option>
            {companyUnits.map((u) => <option key={u.id} value={u.id}>{UNIT_LABEL[u.type]}: {u.name}</option>)}
          </select>
        </label>
      )}
      <label className="field">
        <span>تفاصيل</span>
        <textarea className="textarea" value={t.description} onChange={(e) => set('description', e.target.value)} placeholder="أي تفاصيل أو روابط تساعد" />
      </label>
      {(hasFiles || t.needsPhoto) && (
        <label className="row" style={{ gap: 10 }}>
          <input type="checkbox" checked={!!t.needsPhoto} onChange={(e) => set('needsPhoto', e.target.checked || undefined)} style={{ width: 20, height: 20, accentColor: 'var(--cyan)' }} />
          <span>لازم صورة تثبت التنفيذ<small className="soft" style={{ display: 'block' }}>المهمة مش هتتسلم ولا تتقفل غير لما اللي بينفذها يرفع صورة عليها</small></span>
        </label>
      )}
      <div className="field">
        <span className="soft" style={{ fontSize: 13 }}>مهام فرعية</span>
        {t.subtasks.map((s) => {
          const old = 'id' in initial ? initial.subtasks.find((x) => x.id === s.id) : undefined
          const free = !old || canChangeStep({ units, memberships }, me, initial as Task, old, true)
          const patch = (p: Partial<typeof s>) => set('subtasks', t.subtasks.map((x) => (x.id === s.id ? { ...x, ...p } : x)))
          return (
            <div key={s.id} className="step">
              <div className="row">
                <Icon name="check" size={16} className="muted" />
                <span style={{ flex: 1 }}>{s.title}</span>
                {free && <button type="button" className="btn ghost icon sm" aria-label="شيل" onClick={() => set('subtasks', t.subtasks.filter((x) => x.id !== s.id))}><Icon name="close" size={16} /></button>}
              </div>
              <div className="step-who">
                {!group && (
                  <label>
                    <span>مسؤول الخطوة</span>
                    <select className="select" disabled={!free} value={s.assigneeId ?? ''} onChange={(e) => patch({ assigneeId: e.target.value || undefined })}>
                      <option value="">صاحب المهمة</option>
                      {stepPeople(s.assigneeId).map((u) => <option key={u.id} value={u.id}>{u.id === me ? `أنا (${u.name})` : u.name}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  <span>ميعاد الخطوة (اختياري)</span>
                  <input className="input" type="datetime-local" disabled={!free} max={free && t.dueAt ? toLocalInput(t.dueAt) : undefined} value={toLocalInput(s.dueAt)} onChange={(e) => patch({ dueAt: fromLocalInput(e.target.value) })} />
                </label>
              </div>
            </div>
          )
        })}
        <div className="row">
          <input
            className="input"
            value={newSub}
            onChange={(e) => setNewSub(e.target.value)}
            placeholder="ضيف خطوة واضغط Enter"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newSub.trim()) {
                e.preventDefault()
                set('subtasks', [...t.subtasks, { id: uid('s_'), title: newSub.trim(), done: false }])
                setNewSub('')
              }
            }}
          />
        </div>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 4 }}>
        <button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button>
        <button type="submit" className="btn primary" disabled={!t.title.trim() || !(group ? group.length : t.assigneeId)}>{group && group.length > 1 ? `${submitLabel} لـ ${peopleCount(group.length)}` : submitLabel}</button>
      </div>
    </form>
  )
}
