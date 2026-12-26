import { useEffect, useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { roleIn } from '../lib/access'
import { useSync } from '../lib/sync'
import { odoo, type OdooConnection } from '../lib/odoo'
import type { Company } from '../lib/types'
import { DEFAULT_WORKDAYS, monthKey } from '../lib/performance'
import { DAY_NAMES, fmtDay, fmtTime } from '../lib/utils'
import { CompanyTag } from './ui'
import { Icon } from './Icon'
import { syncOn } from './Sync'

/** Settings card: each company links its own Odoo database; check-ins/outs feed attendance and the commitment score */
export function OdooCard() {
  const email = useSync((s) => s.email)
  const role = useSync((s) => s.role)
  const isOwner = role === 'owner' || role === 'owner-new'
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const companies = useStore((s) => s.companies).filter((c) => isOwner || roleIn(memberships, me, c.id) === 'admin')
  const allowed = isOwner || companies.length > 0
  const [conns, setConns] = useState<OdooConnection[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!syncOn() || !email || !allowed) return
    let off = false
    odoo<{ connections: OdooConnection[] }>('status')
      .then((r) => { if (!off) setConns(r.connections) })
      .catch((e) => { if (!off) setError((e as Error).message) })
    return () => { off = true }
  }, [email, allowed])

  if (!syncOn() || !allowed) return null
  const put = (c: OdooConnection | null, companyId: string) =>
    setConns((xs) => [...(xs ?? []).filter((x) => x.companyId !== companyId), ...(c ? [c] : [])])

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="row"><Icon name="clock" /><h2 style={{ flex: 1 }}>الحضور من أودو</h2></div>
      <p className="soft" style={{ margin: 0, fontSize: 14 }}>
        كل شركة بتتربط بقاعدة أودو بتاعتها. بصمات الحضور والانصراف والإجازات بتنزل في مدار كل 10 دقايق، وبتتحسب في "الالتزام بالمواعيد" في التقييم الشهري: التأخير، والخروج بدري، والغياب من غير إجازة.
      </p>
      {!conns && !error && <span className="muted">بنشوف حالة الربط…</span>}
      {error && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}
      {conns && companies.map((c) => <CompanyOdoo key={c.id} company={c} conn={conns.find((x) => x.companyId === c.id) ?? null} isOwner={isOwner} onChange={(x) => put(x, c.id)} />)}
      {conns && !companies.length && <span className="muted">ضيف شركة الأول من صفحة الهيكل.</span>}
    </div>
  )
}

