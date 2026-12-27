import { useMemo, useState } from 'react'
import { assignableUsers, roleIn, useMyCompanies } from '../lib/access'
import { ask, useStore, useUI } from '../lib/store'
import { cleanTemplate, daysLabel, STARTERS, stepsCount, templatesOf } from '../lib/templates'
import type { Company, ID, Priority, TaskTemplate } from '../lib/types'
import { PRIORITY_LABEL, uid } from '../lib/utils'
import { Icon } from './Icon'
import { Empty, Overlay } from './ui'

/** The company's task templates: anyone can start a task from one, its admins write them */
export function TemplatesModal() {
  const open = useUI((s) => s.templates)
  return open && <TemplatesPanel key={open.draft?.id ?? 'list'} open={open} />
}

function TemplatesPanel({ open }: { open: { companyId?: ID; draft?: TaskTemplate } }) {
  const close = () => useUI.getState().openTemplates(null)
  const filter = useUI((s) => s.companyFilter)
  const toast = useUI((s) => s.toast)
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const saveTemplate = useStore((s) => s.saveTemplate)
  const removeTemplate = useStore((s) => s.removeTemplate)
  const updateCompany = useStore((s) => s.updateCompany)
  const companies = useMyCompanies()
  const [companyId, setCompanyId] = useState(open.companyId ?? (filter !== 'all' ? filter : companies[0]?.id))
  const [editing, setEditing] = useState<TaskTemplate | null>(open.draft ?? null)
  const company = companies.find((c) => c.id === companyId)
  const canEdit = !!company && roleIn(memberships, me, company.id) === 'admin'
  const list = templatesOf(company)

  if (editing && company && canEdit)
    return (
      <Overlay onClose={() => setEditing(null)} label="قالب مهمة">
        <TemplateEditor
          company={company}
          initial={editing}
          isNew={!list.some((x) => x.id === editing.id)}
          onCancel={() => setEditing(null)}
          onSave={(t) => { saveTemplate(company.id, t); setEditing(null); toast({ title: 'اتحفظ القالب', body: t.title, tone: 'ok' }) }}
        />
      </Overlay>
    )

  return (
    <Overlay onClose={close} label="قوالب المهام">
      <div className="stack" style={{ gap: 14 }}>
        <div className="row">
          <h2>قوالب المهام</h2>
          <span className="spacer" />
          <button className="btn ghost icon" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        </div>
        <p className="soft" style={{ margin: 0 }}>خطوات جاهزة للشغل اللي بيتكرر. اختار القالب، والمهمة تتفتح بخطواتها ومواعيدها.</p>
        {companies.length > 1 && (
          <label className="field">
            <span>الشركة</span>
            <select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {list.map((t) => (
          <div key={t.id} className="step tpl">
            <div className="tpl-name">
              <b>{t.title}</b>
              <small className="soft">{stepsCount(t.steps.length)} · {daysLabel(t.days)}</small>
            </div>
            {canEdit && <button className="btn ghost icon sm" aria-label={`عدّل ${t.title}`} onClick={() => setEditing(t)}><Icon name="edit" size={16} /></button>}
            {canEdit && (
              <button className="btn ghost icon sm" aria-label={`امسح ${t.title}`} onClick={async () => { if (await ask(`نمسح قالب "${t.title}"؟ المهام اللي اتعملت منه هتفضل زي ما هي.`)) removeTemplate(company!.id, t.id) }}>
                <Icon name="trash" size={16} />
              </button>
            )}
            <button className="btn sm" onClick={() => { close(); useUI.getState().openNewTask({ companyId: company!.id, templateId: t.id }) }}>استخدمه</button>
          </div>
        ))}
        {!list.length && (
          <Empty icon="list" title="مفيش قوالب لسه">
            {canEdit && <button className="btn sm" onClick={() => updateCompany(company!.id, { taskTemplates: STARTERS })}>رجّع القوالب الجاهزة</button>}
          </Empty>
        )}
        {canEdit
          ? <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing({ id: uid('tpl_'), title: '', description: '', priority: 'medium', steps: [] })}><Icon name="plus" size={18} /> قالب جديد</button>
          : <small className="soft">إضافة القوالب وتعديلها للمدير العام بس.</small>}
      </div>
    </Overlay>
  )
}

function DaysInput({ value, onChange, label, empty }: { empty: string; value?: number; onChange: (v?: number) => void; label: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input className="input num" type="number" inputMode="numeric" min={0} max={365} step={1} value={value ?? ''} placeholder={empty}
        onChange={(e) => onChange(e.target.value === '' ? undefined : Math.min(365, Math.max(0, Math.round(Number(e.target.value)))))} />
    </label>
  )
}

function TemplateEditor({ company, initial, isNew, onSave, onCancel }: { company: Company; initial: TaskTemplate; isNew: boolean; onSave: (t: TaskTemplate) => void; onCancel: () => void }) {
  const [t, setT] = useState(initial)
  const [newStep, setNewStep] = useState('')
  const me = useStore((s) => s.currentUserId)!
  const users = useStore((s) => s.users)
  const units = useStore((s) => s.units)
  const memberships = useStore((s) => s.memberships)
  const people = useMemo(() => assignableUsers({ users, units, memberships }, me, company.id), [users, units, memberships, me, company.id])
  const set = (p: Partial<TaskTemplate>) => setT((x) => ({ ...x, ...p }))
  const withNew = () => (newStep.trim() ? [...t.steps, { id: uid('s_'), title: newStep.trim() }] : t.steps)
  const add = () => { set({ steps: withNew() }); setNewStep('') }

  return (
    <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (t.title.trim()) onSave(cleanTemplate({ ...t, steps: withNew() })) }}>
      <div className="row">
        <h2>{isNew ? 'قالب جديد' : 'تعديل القالب'}</h2>
        <span className="spacer" />
        <button type="button" className="btn ghost icon" onClick={onCancel} aria-label="إغلاق"><Icon name="close" /></button>
      </div>
      <label className="field">
        <span>اسم المهمة</span>
        <input className="input" autoFocus required value={t.title} onChange={(e) => set({ title: e.target.value })} placeholder="مثلاً: استلام موظف جديد" />
      </label>
      <label className="field">
        <span>تفاصيل</span>
        <textarea className="textarea" value={t.description} onChange={(e) => set({ description: e.target.value })} placeholder="أي كلام ثابت بيتكتب في المهمة كل مرة" />
      </label>
      <div className="grid grid-2" style={{ gap: 12 }}>
        <DaysInput empty="تحدده وقتها" label="تخلص بعد كام يوم شغل" value={t.days} onChange={(days) => set({ days })} />
        <label className="field">
          <span>الأولوية</span>
          <select className="select" value={t.priority} onChange={(e) => set({ priority: e.target.value as Priority })}>
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
      </div>
      <div className="field">
        <span>الخطوات</span>
        {t.steps.map((x, i) => {
          const patch = (p: Partial<typeof x>) => set({ steps: t.steps.map((y) => (y.id === x.id ? { ...y, ...p } : y)) })
          return (
            <div key={x.id} className="step">
              <div className="row" style={{ marginBottom: 6 }}>
                <input className="input" value={x.title} onChange={(e) => patch({ title: e.target.value })} aria-label={`الخطوة ${i + 1}`} />
                <button type="button" className="btn ghost icon sm" aria-label={`شيل الخطوة ${i + 1}`} onClick={() => set({ steps: t.steps.filter((y) => y.id !== x.id) })}><Icon name="close" size={16} /></button>
              </div>
              <div className="step-who">
                <label>
                  <span>مسؤول الخطوة</span>
                  <select className="select" value={people.some((u) => u.id === x.assigneeId) ? x.assigneeId : ''} onChange={(e) => patch({ assigneeId: e.target.value || undefined })}>
                    <option value="">صاحب المهمة</option>
                    {people.map((u) => <option key={u.id} value={u.id}>{u.id === me ? `أنا (${u.name})` : u.name}</option>)}
                  </select>
                </label>
                <DaysInput empty="من غير ميعاد" label="بعد كام يوم شغل" value={x.days} onChange={(days) => patch({ days })} />
              </div>
            </div>
          )
        })}
        <div className="row">
          <input className="input" value={newStep} onChange={(e) => setNewStep(e.target.value)} placeholder="اكتب خطوة جديدة" aria-label="خطوة جديدة"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (newStep.trim()) add() } }} />
          <button type="button" className="btn" disabled={!newStep.trim()} onClick={add}>ضيف</button>
        </div>
        <small className="soft">الأيام بتتحسب من يوم ما المهمة تتعمل، من غير أيام الإجازة الأسبوعية. صفر يعني نفس اليوم.</small>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={onCancel}>إلغاء</button>
        <button className="btn primary" disabled={!t.title.trim()}>احفظ القالب</button>
      </div>
    </form>
  )
}
