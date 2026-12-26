import { useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { ask, useStore, useUI } from '../lib/store'
import { roleIn, seesAll, useMyCompanies, useUserMap, watchedBy } from '../lib/access'
import { checkCode, qrPayload, qrReader, shortCode } from '../lib/qr'
import { isForgotten, isOpenShift, OPEN_SHIFT_HOURS, shiftOf } from '../lib/shift'
import { companyQr } from '../lib/sync'
import type { AttendanceRecord, CheckMethod, Company } from '../lib/types'
import { fmtDay, fmtDuration, fmtShortDate, fmtTime, fromLocalInput, haversine, isToday, minutesBetween, toLocalInput } from '../lib/utils'
import { Avatar, CompanyTag, Overlay } from '../components/ui'
import { Icon } from '../components/Icon'
import { LeavesCard } from '../components/Leaves'

const METHOD_LABEL: Record<CheckMethod, string> = { qr: 'كود', gps: 'موقع', manual: 'يدوي', odoo: 'أودو' }

function getPosition(): Promise<GeolocationPosition> {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('الجهاز ده مش بيدعم تحديد الموقع'))
    navigator.geolocation.getCurrentPosition(res, (e) => rej(new Error(e.code === 1 ? 'محتاجين إذن الموقع عشان نسجل الحضور' : 'مش قادرين نحدد موقعك، جرب تاني')), {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0,
    })
  })
}