function CompanyOdoo({ company, conn, isOwner, onChange }: { company: Company; conn: OdooConnection | null; isOwner: boolean; onChange: (c: OdooConnection | null) => void }) {
  const updateCompany = useStore((s) => s.updateCompany)
  const toast = useUI((s) => s.toast)
  const users = useStore((s) => s.users)
  const memberships = useStore((s) => s.memberships)
  const team = users.filter((u) => memberships.some((m) => m.userId === u.id && m.companyId === company.id))
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ url: '', db: '', login: '', apiKey: '', since: '' })
  const r = conn?.lastResult
  const err = r?.lastError && (!r.at || r.lastError.at > r.at) ? r.lastError : null

  const run = async (action: 'sync' | 'resync' | 'configure' | 'disconnect' | 'link', extra: Record<string, unknown> = {}) => {
    setBusy(action); setError('')
    try {
      const x = await odoo(action, { companyId: company.id, ...extra })
      if (action === 'disconnect') { onChange(null); updateCompany(company.id, { odooLinked: false }) }
      else { onChange(x); if (!company.odooLinked) updateCompany(company.id, { odooLinked: true }) }
      return x
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally { setBusy('') }
  }

  const days = company.workDays?.length ? company.workDays : DEFAULT_WORKDAYS
  const sameHours = !!r?.schedule && r.schedule.from === company.workStart && r.schedule.to === company.workEnd && [...days].sort().join() === [...r.schedule.days].sort().join()

  /** one Odoo employee and who they are in Madar. undefined = not known yet, null = the owner said they aren't in Madar */
  const personRow = ({ id, name, email, userId }: { id: number; name: string; email: string | null; userId?: string | null }) => (
    <div key={id} className="row wrap" style={{ gap: 8, padding: '4px 0' }}>
      <span style={{ flex: 1, minWidth: 160 }}>{name} <span className="muted num" dir="ltr" style={{ fontSize: 12 }}>{email ?? ''}</span></span>
      <select className="select" style={{ width: 'auto', minWidth: 170 }} aria-label={`${name} مين في مدار`} disabled={!isOwner || !!busy} value={userId === null ? 'none' : userId ?? ''}
        onChange={(e) => { if (e.target.value) run('link', { employeeId: id, userId: e.target.value === 'none' ? '' : e.target.value }) }}>
        {userId === undefined && <option value="">اختار…</option>}
        {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        <option value="none">مش في مدار</option>
      </select>
    </div>
  )

  const connectForm = (
    <form
      className="stack"
      style={{ gap: 10 }}
      onSubmit={async (e) => {
        e.preventDefault()
        const ok = await run('configure', form)
        if (ok) { setEditing(false); setForm((f) => ({ ...f, apiKey: '' })); toast({ title: `أودو ${company.short} اتربط`, body: `${ok.lastResult?.added ?? 0} بصمة نزلت`, tone: 'ok' }) }
      }}
    >
      <label className="field"><span>رابط أودو بتاع {company.short}</span>
        <input className="input num" dir="ltr" required placeholder="https://mycompany.odoo.com" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
      </label>
      <label className="field"><span>اسم قاعدة البيانات (سيبه فاضي لو أودو أونلاين)</span>
        <input className="input num" dir="ltr" value={form.db} onChange={(e) => setForm({ ...form, db: e.target.value })} />
      </label>
      <label className="field"><span>إيميل الدخول على أودو</span>
        <input className="input num" dir="ltr" type="email" required autoComplete="off" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} />
      </label>
      <label className="field"><span>اسحب الحضور من أول يوم</span>
        <input className="input" type="date" required value={form.since} onChange={(e) => setForm({ ...form, since: e.target.value })} />
      </label>
      <label className="field"><span>مفتاح الـ API {conn ? '(سيبه فاضي عشان يفضل القديم)' : ''}</span>
        <input className="input num" dir="ltr" type="password" autoComplete="new-password" required={!conn} value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
      </label>
      <details className="soft" style={{ fontSize: 13 }}>
        <summary style={{ cursor: 'pointer' }}>أجيب مفتاح الـ API منين؟</summary>
        <ol style={{ margin: '8px 0 0', paddingInlineStart: 20, lineHeight: 1.9 }}>
          <li>ادخل أودو الشركة دي بحساب شايف حضور كل الموظفين (مدير الموارد البشرية مثلًا).</li>
          <li>دوس على صورتك فوق ← التفضيلات (Preferences / My Profile).</li>
          <li>تبويب أمان الحساب (Account Security) ← مفتاح API جديد (New API Key).</li>
          <li>{'اكتب اسم زي "مدار"، وانسخ المفتاح وحطه هنا. أودو مش هيوريهولك تاني.'}</li>
        </ol>
        <p style={{ margin: '8px 0 0' }}>المفتاح بيتحفظ على سيرفر مدار بس، ومش بيظهر لحد. أودو بينهيه بعد 3 شهور بالكتير، ومدار هينبهك لما ده يحصل. لو أودو أونلاين، الربط محتاج باقة Custom.</p>
      </details>
      <div className="row wrap">
        <button className="btn primary" disabled={!!busy}>{busy === 'configure' ? 'بنجرب الدخول…' : 'اربط وجرب'}</button>
        <button type="button" className="btn ghost" onClick={() => setEditing(false)}>إلغاء</button>
      </div>
    </form>
  )

  return (
    <div className="stack" style={{ gap: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 14 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <CompanyTag company={company} />
        <span className="spacer" />
        {conn
          ? <span className="row" style={{ gap: 6, fontSize: 13 }}><span className="cdot" style={{ background: err ? 'var(--rose)' : 'var(--green)', boxShadow: `0 0 8px ${err ? 'var(--rose)' : 'var(--green)'}` }} />{err ? 'فيه مشكلة' : 'مربوطة'}</span>
          : <span className="muted" style={{ fontSize: 13 }}>مش مربوطة</span>}
      </div>

      {editing && isOwner ? connectForm : !conn ? (
        isOwner
          ? <div><button className="btn" onClick={() => { setForm({ url: '', db: '', login: '', apiKey: '', since: `${monthKey()}-01` }); setEditing(true) }}><Icon name="plus" size={18} />{' اربط أودو '}{company.short}</button></div>
          : <span className="muted" style={{ fontSize: 13 }}>صاحب مدار هو اللي يربط أودو.</span>
      ) : (
        <>
          <div className="soft num" dir="ltr" style={{ fontSize: 13, textAlign: 'start' }}>{conn.url}{conn.db ? ` · ${conn.db}` : ''} · {conn.login}</div>
          {r?.at && (
            <div style={{ fontSize: 14 }}>
              آخر تحديث {fmtDay(r.at)} الساعة <span className="num">{fmtTime(r.at)}</span>
              {' · '}<span className="num">{r.matched ?? 0}</span> من <span className="num">{r.employees ?? 0}</span> موظف متوصلين بأسمائهم في مدار
              {r.added ? <> · <span className="num">{r.added}</span> بصمة جديدة</> : null}
            </div>
          )}
          {err && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>آخر محاولة فشلت: {err.detail || err.error}</div>}
          {(r?.odooCompanyList?.length ?? 0) > 1 && (
            <label className="field"><span>قاعدة أودو دي فيها أكتر من شركة. مين فيهم {company.short}؟</span>
              <select className="select" disabled={!isOwner || !!busy} value={conn.odooCompanyId ?? ''} onChange={(e) => run('configure', { url: conn.url, db: conn.db, login: conn.login, odooCompanyId: e.target.value ? Number(e.target.value) : null })}>
                <option value="">كلهم (حضور كل الشركات هينزل هنا)</option>
                {r!.odooCompanyList!.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          {!!r?.unmatchedEmployees?.length && (
            <details style={{ fontSize: 14 }}>
              <summary style={{ cursor: 'pointer', color: 'var(--amber)' }}>{r.unmatchedEmployees.length} موظف في أودو مش لاقيينهم في مدار</summary>
              <p className="soft" style={{ margin: '6px 0' }}>{isOwner ? 'اختار كل واحد فيهم مين في مدار، وحضوره هينزل على طول.' : 'صاحب مدار يقدر يختار كل واحد فيهم مين.'}</p>
              {r.unmatchedEmployees.map((e) => personRow(e))}
            </details>
          )}

          {!!r?.people?.length && (
            <details style={{ fontSize: 14 }}>
              <summary style={{ cursor: 'pointer' }}>مين متوصل بمين</summary>
              <div style={{ marginTop: 6 }}>{r.people.map((e) => personRow(e))}</div>
            </details>
          )}
          {r?.schedule && !sameHours && (
            <div className="stack" style={{ gap: 6, fontSize: 14 }}>
              <span>مواعيد الشركة في أودو: <span className="num">{r.schedule.from}</span> لـ <span className="num">{r.schedule.to}</span>، {r.schedule.days.map((d) => DAY_NAMES[d]).join('، ')}{r.schedule.mixed ? ' (فيه أيام مواعيدها مختلفة، ودي الأكتر تكرارًا)' : ''}. مدار بيحسب التأخير دلوقتي على <span className="num">{company.workStart}</span> لـ <span className="num">{company.workEnd}</span>.</span>
              {isOwner && <div><button className="btn sm" disabled={!!busy} onClick={async () => { updateCompany(company.id, { workStart: r.schedule!.from, workEnd: r.schedule!.to, workDays: r.schedule!.days }); toast({ title: 'مدار بقى على مواعيد أودو', body: 'عشان الأيام اللي فاتت تتحسب عليها، دوس "اسحب التاريخ كله تاني"', tone: 'ok' }) }}>خلي مدار على مواعيد أودو</button></div>}
            </div>
          )}
          {!!r?.schedule?.others.length && <div className="muted" style={{ fontSize: 13 }}>ليهم مواعيد تانية في أودو، ومدار بيحسبهم على مواعيد الشركة: {r.schedule.others.join('، ')}</div>}

          <div className="muted" style={{ fontSize: 12 }}>التأخير بعد <span className="num">{company.workStart}</span> + <span className="num">{company.graceMinutes}</span> دقيقة سماح، والخروج البدري قبل <span className="num">{company.workEnd}</span> بأكتر من فترة السماح. المواعيد وأيام الشغل وحساب الغياب بتتغير من صفحة الهيكل ← إعدادات الشركة.</div>

          <div className="row wrap">
            <button className="btn primary sm" disabled={!!busy} onClick={async () => { const x = await run('sync'); if (x) toast({ title: `اتحدّث من أودو ${company.short}`, body: `${x.lastResult?.added ?? 0} جديد · ${x.lastResult?.changed ?? 0} اتعدّل`, tone: 'ok' }) }}>
              <Icon name="refresh" size={16} /> {busy === 'sync' ? 'بنسحب…' : 'حدّث دلوقتي'}
            </button>
            {isOwner && <button className="btn sm" disabled={!!busy} title="بعد ما تغيّر المواعيد أو الإيميلات" onClick={async () => { const x = await run('resync'); if (x) toast({ title: 'اتحسب التاريخ كله من جديد', tone: 'ok' }) }}>{busy === 'resync' ? 'بنعيد الحساب…' : 'اسحب التاريخ كله تاني'}</button>}
            {isOwner && <button className="btn ghost sm" disabled={!!busy} onClick={() => { setForm({ url: conn.url ?? '', db: conn.db ?? '', login: conn.login ?? '', apiKey: '', since: conn.since ?? `${monthKey()}-01` }); setEditing(true) }}>غيّر قاعدة البيانات</button>}
            {isOwner && <button className="btn ghost danger sm" disabled={!!busy} onClick={async () => (await ask(`نفصل أودو ${company.short}؟ الأيام اللي نزلت هتفضل موجودة، والموظفين هيرجعوا يسجلوا حضورهم من مدار.`)) && run('disconnect')}>افصل</button>}
          </div>
        </>
      )}
      {error && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}
    </div>
  )
}
