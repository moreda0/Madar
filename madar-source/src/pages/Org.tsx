import { useEffect, useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { roleIn, useMyCompanies, useUserMap } from '../lib/access'
import type { Company, ID, OrgUnit, Role, UnitType, User } from '../lib/types'
import { newInvite, resetPassword, teamAccess, useSync, downloadBackup, isOwnerRole, useIsOwner, type TeamAccess } from '../lib/sync'
import { DEFAULT_WORKDAYS } from '../lib/performance'
import { DEFAULT_TZ } from '../lib/shift'
import { COMPANY_COLORS, DAY_NAMES, hexA, initialsOf, ROLE_LABEL, roleLabel, UNIT_LABEL, ink } from '../lib/utils'
import { isOpenShift } from '../lib/shift'
import { openTasksMessage, waLink, waNumber } from '../lib/whatsapp'
import { Avatar, Empty, Overlay } from '../components/ui'
import { Icon } from '../components/Icon'

type Tab = 'tree' | 'team' | 'settings'

export function Org() {
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const filter = useUI((s) => s.companyFilter)
  const companies = useMyCompanies()
  const users = useUserMap()
  const [sel, setSel] = useState<ID | null>(filter !== 'all' ? filter : companies[0]?.id ?? null)
  useEffect(() => { if (filter !== 'all') setSel(filter) }, [filter])
  const [tab, setTab] = useState<Tab>('tree')
  const [adding, setAdding] = useState(false)
  const company = companies.find((c) => c.id === sel) ?? companies[0]
  const isAdmin = !!company && roleIn(memberships, me, company.id) === 'admin'
  const owner = useSync((s) => s.status === 'off' || isOwnerRole(s.role))
  const mayAdd = owner || memberships.some((m) => m.userId === me && m.role === 'admin')

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="grid grid-4">
        {companies.map((c) => {
          const n = memberships.filter((m) => m.companyId === c.id).length
          const on = company?.id === c.id
          return (
            <button
              key={c.id}
              className="card"
              onClick={() => setSel(c.id)}
              aria-pressed={on}
              style={{ cursor: 'pointer', textAlign: 'start', borderColor: on ? c.color : hexA(c.color, 0.25), background: `linear-gradient(160deg, ${hexA(c.color, on ? 0.2 : 0.08)}, rgba(255,255,255,0.9))`, color: 'inherit' }}
            >
              <div className="row">
                <span style={{ width: 40, height: 40, borderRadius: 13, background: hexA(c.color, 0.2), color: ink(c.color), display: 'grid', placeItems: 'center' }}><Icon name="building" /></span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontFamily: 'var(--display)' }}>{c.name}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{n} أعضاء · {roleLabel(roleIn(memberships, me, c.id) ?? 'employee', users[me])}</div>
                </div>
              </div>
            </button>
          )
        })}
        {mayAdd && <button className="card" onClick={() => setAdding(true)} style={{ cursor: 'pointer', borderStyle: 'dashed', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--soft)', minHeight: 78 }}>
          <Icon name="plus" /> شركة جديدة
        </button>}
      </div>

      {!company && <div className="card"><Empty icon="building" title={mayAdd ? 'ضيف أول شركة عشان تبني الهيكل والفريق' : 'لسه مش متضاف في أي شركة. المدير هو اللي بيضيفك.'} /></div>}

      {company && (
        <>
          <div className="seg" role="tablist" aria-label="أقسام الشركة" style={{ alignSelf: 'flex-start' }}>
            <button role="tab" aria-selected={tab === 'tree'} className={tab === 'tree' ? 'on' : ''} onClick={() => setTab('tree')}><Icon name="org" size={16} /> الهيكل</button>
            <button role="tab" aria-selected={tab === 'team'} className={tab === 'team' ? 'on' : ''} onClick={() => setTab('team')}><Icon name="users" size={16} /> الفريق</button>
            {isAdmin && <button role="tab" aria-selected={tab === 'settings'} className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')}><Icon name="settings" size={16} /> إعدادات الشركة</button>}
          </div>
          {tab === 'tree' && <Tree company={company} isAdmin={isAdmin} />}
          {tab === 'team' && <Team company={company} isAdmin={isAdmin} />}
          {tab === 'settings' && isAdmin && <CompanySettings key={company.id} company={company} onDeleted={() => setSel(null)} />}
        </>
      )}

      {adding && <NewCompany onClose={() => setAdding(false)} onCreated={(id) => { setSel(id); setAdding(false); setTab('settings') }} />}
    </div>
  )
}

/* ---------- structure tree ---------- */