export function Attendance() {
  const me = useStore((s) => s.currentUserId)!
  const attendance = useStore((s) => s.attendance)
  const memberships = useStore((s) => s.memberships)
  const units = useStore((s) => s.units)
  const tasks = useStore((s) => s.tasks)
  const checkIn = useStore((s) => s.checkIn)
  const checkOut = useStore((s) => s.checkOut)
  const savePlan = useStore((s) => s.setPlan)
  const updateTask = useStore((s) => s.updateTask)
  const toast = useUI((s) => s.toast)
  const filter = useUI((s) => s.companyFilter)
  const companies = useMyCompanies()
  const users = useUserMap()
  const [companyId, setCompanyId] = useState<string>(() => (filter !== 'all' ? filter : companies[0]?.id ?? ''))
  useEffect(() => { if (filter !== 'all') setCompanyId(filter) }, [filter])
  const company = companies.find((c) => c.id === companyId) ?? companies[0]

  const [method, setMethod] = useState<CheckMethod>('gps')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scanOpen, setScanOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [outOpen, setOutOpen] = useState(false)
  const [fixing, setFixing] = useState<AttendanceRecord | null>(null)
  const [, tick] = useState(0)
  useEffect(() => { const h = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(h) }, [])

  const myTasks = useMemo(
    () => tasks.filter((t) => company && t.companyId === company.id && t.assigneeId === me && t.status !== 'done'),
    [tasks, company, me],
  )
  const suggested = useMemo(
    () => myTasks.filter((t) => !t.dueAt || new Date(t.dueAt) <= new Date(Date.now() + 864e5)).map((t) => t.id),
    [myTasks],
  )
  const [plan, setPlan] = useState<string[] | null>(null)
  const planned = plan ?? suggested

  if (!company)
    return <div className="card"><p className="soft">ضيف شركة الأول من الهيكل التنظيمي عشان تقدر تسجل حضور.</p></div>

  const role = roleIn(memberships, me, company.id)
  const today = shiftOf(company, new Date()).day
  const isShiftToday = (a: AttendanceRecord) => shiftOf(company, a.checkInAt).day === today
  const byTime = (a: AttendanceRecord, b: AttendanceRecord) => a.checkInAt.localeCompare(b.checkInAt)
  const mineHere = attendance.filter((a) => a.userId === me && a.companyId === company.id)
  // linked to Odoo: people check in there, and here they only see it and pick the day's plan
  const linked = !!company.odooLinked
  const open = linked ? undefined : mineHere.filter((a) => a.method !== 'odoo' && isOpenShift(a)).sort(byTime).at(-1)
  const forgotten = linked ? undefined : mineHere.filter((a) => a.method !== 'odoo' && isForgotten(a)).sort(byTime).at(-1)
  const fromOdoo = mineHere.filter((a) => a.method === 'odoo' && isShiftToday(a)).sort(byTime)
  const odooIn = linked ? fromOdoo[0] : undefined
  const odooOut = fromOdoo.at(-1)?.checkOutAt ? fromOdoo.at(-1) : undefined
  /** today's plan is chosen: with the check-in, or on Odoo's */
  const planOf = open ?? (odooIn?.plannedTaskIds.length ? odooIn : undefined)
  const history = attendance.filter((a) => a.userId === me).sort((a, b) => +new Date(b.checkInAt) - +new Date(a.checkInAt)).slice(0, 10)

  const finishCheckIn = (rec: Pick<AttendanceRecord, 'method' | 'location' | 'distanceM' | 'insideFence' | 'unverified'>) => {
    const { late } = checkIn({ userId: me, companyId: company.id, checkInAt: new Date().toISOString(), plannedTaskIds: planned, ...rec })
    toast({ title: late ? 'اتسجل حضورك (متأخر شوية)' : 'اتسجل حضورك، يوم موفق!', body: `${company.short} · ${planned.length} مهام في خطة اليوم`, tone: late ? 'warn' : 'ok' })
    if (rec.insideFence === false) toast({ title: 'اتسجل الحضور من برة المقر', body: `على بعد ${rec.distanceM} متر، والمدير هيشوف ده`, tone: 'warn' })
    if (rec.unverified) toast({ title: 'الكود هيتراجع لما النت يرجع', body: 'الحضور اتسجل، والمدير هيشوف إنه لسه متأكدش', tone: 'warn' })
    setPlan(null)
  }

  /** where I am, against the company's place. Throws the message to show when that stops the check-in */
  const locate = async (): Promise<Pick<AttendanceRecord, 'location' | 'distanceM' | 'insideFence'>> => {
    const pos = await getPosition()
    const here = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }
    if (!company.geofence) return { location: here }
    const d = haversine(here, company.geofence)
    const inside = d <= company.geofence.radius + Math.min(here.accuracy, 100)
    if (!inside && company.strictGeofence) throw new Error(`المسافة بينك وبين ${company.geofence.label || 'مقر الشركة'} حوالي ${d} متر. لازم تكون جوه ${company.geofence.radius} متر.`)
    return { location: here, distanceM: d, insideFence: inside }
  }

  const doGps = async () => {
    setBusy(true)
    setError('')
    try { finishCheckIn({ method: 'gps', ...(await locate()) }) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  const onScanned = async (text: string) => {
    setError('')
    const res = await checkCode(company, text)
    if (res === 'bad') { setError('الكود ده مش بتاع الشركة دي أو اتغير. اطلب الكود الجديد من المدير.'); return false }
    if (res === 'locked') { setError('محاولات كتير غلط. استنى عشر دقايق وجرب تاني.'); return false }
    let where: Awaited<ReturnType<typeof locate>> = {}
    // a photo of the code sent to someone at home isn't enough when the company has a place
    if (company.geofence) {
      try { where = await locate() } catch (e) {
        if (company.strictGeofence) { setError((e as Error).message); return false }
      }
    }
    setScanOpen(false)
    finishCheckIn({ method: 'qr', ...where, ...(res === 'offline' ? { unverified: 'code' as const } : {}) })
    return true
  }

  const team = watchedBy({ units, memberships }, me, company.id)
  const workedMins = open ? minutesBetween(open.checkInAt, new Date()) : 0
  const plannedTasks = planOf ? tasks.filter((t) => planOf.plannedTaskIds.includes(t.id)) : []
  const canPick = !planOf && (!linked || (!!odooIn && !odooOut))

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        {companies.length > 1 && (
          <select className="select" style={{ width: 'auto' }} value={company.id} onChange={(e) => setCompanyId(e.target.value)} aria-label="الشركة">
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <span className="muted">مواعيد العمل <span className="num">{company.workStart} - {company.workEnd}</span></span>
        {company.odooLinked && <span className="chip" style={{ fontSize: 12 }}>الحضور جاي من أودو</span>}
        <span className="spacer" />
        {role === 'admin' && !linked && <button className="btn sm" onClick={() => setQrOpen(true)}><Icon name="qr" size={16} /> كود الحضور للشركة</button>}
      </div>

      {forgotten && (
        <div className="card row wrap" role="alert" style={{ borderColor: 'var(--amber)' }}>
          <Icon name="alert" />
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontWeight: 600 }}>فيه يوم من غير انصراف: {fmtDay(forgotten.checkInAt)}</div>
            <div className="soft" style={{ fontSize: 13 }}>الحضور كان <span className="num">{fmtTime(forgotten.checkInAt)}</span>. سجل ميعاد الانصراف عشان اليوم يتحسب صح.</div>
          </div>
          <button className="btn" onClick={() => setFixing(forgotten)}>سجل الميعاد</button>
        </div>
      )}

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="card stack" style={{ alignItems: 'center', textAlign: 'center', gap: 14 }}>
          {linked ? (
            <>
              <Icon name={odooIn ? 'check' : 'clock'} size={34} stroke={2} />
              <h3>{!odooIn ? 'حضورك النهارده لسه ما وصلش' : odooOut ? 'انصرفت' : 'حاضر'}</h3>
              {odooIn && (
                <div style={{ fontSize: 15 }}>
                  الحضور <span className="num">{fmtTime(odooIn.checkInAt)}</span>{odooIn.late ? ' (متأخر)' : ''}
                  {odooOut ? <> · الانصراف <span className="num">{fmtTime(odooOut.checkOutAt!)}</span>{odooOut.earlyLeave ? ' (بدري)' : ''}</> : null}
                </div>
              )}
              <div className="soft" style={{ fontSize: 13 }}>سجل حضورك وانصرافك على أودو، وهيظهروا هنا لوحدهم خلال 10 دقايق.</div>
              {(odooIn?.location || odooOut?.locationOut) && <div className="muted" style={{ fontSize: 12 }}>أودو بيسجل مكانك وقت الحضور والانصراف بس، ومديرك يقدر يشوفه.</div>}
            </>
          ) : !open ? (
            <>
              <div className="seg" role="group" aria-label="طريقة التسجيل">
                <button className={method === 'gps' ? 'on' : ''} aria-pressed={method === 'gps'} onClick={() => setMethod('gps')}><Icon name="gps" size={16} /> بالموقع</button>
                <button className={method === 'qr' ? 'on' : ''} aria-pressed={method === 'qr'} onClick={() => setMethod('qr')}><Icon name="qr" size={16} /> بكود QR</button>
              </div>
              <button className="big-check" disabled={busy} onClick={() => (method === 'gps' ? doGps() : setScanOpen(true))}>
                <span>
                  <Icon name={method === 'gps' ? 'pin' : 'qr'} size={34} stroke={2} style={{ display: 'block', margin: '0 auto 6px' }} />
                  {busy ? 'بنحدد موقعك…' : 'سجل حضور'}
                </span>
              </button>
              <div className="soft" style={{ fontSize: 13 }}>
                {method === 'gps'
                  ? company.geofence ? `هنتأكد إنك في ${company.geofence.label || 'المقر'} (نطاق ${company.geofence.radius} متر)` : 'هنسجل موقعك الحالي مع الحضور'
                  : 'امسح الكود المتعلق في الشركة أو اكتبه'}
              </div>
              {error && <div className="tone-late" style={{ fontSize: 14 }} role="alert">{error}</div>}
            </>
          ) : (
            <>
              <CompanyTag company={company} />
              <div style={{ fontFamily: 'var(--display)', fontSize: 40, fontWeight: 700 }} className="num">{fmtDuration(workedMins)}</div>
              <div className="soft">{'حاضر من '}<span className="num">{fmtTime(open.checkInAt)}</span> · {open.method === 'qr' ? 'بالكود' : 'بالموقع'}{open.late ? ' · متأخر' : ''}</div>
              <button className="big-check out" onClick={() => setOutOpen(true)}>
                <span><Icon name="logout" size={34} stroke={2} style={{ display: 'block', margin: '0 auto 6px' }} />سجل انصراف</span>
              </button>
            </>
          )}
        </div>

        <div className="card stack">
          <div className="card-head" style={{ marginBottom: 4 }}>
            <h3>{planOf ? 'خطة النهارده' : 'هتشتغل على إيه النهارده؟'}</h3>
            <span className="spacer" />
            <span className="num muted">{planOf ? `${plannedTasks.filter((t) => t.status === 'done').length}/${plannedTasks.length}` : canPick ? planned.length : ''}</span>
          </div>
          {!planOf && !canPick && <span className="muted" style={{ fontSize: 14 }}>{odooOut ? 'اليوم خلص من غير خطة.' : 'هتختار خطة يومك أول ما حضورك يوصل من أودو.'}</span>}
          {canPick && myTasks.length === 0 && <span className="muted" style={{ fontSize: 14 }}>{'مفيش مهام مفتوحة عليك في '}{company.short}</span>}
          {canPick && myTasks.map((t) => {
            const on = planned.includes(t.id)
            return (
              <label key={t.id} className="row" style={{ cursor: 'pointer', padding: '6px 0' }}>
                <input type="checkbox" checked={on} onChange={() => setPlan(on ? planned.filter((x) => x !== t.id) : [...planned, t.id])} style={{ width: 20, height: 20, accentColor: company.color }} />
                <span style={{ flex: 1 }}>{t.title}</span>
                {t.dueAt && <span className="num muted" style={{ fontSize: 12 }}>{isToday(t.dueAt) ? fmtTime(t.dueAt) : fmtShortDate(t.dueAt)}</span>}
              </label>
            )
          })}
          {planOf && plannedTasks.length === 0 && <span className="muted" style={{ fontSize: 14 }}>ما اخترتش مهام مع الحضور</span>}
          {planOf && plannedTasks.map((t) => (
            <div key={t.id} className="row">
              <button className={`check ${t.status === 'done' ? 'on' : ''}`} aria-pressed={t.status === 'done'} aria-label={t.title} onClick={() => updateTask(t.id, { status: t.status === 'done' ? 'doing' : 'done' }, me)}>
                {t.status === 'done' && <Icon name="check" size={15} stroke={2.6} />}
              </button>
              <span style={{ flex: 1, textDecoration: t.status === 'done' ? 'line-through' : 'none', color: t.status === 'done' ? 'var(--muted)' : undefined }}>{t.title}</span>
            </div>
          ))}
          {canPick && linked && myTasks.length > 0 && (
            <button className="btn primary" disabled={!planned.length} onClick={() => { savePlan(odooIn!.id, planned); setPlan(null); toast({ title: 'خطة اليوم اتحفظت', body: `${planned.length} مهام`, tone: 'ok' }) }}>احفظ خطة اليوم</button>
          )}
          {canPick && <div className="muted" style={{ fontSize: 12 }}>{linked ? 'المهام دي هتتربط بيوم حضورك. الخطة بتتختار مرة واحدة في اليوم.' : 'المهام دي هتتربط بيوم الحضور، وفي الانصراف هنوريك خلصت منها كام.'}</div>}
        </div>
      </div>

      {role && role !== 'employee' && (
        <div className="card">
          <div className="card-head"><h3>{seesAll(role) ? 'الفريق' : 'فريقي'} النهارده · {company.short}</h3></div>
          {linked && team.length > 0 && <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>علامة المكان بتفتح الخريطة على مكان التسجيل في أودو. لو الموظف قافل الـ GPS، المكان بيبقى تقريبي وممكن يبعد كيلومترات.</div>}
          {!team.length && <span className="muted" style={{ fontSize: 14 }}>لسه مفيش حد تابع ليك هنا.</span>}
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>الاسم</th><th>الحالة</th><th>الحضور</th><th>الانصراف</th><th>الطريقة</th><th>خطة اليوم</th><th><span className="sr-only">إجراءات</span></th></tr></thead>
              <tbody>
                {team.map((m) => {
                  const all = attendance.filter((a) => a.userId === m.userId && a.companyId === company.id && (!linked || a.method === 'odoo'))
                  const day = all.filter(isShiftToday).sort(byTime)
                  const r = day[0]
                  const last = day.at(-1)
                  const missed = all.filter((a) => a.method !== 'odoo' && isForgotten(a)).sort(byTime).at(-1)
                  const done = r ? tasks.filter((t) => r.plannedTaskIds.includes(t.id) && t.status === 'done').length : 0
                  const st = !r ? { t: 'لسه', c: 'var(--muted)' } : last!.checkOutAt ? { t: last!.earlyLeave ? 'انصرف بدري' : 'انصرف', c: last!.earlyLeave ? 'var(--amber)' : 'var(--soft)' } : r.late ? { t: 'متأخر', c: 'var(--amber)' } : { t: 'حاضر', c: 'var(--green-2)' }
                  return (
                    <tr key={m.userId}>
                      <td><span className="row" style={{ gap: 8 }}><Avatar user={users[m.userId]} size="sm" />{users[m.userId]?.name}</span></td>
                      <td style={{ color: st.c }}>{st.t}{r && r.insideFence === false ? ' · برة المقر' : ''}{r?.unverified && <span className="muted" title={UNVERIFIED[r.unverified].long}> · {UNVERIFIED[r.unverified].short}</span>}</td>
                      <td className="num">{r ? fmtTime(r.checkInAt) : '—'}<MapPin at={r?.location} label={`مكان حضور ${users[m.userId]?.name ?? ''} على الخريطة`} /></td>
                      <td className="num">{last?.checkOutAt ? fmtTime(last.checkOutAt) : '—'}<MapPin at={last?.locationOut} label={`مكان انصراف ${users[m.userId]?.name ?? ''} على الخريطة`} /></td>
                      <td>{r ? METHOD_LABEL[r.method] : '—'}</td>
                      <td className="num">{r ? `${done}/${r.plannedTaskIds.length}` : '—'}</td>
                      <td>{missed && role !== 'viewer' && <button className="btn ghost sm" onClick={() => setFixing(missed)}>من غير انصراف يوم {fmtShortDate(missed.checkInAt)}</button>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <LeavesCard company={company} />

      {history.length > 0 && (
        <div className="card">
          <div className="card-head"><h3>سجل</h3></div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>اليوم</th><th>الشركة</th><th>من</th><th>لـ</th><th>المدة</th></tr></thead>
              <tbody>
                {history.map((a) => (
                  <tr key={a.id}>
                    <td>{fmtDay(a.checkInAt)}</td>
                    <td><CompanyTag company={companies.find((c) => c.id === a.companyId)} /></td>
                    <td className="num" style={{ color: a.late ? 'var(--amber)' : undefined }}>{fmtTime(a.checkInAt)}</td>
                    <td className="num" style={{ color: a.earlyLeave ? 'var(--amber)' : undefined }}>{a.checkOutAt ? fmtTime(a.checkOutAt) : isForgotten(a) ? 'متسجلش' : 'لسه'}{a.checkOutFixed && <span className="muted" style={{ fontSize: 11 }}> · متسجل بعدين</span>}{a.unverified && <span className="muted" style={{ fontSize: 11 }} title={UNVERIFIED[a.unverified].long}> · {UNVERIFIED[a.unverified].short}</span>}{a.method === 'odoo' ? <span className="muted" style={{ fontSize: 11 }}> · أودو</span> : null}</td>
                    <td className="num">{isForgotten(a) ? '—' : fmtDuration(minutesBetween(a.checkInAt, a.checkOutAt ?? new Date()))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {scanOpen && <ScanModal onClose={() => setScanOpen(false)} onCode={onScanned} error={error} />}
      {qrOpen && <QrModal company={company} onClose={() => setQrOpen(false)} />}
      {fixing && (
        <FixCheckout
          rec={fixing}
          company={company}
          name={fixing.userId === me ? undefined : users[fixing.userId]?.name}
          onClose={() => setFixing(null)}
          onSave={(at) => { checkOut(fixing.id, fixing.note, at); setFixing(null); toast({ title: 'اتسجل الانصراف', tone: 'ok' }) }}
        />
      )}
      {outOpen && open && (
        <CheckoutModal
          planned={plannedTasks.length}
          done={plannedTasks.filter((t) => t.status === 'done').length}
          mins={workedMins}
          onClose={() => setOutOpen(false)}
          onConfirm={(note) => {
            checkOut(open.id, note)
            setOutOpen(false)
            toast({ title: 'اتسجل الانصراف', body: `مدة الشغل ${fmtDuration(workedMins)}`, tone: 'ok' })
          }}
        />
      )}
    </div>
  )
}

/** opens the place of a check-in or check-out on the map */
function MapPin({ at, label }: { at?: { lat: number; lng: number }; label: string }) {
  if (!at) return null
  return <a href={`https://www.google.com/maps?q=${at.lat},${at.lng}`} target="_blank" rel="noopener noreferrer" title={label} aria-label={label} style={{ marginInlineStart: 6, verticalAlign: 'middle' }}><Icon name="pin" size={16} /></a>
}

const UNVERIFIED: Record<NonNullable<AttendanceRecord['unverified']>, { short: string; long: string }> = {
  offline: { short: 'من غير نت', long: 'اتسجل والنت فاصل، فالوقت من الموبايل نفسه' },
  code: { short: 'الكود متأكدش', long: 'اتسجل بالكود، بس السيرفر متأكدش من الكود وقتها' },
}

/** The check-out was forgotten: say when it was. It's marked as entered later */
function FixCheckout({ rec, company, name, onClose, onSave }: { rec: AttendanceRecord; company: Company; name?: string; onClose: () => void; onSave: (at: string) => void }) {
  const latest = new Date(Math.min(Date.now(), Date.parse(rec.checkInAt) + OPEN_SHIFT_HOURS * 36e5))
  const usual = shiftOf(company, rec.checkInAt).ends
  const [at, setAt] = useState(toLocalInput((usual > new Date(rec.checkInAt) && usual < latest ? usual : latest).toISOString()))
  const iso = fromLocalInput(at)
  const ok = !!iso && Date.parse(iso) > Date.parse(rec.checkInAt) && Date.parse(iso) <= +latest + 60e3
  return (
    <Overlay onClose={onClose} label="ميعاد الانصراف">
      <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); if (ok) onSave(iso!) }}>
        <h2>{name ? `انصراف ${name}` : 'ميعاد الانصراف'} يوم {fmtDay(rec.checkInAt)}</h2>
        <label className="field"><span>الانصراف كان الساعة</span>
          <input className="input" type="datetime-local" required value={at} onChange={(e) => setAt(e.target.value)} />
        </label>
        {!ok && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>لازم يكون بعد الحضور (<span className="num">{fmtTime(rec.checkInAt)}</span>) وفي حدود {OPEN_SHIFT_HOURS} ساعة منه.</div>}
        <div className="muted" style={{ fontSize: 13 }}>هيظهر في السجل إنه متسجل بعدين.</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn ghost" onClick={onClose}>إلغاء</button>
          <button className="btn primary" disabled={!ok}>احفظ</button>
        </div>
      </form>
    </Overlay>
  )
}

function CheckoutModal({ planned, done, mins, onClose, onConfirm }: { planned: number; done: number; mins: number; onClose: () => void; onConfirm: (note?: string) => void }) {
  const [note, setNote] = useState('')
  return (
    <Overlay onClose={onClose} label="تسجيل انصراف">
      <div className="stack" style={{ gap: 16 }}>
        <h2>ملخص يومك</h2>
        <div className="grid grid-3" style={{ gap: 10 }}>
          <div className="card stat" style={{ padding: 14 }}><span className="v">{fmtDuration(mins)}</span><span className="l">مدة الشغل</span></div>
          <div className="card stat" style={{ padding: 14 }}><span className="v" style={{ color: 'var(--green-2)' }}>{done}</span><span className="l">مهام خلصت</span></div>
          <div className="card stat" style={{ padding: 14 }}><span className="v">{planned - done}</span><span className="l">لسه من الخطة</span></div>
        </div>
        <label className="field">
          <span>ملاحظة لمديرك (اختياري)</span>
          <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثلاً: العقد مستني توقيع المورد" />
        </label>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={onClose}>لسه</button>
          <button className="btn primary" onClick={() => onConfirm(note.trim() || undefined)}>سجل الانصراف</button>
        </div>
      </div>
    </Overlay>
  )
}

function QrModal({ company, onClose }: { company: Company; onClose: () => void }) {
  const [src, setSrc] = useState('')
  const rotateLocal = useStore((s) => s.rotateQr)
  const [fetched, setFetched] = useState<string | null>()
  const secret = company.qrSecret ?? fetched
  useEffect(() => { if (!company.qrSecret) companyQr(company.id).then(setFetched) }, [company])
  const rotate = async () => {
    if (!(await ask('الكود القديم هيبطل يشتغل. كمّل؟'))) return
    if (company.qrSecret) rotateLocal(company.id)
    else setFetched((await companyQr(company.id, true)) ?? fetched)
  }
  useEffect(() => {
    if (secret) QRCode.toDataURL(qrPayload(company.id, secret), { width: 440, margin: 1, color: { dark: '#070A14', light: '#FFFFFF' } }).then(setSrc)
  }, [company, secret])
  return (
    <Overlay onClose={onClose} label="كود الحضور">
      <div className="stack" style={{ alignItems: 'center', textAlign: 'center', gap: 14 }}>
        <div className="row" style={{ width: '100%' }}>
          <h2>كود حضور {company.short}</h2>
          <span className="spacer" />
          <button className="btn ghost icon" onClick={onClose} aria-label="إغلاق"><Icon name="close" /></button>
        </div>
        {secret === null && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>مش قادرين نجيب الكود دلوقتي. محتاجين نت.</div>}
        <div className="qr-box">{src && <img src={src} alt={`كود QR لحضور ${company.name}`} />}</div>
        <div className="soft">أو الكود اليدوي</div>
        <div className="num" style={{ fontSize: 30, letterSpacing: 6, fontWeight: 700 }}>{secret ? shortCode(secret) : '…'}</div>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>اطبعه وعلقه عند الباب، أو اعرضه على شاشة. لو حد صوّره وبعته لحد برة، غيّر الكود.</p>
        <div className="row">
          <a className="btn" href={src} download={`madar-qr-${company.short}.png`}><Icon name="download" size={18} />{' نزّل الصورة'}</a>
          <button className="btn danger" disabled={!secret} onClick={rotate}><Icon name="refresh" size={18} />{' غيّر الكود'}</button>
        </div>
      </div>
    </Overlay>
  )
}

function ScanModal({ onClose, onCode, error }: { onClose: () => void; onCode: (v: string) => Promise<boolean>; error: string }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [manual, setManual] = useState('')
  const [camErr, setCamErr] = useState('')
  const [checking, setChecking] = useState(false)
  const supported = !!navigator.mediaDevices?.getUserMedia
  const onCodeRef = useRef(onCode)
  onCodeRef.current = onCode

  useEffect(() => {
    if (!supported) return
    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then(async (s) => {
        stream = s
        const v = videoRef.current
        if (!v || stopped) { s.getTracks().forEach((t) => t.stop()); return }
        const read = await qrReader()
        let wrong = '' // don't keep asking about the same wrong code
        v.srcObject = s
        v.play()
        const loop = async () => {
          if (stopped) return
          try {
            const code = await read(v)
            if (code && code !== wrong) { if (await onCodeRef.current(code)) return; wrong = code }
          } catch { /* frame not ready */ }
          raf = window.setTimeout(loop, 350)
        }
        loop()
      })
      .catch(() => setCamErr('مش قادرين نفتح الكاميرا. اكتب الكود بإيدك.'))
    return () => {
      stopped = true
      clearTimeout(raf)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [supported])

  return (
    <Overlay onClose={onClose} label="امسح كود الحضور">
      <div className="stack" style={{ gap: 14 }}>
        <div className="row">
          <h2>امسح كود الحضور</h2>
          <span className="spacer" />
          <button className="btn ghost icon" onClick={onClose} aria-label="إغلاق"><Icon name="close" /></button>
        </div>
        {supported && !camErr ? (
          <div className="scanner"><video ref={videoRef} playsInline muted /></div>
        ) : (
          <div className="muted" style={{ fontSize: 14 }}>{camErr || 'المتصفح ده مش بيقرا QR بالكاميرا، اكتب الكود اللي تحت الصورة.'}</div>
        )}
        <form className="row" onSubmit={async (e) => { e.preventDefault(); setChecking(true); await onCode(manual); setChecking(false) }}>
          <input className="input num" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="الكود (6 حروف)" aria-label="الكود اليدوي" style={{ letterSpacing: 3 }} />
          <button className="btn primary" disabled={!manual.trim() || checking}>{checking ? 'لحظة…' : 'تأكيد'}</button>
        </form>
        {error && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}
      </div>
    </Overlay>
  )
}