function Tree({ company, isAdmin }: { company: Company; isAdmin: boolean }) {
  const units = useStore((s) => s.units).filter((u) => u.companyId === company.id)
  const [edit, setEdit] = useState<null | { unit?: OrgUnit; parentId: ID | null }>(null)
  const roots = units.filter((u) => !u.parentId || !units.some((x) => x.id === u.parentId))

  return (
    <div className="card">
      <div className="card-head">
        <span style={{ width: 34, height: 34, borderRadius: 11, background: hexA(company.color, 0.2), color: company.color, display: 'grid', placeItems: 'center' }}><Icon name="building" size={18} /></span>
        <h3>{company.name}</h3>
        <span className="spacer" />
        {isAdmin && <button className="btn sm" onClick={() => setEdit({ parentId: null })}><Icon name="plus" size={16} /> قطاع / إدارة</button>}
      </div>
      {roots.length === 0 && <Empty icon="org" title="لسه مفيش قطاعات أو إدارات">{isAdmin && <span className="muted" style={{ fontSize: 13 }}>ابدأ بالقطاعات الكبيرة، وجوه كل واحد الإدارات، وبعدين الفرق.</span>}</Empty>}
      <div className="tree">
        {roots.map((u) => <Node key={u.id} unit={u} all={units} isAdmin={isAdmin} color={company.color} onEdit={setEdit} />)}
      </div>
      {edit && <UnitModal company={company} unit={edit.unit} parentId={edit.parentId} onClose={() => setEdit(null)} />}
    </div>
  )
}

function Node({ unit, all, isAdmin, color, onEdit }: { unit: OrgUnit; all: OrgUnit[]; isAdmin: boolean; color: string; onEdit: (e: { unit?: OrgUnit; parentId: ID | null }) => void }) {
  const users = useUserMap()
  const memberships = useStore((s) => s.memberships)
  const removeUnit = useStore((s) => s.removeUnit)
  const kids = all.filter((u) => u.parentId === unit.id)
  const count = memberships.filter((m) => m.unitId === unit.id).length
  const mgr = unit.managerId ? users[unit.managerId] : undefined
  const tint = unit.type === 'division' ? color : unit.type === 'department' ? '#B5579A' : '#B45309'
  return (
    <div>
      <div className="tree-node">
        <span className="pill" style={{ background: hexA(tint, 0.14), color: ink(tint) }}>{UNIT_LABEL[unit.type]}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{unit.name}</div>
          <div className="muted" style={{ fontSize: 12 }}>{mgr ? `المدير: ${mgr.name}` : 'من غير مدير'} · {count} أعضاء</div>
        </div>
        {mgr && <span className="desktop-only"><Avatar user={mgr} size="sm" /></span>}
        {isAdmin && (
          <span className="row actions" style={{ gap: 2 }}>
            {unit.type !== 'team' && <button className="btn ghost icon sm" aria-label={`ضيف تحت ${unit.name}`} onClick={() => onEdit({ parentId: unit.id })}><Icon name="plus" size={16} /></button>}
            <button className="btn ghost icon sm" aria-label={`تعديل ${unit.name}`} onClick={() => onEdit({ unit, parentId: unit.parentId })}><Icon name="edit" size={16} /></button>
            <button className="btn ghost icon sm" aria-label={`امسح ${unit.name}`} onClick={async () => (await ask(`نمسح "${unit.name}"؟ اللي تحته هيطلع مستوى لفوق.`)) && removeUnit(unit.id)}><Icon name="trash" size={16} /></button>
          </span>
        )}
      </div>
      {kids.length > 0 && (
        <div className="tree-children">
          {kids.map((k) => <Node key={k.id} unit={k} all={all} isAdmin={isAdmin} color={color} onEdit={onEdit} />)}
        </div>
      )}
    </div>
  )
}

function UnitModal({ company, unit, parentId, onClose }: { company: Company; unit?: OrgUnit; parentId: ID | null; onClose: () => void }) {
  const units = useStore((s) => s.units)
  const users = useStore((s) => s.users)
  const memberships = useStore((s) => s.memberships)
  const addUnit = useStore((s) => s.addUnit)
  const updateUnit = useStore((s) => s.updateUnit)
  const parent = units.find((u) => u.id === parentId)
  const defaultType: UnitType = !parent ? 'division' : parent.type === 'division' ? 'department' : 'team'
  const [name, setName] = useState(unit?.name ?? '')
  const [type, setType] = useState<UnitType>(unit?.type ?? defaultType)
  const [managerId, setManagerId] = useState<string>(unit?.managerId ?? '')
  const members = users.filter((u) => memberships.some((m) => m.userId === u.id && m.companyId === company.id))

  return (
    <Overlay onClose={onClose} label={unit ? 'تعديل' : 'إضافة'}>
      <form
        className="stack"
        style={{ gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          const data = { name: name.trim(), type, managerId: managerId || undefined }
          if (unit) updateUnit(unit.id, data)
          else addUnit({ ...data, companyId: company.id, parentId })
          onClose()
        }}
      >
        <h2>{unit ? `تعديل ${unit.name}` : parent ? `إضافة تحت ${parent.name}` : `إضافة في ${company.short}`}</h2>
        <label className="field"><span>النوع</span>
          <select className="select" value={type} onChange={(e) => setType(e.target.value as UnitType)}>
            {(Object.keys(UNIT_LABEL) as UnitType[]).map((t) => <option key={t} value={t}>{UNIT_LABEL[t]}</option>)}
          </select>
        </label>
        <label className="field"><span>الاسم</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً: إدارة المبيعات" /></label>
        <label className="field"><span>المدير المسؤول</span>
          <select className="select" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
            <option value="">من غير مدير</option>
            {members.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
        <div className="muted" style={{ fontSize: 12 }}>المدير بيشوف كل مهام الوحدة دي واللي تحتها، وبيقدر يوزع عليهم شغل.</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
          <button className="btn primary" disabled={!name.trim()}>{unit ? 'احفظ' : 'ضيف'}</button>
        </div>
      </form>
    </Overlay>
  )
}

/* ---------- team ---------- */

/** Saves on leaving the box or Enter; Escape or an empty box brings the old name back. */
function NameInput({ user }: { user: User }) {
  const updateUser = useStore((s) => s.updateUser)
  return (
    <input
      className="input"
      dir="auto"
      style={{ minHeight: 36, minWidth: 190, padding: '6px 10px' }}
      key={user.name}
      defaultValue={user.name}
      title={user.name}
      aria-label={`اسم ${user.name}`}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') e.currentTarget.value = user.name
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
      }}
      onBlur={(e) => {
        const name = e.target.value.trim().replace(/\s+/g, ' ')
        if (name && name !== user.name) updateUser(user.id, { name, initials: initialsOf(name) })
        else e.target.value = user.name
      }}
    />
  )
}

function Team({ company, isAdmin }: { company: Company; isAdmin: boolean }) {
  const users = useUserMap()
  const allUsers = useStore((s) => s.users)
  const me = useStore((s) => s.currentUserId)
  const memberships = useStore((s) => s.memberships).filter((m) => m.companyId === company.id)
  const units = useStore((s) => s.units).filter((u) => u.companyId === company.id)
  const tasks = useStore((s) => s.tasks)
  const upsert = useStore((s) => s.upsertMembership)
  const remove = useStore((s) => s.removeMembership)
  const addUser = useStore((s) => s.addUser)
  const updateUser = useStore((s) => s.updateUser)
  const isOwner = useIsOwner()
  const [email, setEmail] = useState('')
  const companies = useMyCompanies()
  const [moving, setMoving] = useState<{ user: User; to: Company } | null>(null)
  const [adding, setAdding] = useState(false)
  const [pick, setPick] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState<Role>('employee')
  const [access, setAccess] = useState<Record<string, TeamAccess>>()
  const syncing = useSync((s) => s.status)
  // who signed in already, and the invite code for whoever hasn't
  const emails = memberships.map((m) => users[m.userId]?.email).join()
  useEffect(() => {
    if (!isAdmin || syncing !== 'synced') return
    let off = false
    teamAccess().then((xs) => { if (!off && xs) setAccess(Object.fromEntries(xs.map((x) => [x.email, x]))) })
    return () => { off = true }
  }, [isAdmin, syncing, emails])
  const everyone = useStore((s) => s.memberships)
  const allCompaniesOf = (id: ID) => everyone.filter((m) => m.userId === id).length
  const outsiders = allUsers.filter((u) => !memberships.some((m) => m.userId === u.id))

  return (
    <div className="card">
      <div className="card-head">
        <h3>فريق {company.short}</h3>
        <span className="num muted">{memberships.length}</span>
        <span className="spacer" />
        {isAdmin && <button className="btn sm" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> عضو جديد</button>}
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <thead><tr><th>الاسم</th>{isOwner && <th>الشركة</th>}{isOwner && <th>المراجع</th>}{isAdmin && <th>النوع</th>}{isAdmin && <th>الإيميل (للدخول)</th>}{access && <th>الدخول</th>}<th>واتساب</th><th>المسمى</th><th>الصلاحية</th><th>تابع لـ</th><th>مهام مفتوحة</th>{isAdmin && <th><span className="sr-only">إجراءات</span></th>}</tr></thead>
          <tbody>
            {memberships.map((m) => {
              const u = users[m.userId]
              const openCount = tasks.filter((t) => t.companyId === company.id && t.assigneeId === m.userId && t.status !== 'done').length
              return (
                <tr key={m.userId}>
                  <td><span className="row" style={{ gap: 8 }}><Avatar user={u} size="sm" />{isAdmin && u ? <NameInput user={u} /> : u?.name}{m.userId === me && <span className="muted"> (أنا)</span>}</span></td>
                  {isOwner && <td><CompanyPick user={u} company={company} companies={companies} theirs={everyone.filter((x) => x.userId === m.userId).map((x) => x.companyId)} fixed={m.userId === me} onPick={(to) => setMoving({ user: u, to })} /></td>}
                  {isOwner && (
                    <td>{m.userId === me ? '—' : (
                      <select className="select" style={{ minHeight: 36, minWidth: 150, padding: '6px 10px' }} value={memberships.some((x) => x.userId === m.reviewerId) ? m.reviewerId : ''} onChange={(e) => upsert({ ...m, reviewerId: e.target.value || undefined })} title="بيراجع شغله قبل ما يوصلك تستلمه" aria-label={`مراجع ${u?.name}`}>
                        <option value="">من غير مراجع</option>
                        {memberships.filter((x) => x.userId !== m.userId && x.userId !== me).map((x) => <option key={x.userId} value={x.userId}>{users[x.userId]?.name}</option>)}
                      </select>
                    )}</td>
                  )}
                  {isAdmin && (
                    <td><select className="select" style={{ minHeight: 36, minWidth: 90, padding: '6px 10px' }} value={u?.gender ?? 'm'} onChange={(e) => updateUser(m.userId, { gender: e.target.value as 'f' | 'm' })} aria-label={`نوع ${u?.name}`}>
                      <option value="m">ذكر</option>
                      <option value="f">أنثى</option>
                    </select></td>
                  )}
                  {isAdmin && (
                    <td><input className="input num" dir="ltr" type="email" style={{ minHeight: 36, padding: '6px 10px', minWidth: 190 }} key={u?.email ?? ''} defaultValue={u?.email ?? ''} placeholder="name@mail.com" onBlur={(e) => { const v = e.target.value.trim().toLowerCase() || undefined; if (v !== u?.email) updateUser(m.userId, { email: v }) }} aria-label={`إيميل ${u?.name}`} /></td>
                  )}
                  {access && <td><Access user={u} company={company} row={u?.email ? access[u.email.toLowerCase()] : undefined} mine={m.userId === me} onCode={(email, code) => setAccess((a) => ({ ...a, [email]: { email, joined: false, invite_code: code } }))} /></td>}
                  <td>
                    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      {isAdmin && <input className="input num" dir="ltr" inputMode="tel" style={{ minHeight: 36, padding: '6px 10px', minWidth: 130 }} key={u?.phone ?? ''} defaultValue={u?.phone ?? ''} placeholder="01xxxxxxxxx" onBlur={(e) => { const v = e.target.value.trim() || undefined; if (v !== u?.phone) updateUser(m.userId, { phone: v }) }} aria-label={`موبايل ${u?.name}`} />}
                      {!isAdmin && !waNumber(u?.phone) && <span className="muted">—</span>}
                      {m.userId !== me && waNumber(u?.phone) && (
                        <a className="btn wa icon sm" href={waLink(u?.phone, openTasksMessage(u, tasks.filter((t) => t.companyId === company.id && t.assigneeId === m.userId), company))} target="_blank" rel="noreferrer" aria-label={`ابعت لـ ${u?.name} مهامه على واتساب`} title="ابعتله مهامه المفتوحة على واتساب">
                          <Icon name="whatsapp" size={16} />
                        </a>
                      )}
                    </span>
                  </td>
                  <td>
                    {isAdmin ? <input className="input" style={{ minHeight: 36, padding: '6px 10px' }} value={m.title ?? ''} placeholder="—" onChange={(e) => upsert({ ...m, title: e.target.value })} aria-label="المسمى" /> : m.title ?? '—'}
                  </td>
                  <td>
                    {isOwner && m.userId === me && m.role === 'admin' ? (
                      <input className="input" style={{ minHeight: 36, minWidth: 110, padding: '6px 10px' }} key={u?.adminTitle ?? ''} defaultValue={u?.adminTitle ?? ''} placeholder={ROLE_LABEL.admin} title="الاسم اللي يظهر بدل مدير عام" onBlur={(e) => { const v = e.target.value.trim() || undefined; if (v !== u?.adminTitle) updateUser(m.userId, { adminTitle: v }) }} aria-label="الاسم اللي يظهر بدل مدير عام" />
                    ) : isAdmin && m.userId !== me && !(m.role === 'admin' && u?.adminTitle) ? (
                      <select className="select" style={{ minHeight: 36, minWidth: 110, padding: '6px 10px' }} value={m.role} onChange={(e) => upsert({ ...m, role: e.target.value as Role })} aria-label="الصلاحية">
                        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      </select>
                    ) : roleLabel(m.role, u)}
                  </td>
                  <td>
                    {isAdmin ? (
                      <select className="select" style={{ minHeight: 36, minWidth: 150, padding: '6px 10px' }} value={m.unitId ?? ''} onChange={(e) => upsert({ ...m, unitId: e.target.value || undefined })} aria-label="الوحدة">
                        <option value="">الشركة كلها</option>
                        {units.map((x) => <option key={x.id} value={x.id}>{UNIT_LABEL[x.type]}: {x.name}</option>)}
                      </select>
                    ) : units.find((x) => x.id === m.unitId)?.name ?? '—'}
                  </td>
                  <td className="num">{openCount}</td>
                  {isAdmin && (
                    <td>{m.userId !== me && <button className="btn ghost icon sm" aria-label={`شيل ${u?.name}`} onClick={async () => (await ask(`نشيل ${u?.name} من ${company.short}؟${allCompaniesOf(m.userId) < 2 ? ' دي آخر شركة ليه، فمش هيقدر يدخل مدار تاني.' : ''}${tasks.some((t) => t.companyId === company.id && t.assigneeId === m.userId && t.status !== 'done') ? ' ومهامه المفتوحة هتفضل باسمه لحد ما تتنقل لحد تاني.' : ''}`)) && remove(m.userId, company.id)}><Icon name="trash" size={16} /></button>}</td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
        مدير عام: بيشوف ويعدل كل حاجة في الشركة · مدير: بيشوف مهام وحدته واللي تحتها · مشاهد: بيشوف كل حاجة في الشركة، ويعدّل شغله هو بس · موظف: بيشوف مهامه بس
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
        <Icon name="whatsapp" size={12} />{' الزرار الأخضر جنب أي حد ليه رقم بيبعتله مهامه المفتوحة واتساب من رقمك انت.'}
      </div>

      {moving && <MoveModal user={moving.user} from={company} to={moving.to} onClose={() => setMoving(null)} />}

      {adding && (
        <Overlay onClose={() => setAdding(false)} label="عضو جديد">
          <form
            className="stack"
            style={{ gap: 14 }}
            onSubmit={(e) => {
              e.preventDefault()
              let userId = pick
              if (!userId) {
                if (!name.trim()) return
                userId = addUser({ name: name.trim(), phone: phone.trim() || undefined, email: email.trim().toLowerCase() || undefined, initials: initialsOf(name) })
              }
              upsert({ userId, companyId: company.id, role })
              setAdding(false); setPick(''); setName(''); setPhone(''); setEmail('')
            }}
          >
            <h2>{'ضيف حد لـ '}{company.short}</h2>
            {outsiders.length > 0 && (
              <label className="field"><span>من الناس اللي في شركاتك التانية</span>
                <select className="select" value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">— شخص جديد —</option>
                  {outsiders.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
            )}
            {!pick && (
              <>
                <label className="field"><span>الاسم</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
                <label className="field"><span>الإيميل (هيدخل بيه مدار)</span><input className="input num" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@mail.com" /></label>
                <label className="field"><span>رقم الموبايل (للواتساب)</span><input className="input num" inputMode="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+20 1xx xxx xxxx" /></label>
              </>
            )}
            <label className="field"><span>الصلاحية</span>
              <select className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </label>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn ghost" onClick={() => setAdding(false)}>إلغاء</button>
              <button className="btn primary" disabled={!pick && !name.trim()}>ضيف</button>
            </div>
          </form>
        </Overlay>
      )}
    </div>
  )
}

/** The person's company. Picking another one opens the move window, nothing changes before it is confirmed */
function CompanyPick({ user, company, companies, theirs, fixed, onPick }: { user?: User; company: Company; companies: Company[]; theirs: ID[]; fixed: boolean; onPick: (to: Company) => void }) {
  const others = companies.filter((c) => !theirs.includes(c.id))
  const also = companies.filter((c) => c.id !== company.id && theirs.includes(c.id))
  return (
    <>
      {fixed || !others.length ? <span style={{ whiteSpace: 'nowrap' }}>{company.short}</span> : (
        <select className="select" style={{ minHeight: 36, minWidth: 120, padding: '6px 10px' }} value={company.id} onChange={(e) => { const to = others.find((c) => c.id === e.target.value); if (to) onPick(to) }} aria-label={`شركة ${user?.name}`}>
          <option value={company.id}>{company.short}</option>
          {others.map((c) => <option key={c.id} value={c.id}>{c.short}</option>)}
        </select>
      )}
      {also.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>وكمان في {also.map((c) => c.short).join('، ')}</div>}
    </>
  )
}

function MoveModal({ user, from, to, onClose }: { user: User; from: Company; to: Company; onClose: () => void }) {
  const me = useStore((s) => s.currentUserId)!
  const m = useStore((s) => s.memberships).find((x) => x.userId === user.id && x.companyId === from.id)
  const open = useStore((s) => s.tasks).filter((t) => t.companyId === from.id && t.status !== 'done')
  const checkedIn = useStore((s) => s.attendance).some((a) => a.userId === user.id && a.companyId === from.id && isOpenShift(a))
  const upsert = useStore((s) => s.upsertMembership)
  const move = useStore((s) => s.moveMember)
  const toast = useUI((s) => s.toast)
  const [both, setBoth] = useState(false)
  const [takeTasks, setTakeTasks] = useState(true)
  const [role, setRole] = useState<Role>(m?.role ?? 'employee')
  const tasks = open.filter((t) => t.assigneeId === user.id).length
  const steps = open.some((t) => t.assigneeId !== user.id && t.subtasks.some((x) => x.assigneeId === user.id && !x.done))
  const choice = (on: boolean, pick: () => void, name: string, title: string, note: string) => (
    <label className="row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
      <input type="radio" name={name} checked={on} onChange={pick} style={{ marginTop: 5 }} />
      <span><span style={{ fontWeight: 600 }}>{title}</span><span className="muted" style={{ display: 'block', fontSize: 13 }}>{note}</span></span>
    </label>
  )

  return (
    <Overlay onClose={onClose} label="تغيير الشركة">
      <form className="stack" style={{ gap: 16 }} onSubmit={(e) => {
        e.preventDefault()
        if (both) upsert({ userId: user.id, companyId: to.id, role, title: m?.title })
        else move(user.id, from.id, to.id, { role, takeTasks }, me)
        toast({ title: both ? `${user.name} بقى في ${from.short} و${to.short}` : `${user.name} اتنقل لـ ${to.short}`, tone: 'ok' })
        onClose()
      }}>
        <h2>{user.name}: من {from.short} لـ {to.short}</h2>
        <div className="stack" style={{ gap: 10 }} role="radiogroup" aria-label="النقل">
          {choice(!both, () => setBoth(false), 'how', `يتنقل لـ ${to.short}`, `هيخرج من ${from.short}. حضوره ودرجاته ومهامه اللي خلصت هيفضلوا محفوظين هناك.`)}
          {choice(both, () => setBoth(true), 'how', 'يشتغل في الاتنين', `هيفضل في ${from.short} زي ما هو، ويتضاف في ${to.short}.`)}
        </div>
        {!both && tasks > 0 && (
          <div className="stack" style={{ gap: 10 }} role="radiogroup" aria-label="المهام المفتوحة">
            <h3>مهامه المفتوحة ({tasks})</h3>
            {choice(takeTasks, () => setTakeTasks(true), 'tasks', 'تتنقل معاه', `هتبقى مهام ${to.short}، ويكمل عليها عادي.`)}
            {choice(!takeTasks, () => setTakeTasks(false), 'tasks', `تفضل في ${from.short}`, 'هتبقى من غير مسؤول لحد ما تديها لحد تاني.')}
          </div>
        )}
        <label className="field"><span>صلاحيته في {to.short}</span>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        </label>
        {!both && steps && <div className="muted" style={{ fontSize: 13 }}>عليه خطوات مفتوحة في مهام ناس تانية في {from.short}، وهترجع لأصحاب المهام.</div>}
        {!both && checkedIn && <div style={{ fontSize: 13, color: 'var(--rose)' }}>هو مسجل حضور دلوقتي في {from.short}. الأحسن تنقله بعد ما يسجل انصراف.</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
          <button className="btn primary">{both ? 'ضيفه' : 'انقله'}</button>
        </div>
      </form>
    </Overlay>
  )
}

/** Whether this person signed in, and the invite code to send them if not */
function Access({ user, company, row, mine, onCode }: { user?: User; company: Company; row?: TeamAccess; mine: boolean; onCode: (email: string, code: string) => void }) {
  const toast = useUI((s) => s.toast)
  const isOwner = useIsOwner()
  const [pass, setPass] = useState<string>()
  if (!user?.email) return <span className="muted" style={{ fontSize: 12 }}>محتاج إيميل</span>
  if (mine) return <span className="muted" style={{ fontSize: 12 }}>أنا</span>
  if (!row) return <span className="muted" style={{ fontSize: 12 }}>—</span>
  const renew = async () => {
    const code = await newInvite(row.email)
    if (code) onCode(row.email, code)
    else toast({ title: 'مقدرناش نعمل كود جديد', tone: 'warn' })
  }
  if (row.joined)
    return (
      <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <span className="pill" style={{ background: 'rgba(21,128,61,.12)', color: 'var(--green)' }}>دخل</span>
        {isOwner && <button className="btn sm" title="لو نسي الباسورد" onClick={async () => {
          if (!(await ask(`نعمل باسورد جديد لـ ${user.name}؟ القديم هيبطل، وهيخرج من كل أجهزته لحد ما يدخل بالجديد.`))) return
          const p = await resetPassword(row.email)
          if (p) setPass(p)
          else toast({ title: 'مقدرناش نعمل باسورد جديد', body: 'اتأكد من النت وجرب تاني', tone: 'warn' })
        }}>باسورد جديد</button>}
        {pass && <PasswordModal user={user} email={row.email} pass={pass} onClose={() => setPass(undefined)} />}
        <button className="btn ghost sm" title="يوقف الحساب الحالي ويطلع كود جديد" onClick={async () => (await ask(`نقفل دخول ${user.name} ونعمل كود جديد؟ هيخرج من مدار لحد ما يكتب الكود. الباسورد بتاعه مش هيتغير، فلو ناسيه الكود مش هيدخله.`)) && renew()}>كود جديد</button>
      </span>
    )
  if (!row.invite_code) return <button className="btn sm" onClick={renew}>اعمل كود</button>
  const text = `أهلاً ${user.name.split(' ')[0]}، ده كود دخولك لمدار (${company.name}): ${row.invite_code}\nافتح ${location.origin + location.pathname} واختار "أول مرة"، وسجل بالإيميل ${row.email}، وبعدها اكتب الكود.`
  return (
    <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <code className="num" dir="ltr" style={{ userSelect: 'all', fontWeight: 600 }}>{row.invite_code}</code>
      <button className="btn ghost sm" onClick={async () => { try { await navigator.clipboard.writeText(text); toast({ title: 'اتنسخت رسالة الدعوة', body: 'فيها اللينك والكود', tone: 'ok' }) } catch { toast({ title: 'انسخ الكود بإيدك', tone: 'warn' }) } }}>انسخ الدعوة</button>
      {waNumber(user.phone) && <a className="btn wa icon sm" href={waLink(user.phone, text)} target="_blank" rel="noreferrer" aria-label={`ابعت الدعوة لـ ${user.name} على واتساب`}><Icon name="whatsapp" size={16} /></a>}
    </span>
  )
}

/** The new password, shown this once, ready to send */
function PasswordModal({ user, email, pass, onClose }: { user: User; email: string; pass: string; onClose: () => void }) {
  const toast = useUI((s) => s.toast)
  const text = `أهلاً ${user.name.split(' ')[0]}، ده باسورد مؤقت لمدار: ${pass}\nافتح ${location.origin + location.pathname} واختار "دخول"، واكتب الإيميل ${email} والباسورد ده، وبعدها هتختار باسورد جديد ليك.`
  return (
    <Overlay onClose={onClose} label="باسورد جديد">
      <div className="stack" style={{ gap: 14 }}>
        <h2>باسورد مؤقت لـ {user.name}</h2>
        <div className="card num" dir="ltr" style={{ userSelect: 'all', fontSize: 26, fontWeight: 700, letterSpacing: 2, textAlign: 'center' }}>{pass}</div>
        <p className="soft" style={{ margin: 0, fontSize: 14 }}>ابعته ليه دلوقتي، لأنه مش هيظهر تاني. أول ما يدخل بيه هيختار باسورد جديد ليه.</p>
        <div className="row wrap">
          <button className="btn primary" onClick={async () => { try { await navigator.clipboard.writeText(text); toast({ title: 'اتنسخت الرسالة', body: 'فيها اللينك والباسورد', tone: 'ok' }) } catch { toast({ title: 'انسخ الباسورد بإيدك', tone: 'warn' }) } }}>انسخ الرسالة</button>
          {waNumber(user.phone) && <a className="btn wa" href={waLink(user.phone, text)} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={18} /> ابعتها على واتساب</a>}
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>خلاص</button>
        </div>
      </div>
    </Overlay>
  )
}

/* ---------- company settings ---------- */

const TIMEZONES: [string, string][] = [['Africa/Cairo', 'القاهرة'], ['Asia/Riyadh', 'الرياض'], ['Asia/Dubai', 'دبي'], ['Asia/Kuwait', 'الكويت'], ['Asia/Qatar', 'الدوحة'], ['Asia/Amman', 'عمّان'], ['Asia/Beirut', 'بيروت'], ['Africa/Tripoli', 'طرابلس'], ['Africa/Casablanca', 'الدار البيضاء'], ['Europe/London', 'لندن']]

function CompanySettings({ company, onDeleted }: { company: Company; onDeleted: () => void }) {
  const update = useStore((s) => s.updateCompany)
  const removeCompany = useStore((s) => s.removeCompany)
  const owner = useSync((s) => s.status === 'off' || isOwnerRole(s.role))
  const toast = useUI((s) => s.toast)
  const [c, setC] = useState(company)
  const [locating, setLocating] = useState(false)
  const set = <K extends keyof Company>(k: K, v: Company[K]) => setC((x) => ({ ...x, [k]: v }))

  const useHere = () => {
    if (!navigator.geolocation) return toast({ title: 'الجهاز مش بيدعم تحديد الموقع', tone: 'warn' })
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false)
        set('geofence', { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), radius: c.geofence?.radius ?? 150, label: c.geofence?.label ?? 'المقر الرئيسي' })
      },
      () => { setLocating(false); toast({ title: 'مش قادرين نحدد الموقع', body: 'اسمح بالموقع وجرب تاني', tone: 'warn' }) },
      { enableHighAccuracy: true, timeout: 15000 },
    )
  }

  return (
    <form
      className="grid grid-2"
      style={{ alignItems: 'start' }}
      onSubmit={(e) => { e.preventDefault(); const patch = Object.fromEntries((Object.keys({ ...company, ...c }) as (keyof Company)[]).filter((k) => c[k] !== company[k]).map((k) => [k, c[k]])); update(company.id, patch); toast({ title: 'اتحفظت إعدادات الشركة', tone: 'ok' }) }}
    >
      <div className="card stack" style={{ gap: 14 }}>
        <h3>البيانات</h3>
        <label className="field"><span>اسم الشركة</span><input className="input" value={c.name} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="field"><span>اسم مختصر (بيظهر في الفلاتر)</span><input className="input" value={c.short} onChange={(e) => set('short', e.target.value)} /></label>
        <div className="field"><span>لون الشركة</span>
          <div className="row wrap">
            {COMPANY_COLORS.map((col) => (
              <button type="button" key={col} aria-label={`لون ${col}`} aria-pressed={c.color === col} onClick={() => set('color', col)}
                style={{ width: 36, height: 36, borderRadius: 12, background: col, border: c.color === col ? '3px solid #16101B' : '3px solid transparent', boxShadow: `0 0 12px ${hexA(col, 0.5)}`, cursor: 'pointer' }} />
            ))}
          </div>
        </div>
      </div>
      <div className="card stack" style={{ gap: 14 }}>
        <h3>الحضور</h3>
        <div className="grid grid-3" style={{ gap: 10 }}>
          <label className="field"><span>بداية اليوم</span><input className="input" type="time" value={c.workStart} onChange={(e) => set('workStart', e.target.value)} /></label>
          <label className="field"><span>نهاية اليوم</span><input className="input" type="time" value={c.workEnd} onChange={(e) => set('workEnd', e.target.value)} /></label>
          <label className="field"><span>سماح (دقايق)</span><input className="input num" type="number" min={0} max={120} value={c.graceMinutes} onChange={(e) => set('graceMinutes', Number(e.target.value))} /></label>
        </div>
        {c.workEnd <= c.workStart && <div className="muted" style={{ fontSize: 12 }}>الشيفت بيخلص بعد نص الليل، فالحضور والانصراف بيتحسبوا على اليوم اللي بدأ فيه.</div>}
        <div className="field"><span>أيام الشغل</span>
          <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="أيام الشغل">
            {DAY_NAMES.map((d, i) => {
              const days = c.workDays?.length ? c.workDays : DEFAULT_WORKDAYS
              const on = days.includes(i)
              return <button key={d} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => set('workDays', on ? days.filter((x) => x !== i) : [...days, i].sort())}>{d}</button>
            })}
          </div>
        </div>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={!!c.countAbsence} onChange={(e) => set('countAbsence', e.target.checked)} style={{ width: 20, height: 20, accentColor: c.color }} />
          <span>الغياب في يوم شغل من غير إجازة يتحسب في التقييم</span>
        </label>
        <label className="field"><span>توقيت الشركة</span>
          <select className="select" value={c.tz ?? DEFAULT_TZ} onChange={(e) => set('tz', e.target.value)}>
            {TIMEZONES.concat(TIMEZONES.some(([z]) => z === (c.tz ?? DEFAULT_TZ)) ? [] : [[c.tz!, c.tz!]]).map(([z, n]) => <option key={z} value={z}>{n}</option>)}
          </select>
        </label>
        <div className="field">
          <span>مكان الشركة (للحضور بالموقع)</span>
          {c.geofence ? (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row wrap">
                <input className="input" style={{ flex: 1, minWidth: 140 }} value={c.geofence.label ?? ''} onChange={(e) => set('geofence', { ...c.geofence!, label: e.target.value })} aria-label="اسم المكان" />
                <label className="row" style={{ gap: 6 }}><span className="muted" style={{ fontSize: 13 }}>النطاق</span>
                  <input className="input num" style={{ width: 90 }} type="number" min={30} max={2000} value={c.geofence.radius} onChange={(e) => set('geofence', { ...c.geofence!, radius: Number(e.target.value) })} aria-label="النطاق بالمتر" />
                  <span className="muted" style={{ fontSize: 13 }}>متر</span></label>
              </div>
              <div className="muted num" style={{ fontSize: 12 }} dir="ltr">{c.geofence.lat}, {c.geofence.lng}</div>
              <div className="row wrap">
                <button type="button" className="btn sm" onClick={useHere} disabled={locating}><Icon name="gps" size={16} /> {locating ? 'بنحدد…' : 'حدّث من مكاني الحالي'}</button>
                <button type="button" className="btn ghost sm" onClick={() => set('geofence', undefined)}>شيل المكان</button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn" onClick={useHere} disabled={locating} style={{ alignSelf: 'flex-start' }}><Icon name="gps" size={18} /> {locating ? 'بنحدد…' : 'استخدم مكاني الحالي كمقر'}</button>
          )}
        </div>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={c.strictGeofence} onChange={(e) => set('strictGeofence', e.target.checked)} style={{ width: 20, height: 20, accentColor: c.color }} />
          <span>امنع الحضور من برة النطاق (بالموقع أو بالكود)</span>
        </label>
        <div className="muted" style={{ fontSize: 12 }}>لو مفيش علامة، الحضور من برة بيتسجل بس بيظهر للمدير إنه "برة المقر".</div>
      </div>
      <div className="row span-2" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="btn danger" onClick={async () => { if (await ask(`نمسح ${company.name} وكل مهامها وحضورها وتقييماتها؟${owner ? ' هننزل نسخة احتياطية على جهازك الأول.' : ''}`, company.name)) { if (owner) downloadBackup(); removeCompany(company.id); onDeleted() } }}>
          <Icon name="trash" size={18} />{' امسح الشركة'}
        </button>
        <button className="btn primary">احفظ الإعدادات</button>
      </div>
    </form>
  )
}

function NewCompany({ onClose, onCreated }: { onClose: () => void; onCreated: (id: ID) => void }) {
  const me = useStore((s) => s.currentUserId)!
  const count = useStore((s) => s.companies.length)
  const addCompany = useStore((s) => s.addCompany)
  const [name, setName] = useState('')
  return (
    <Overlay onClose={onClose} label="شركة جديدة">
      <form
        className="stack"
        style={{ gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          const short = name.trim().split(/\s+/)[0]
          const id = addCompany({ name: name.trim(), short, color: COMPANY_COLORS[count % COMPANY_COLORS.length], workStart: '09:00', workEnd: '17:00', graceMinutes: 15, strictGeofence: false }, me)
          onCreated(id)
        }}
      >
        <h2>شركة جديدة</h2>
        <label className="field"><span>اسم الشركة</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="muted" style={{ fontSize: 13 }}>هتبقى المدير العام فيها، وبعدها تضيف الهيكل والفريق.</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
          <button className="btn primary" disabled={!name.trim()}>اعمل الشركة</button>
        </div>
      </form>
    </Overlay>
  )
}
