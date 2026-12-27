import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ask, useStore, useUI } from '../lib/store'
import { useMe } from '../lib/access'
import { requestSystemNotifications } from '../lib/reminders'
import { enablePush, pushState, type PushState } from '../lib/push'
import { CUSTOM, SOUND_GROUPS, getPicks, hasCustom, playRing, playSound, ringOn, setCustom, setPick, setRingOn, type PickStyle } from '../lib/ring'
import { fmtDay, fmtTime, initialsOf } from '../lib/utils'
import { Avatar } from '../components/ui'
import { Icon } from '../components/Icon'
import { deletedCompanies, downloadBackup, parseBackup, readServerBackup, restoreBackup, restoreCompany, serverBackups, useIsOwner, useSync, type DeletedCompany, type ServerBackup } from '../lib/sync'
import { SyncCard, logoutEverywhere, syncOn } from '../components/Sync'
import { OdooCard } from '../components/OdooCard'
import { FilesCard } from '../components/FilesCard'

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferredInstall: InstallEvent | null = null
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  deferredInstall = e as InstallEvent
})

const ROADMAP = [
  { t: 'المرحلة 1', d: 'الشركات والهيكل والصلاحيات، المهام بكل أشكالها، التنبيهات والتذكيرات، الحضور بالموقع والكود', on: true },
  { t: 'الأداء والتقييم', d: 'درجة الالتزام الشهرية من 100، تقييم المدير وتقييم المهام، مؤشرات KPIs متدرجة، التقييم السنوي، والترقيات', on: true },
  { t: 'المزامنة', d: 'حساب حقيقي بالإيميل وبيانات على السيرفر (Supabase) تتزامن بين اللابتوب والموبايل والفريق، وبتشتغل من غير نت', on: true },
  { t: 'مساعد مدار', d: 'بيفهم المصري بالكتابة والصوت: ملخص يومك، المتأخر، يضيف ويقفل مهام. ومع Claude أونلاين بيجاوب أي سؤال', on: true },
  { t: 'واتساب رايح جاي', d: 'التنبيهات توصلك واتساب بزرار "خلصت" و"فكّرني بعد ساعة"، وردك يحدّث مدار ويشيل التنبيه من كل مكان', on: true },
  { t: 'الحضور من أودو', d: 'بصمات الحضور والانصراف والإجازات من أودو بتنزل لوحدها وبتتحسب في التقييم: تأخير، خروج بدري، وغياب', on: true },
  { t: 'الجاي', d: 'فهم الرسايل الصوتية على واتساب، وتقارير شهرية تتبعت لوحدها' },
]

export function Settings() {
  const me = useMe()!
  const updateUser = useStore((s) => s.updateUser)
  const resetToSample = useStore((s) => s.resetToSample)
  const startFresh = useStore((s) => s.startFresh)
  const toast = useUI((s) => s.toast)
  const isOwner = useIsOwner()
  const [name, setName] = useState(me.name)
  const [phone, setPhone] = useState(me.phone ?? '')
  const [perm, setPerm] = useState<string>(() => ('Notification' in window ? Notification.permission : 'unsupported'))
  const [push, setPush] = useState<PushState | null>(null)
  const [ring, setRing] = useState(ringOn)
  useEffect(() => { pushState().then(setPush) }, [])
  const [canInstall, setCanInstall] = useState(!!deferredInstall)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)

  useEffect(() => {
    const h = () => setCanInstall(true)
    window.addEventListener('beforeinstallprompt', h)
    return () => window.removeEventListener('beforeinstallprompt', h)
  }, [])

  const eraseAll = async () => {
    if (!(await ask(syncOn() ? 'نمسح كل البيانات من عند الفريق كله ونبدأ من الصفر؟ هننزل نسخة احتياطية على جهازك الأول.' : 'نمسح كل حاجة ونبدأ من الصفر؟ هننزل نسخة احتياطية الأول.', 'امسح كل حاجة'))) return
    downloadBackup()
    startFresh()
    toast({ title: 'بدأنا من الصفر، ضيف أول شركة من الهيكل', body: 'النسخة الاحتياطية نزلت على جهازك', tone: 'ok' })
  }

  const [restoring, setRestoring] = useState(false)
  const restore = async (b: ReturnType<typeof parseBackup>, when: string) => {
    if (!b) return
    if (!(await ask(`نرجّع ${b.count} سجل من النسخة${when}؟ اللي في النسخة هيرجع زي ما كان وقتها، واللي اتضاف بعدها هيفضل موجود.`))) return
    setRestoring(true)
    const err = await restoreBackup(b.data)
    setRestoring(false)
    toast(err ? { title: 'النسخة مرجعتش كلها', body: err, tone: 'warn' } : { title: 'النسخة رجعت', tone: 'ok' })
  }
  const restoreFile = async (f: File) => {
    const b = parseBackup(await f.text())
    if (!b) return toast({ title: 'الملف ده مش نسخة احتياطية من مدار', tone: 'warn' })
    await restore(b, b.at ? ` بتاعة ${fmtDay(b.at)}` : '')
  }
  const restoreServer = async (x: ServerBackup) => {
    const b = await readServerBackup(x.id)
    if (!b) return toast({ title: 'مقدرناش نفتح النسخة دي', body: 'اتأكد من النت وجرب تاني', tone: 'warn' })
    await restore(b, ` بتاعة ${fmtDay(x.at)} الساعة ${fmtTime(x.at)}`)
  }

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <Link to="/org" className="card row mobile-only span-2" style={{ color: 'inherit', gap: 12 }}>
        <Icon name="org" />
        <span style={{ flex: 1, fontWeight: 600 }}>الهيكل التنظيمي والفريق والشركات</span>
        <Icon name="chevron" size={18} className="muted" />
      </Link>
      <form
        className="card stack"
        style={{ gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault()
          updateUser(me.id, { name: name.trim() || me.name, phone: phone.trim() || undefined, initials: initialsOf(name.trim() || me.name) })
          toast({ title: 'اتحفظ', tone: 'ok' })
        }}
      >
        <div className="row"><Avatar user={me} size="lg" /><h2>حسابي</h2></div>
        <label className="field"><span>الاسم</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        {me.email && <div className="field"><span>الإيميل</span><div className="num" dir="ltr" style={{ textAlign: 'start' }}>{me.email}</div></div>}
        <label className="field"><span>رقم الموبايل (للواتساب)</span><input className="input num" dir="ltr" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+20 1xx xxx xxxx" /></label>
        <div className="row">
          <button className="btn primary">احفظ</button>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={logoutEverywhere}><Icon name="logout" size={18} /> خروج</button>
        </div>
      </form>

      <div className="card stack" style={{ gap: 14 }}>
        <h2>على الجهاز</h2>
        <div className="row wrap">
          <Icon name="install" />
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontWeight: 600 }}>نزّل مدار كتطبيق</div>
            <div className="soft" style={{ fontSize: 13 }}>
              {standalone ? 'مدار متثبت على الجهاز ده' : isIOS ? 'في سفاري: زرار المشاركة ← "إضافة إلى الشاشة الرئيسية"' : canInstall ? 'هيظهر في الشاشة الرئيسية زي أي تطبيق' : 'من قايمة المتصفح اختار "تثبيت التطبيق" أو "Add to Home screen"'}
            </div>
          </div>
          {canInstall && !standalone && (
            <button className="btn primary" onClick={async () => { await deferredInstall?.prompt(); deferredInstall = null; setCanInstall(false) }}>ثبّت</button>
          )}
        </div>
        <div className="divider" style={{ margin: 0 }} />
        <div className="row wrap">
          <Icon name="bell" />
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontWeight: 600 }}>إشعارات الجهاز</div>
            <div className="soft" style={{ fontSize: 13 }}>{perm === 'granted' ? 'شغالة' : perm === 'denied' ? 'مقفولة من إعدادات المتصفح' : perm === 'unsupported' ? 'المتصفح ده مش بيدعمها' : 'مش متفعلة'}</div>
          </div>
          {perm === 'default' && <button className="btn" onClick={async () => setPerm(await requestSystemNotifications())}>فعّل</button>}
        </div>
        {push && push !== 'needs-sync' && (
          <div className="row wrap">
            <Icon name="bell" />
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontWeight: 600 }}>الإشعارات والتطبيق مقفول</div>
              <div className="soft" style={{ fontSize: 13 }}>
                {push === 'on' ? 'شغالة على الجهاز ده: المهام الجديدة والتذكيرات توصلك حتى لو مدار مقفول'
                  : push === 'needs-install' ? 'على الآيفون: ثبّت مدار على الشاشة الرئيسية الأول (فوق)، وافتحه من هناك وارجع هنا'
                  : push === 'denied' ? 'الإشعارات مقفولة لمدار من إعدادات المتصفح أو الموبايل، افتحها من هناك'
                  : push === 'unsupported' ? 'المتصفح ده مش بيدعمها، جرب Chrome' : 'مش متفعلة على الجهاز ده'}
              </div>
            </div>
            {push === 'off' && (
              <button className="btn primary" onClick={async () => {
                const st = await enablePush()
                setPush(st); setPerm('Notification' in window ? Notification.permission : 'unsupported')
                toast(st === 'on' ? { title: 'تمام، الإشعارات هتوصلك والتطبيق مقفول', tone: 'ok' } : { title: 'مقدرناش نفعّلها', body: 'اسمح بالإشعارات لمدار وجرب تاني', tone: 'warn' })
              }}>فعّل</button>
            )}
          </div>
        )}
        <div className="divider" style={{ margin: 0 }} />
        <div className="row wrap">
          <Icon name="sparkle" />
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontWeight: 600 }}>رنة مدار</div>
            <div className="soft" style={{ fontSize: 13 }}>اختار صوت لكل نوع إشعار، أو ارفع صوت من عندك. الرنة بتتكرر ٥ مرات، ودوسة على أي حاجة تسكّتها</div>
          </div>
          <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={ring} onChange={(e) => { setRingOn(e.target.checked); setRing(e.target.checked); if (e.target.checked) playRing('assigned', true) }} style={{ width: 20, height: 20, accentColor: 'var(--cyan)' }} />
            <span>شغالة</span>
          </label>
        </div>
        {ring && (
          <div className="stack" style={{ gap: 10 }}>
            <RingPicker style="assigned" label="مهمة جديدة" />
            <RingPicker style="reminder" label="تذكير" />
            <RingPicker style="overdue" label="متأخرة" />
          </div>
        )}
      </div>

      <SyncCard />

      <OdooCard />
      {isOwner && <FilesCard />}

      <div className="card stack" style={{ gap: 12 }}>
        <div className="row"><Icon name="whatsapp" /><h2 style={{ flex: 1 }}>تنبيهات واتساب</h2></div>
        {!syncOn() ? (
          <p className="soft" style={{ margin: 0, fontSize: 14 }}>الواتساب بيشتغل من السيرفر، فمحتاج المزامنة أونلاين تبقى شغالة الأول.</p>
        ) : (
          <>
            <p className="soft" style={{ margin: 0, fontSize: 14 }}>
              {'التذكيرات والمتأخر والمهام الجديدة توصلك واتساب حتى لو مدار مقفول، وترد من هناك: "خلصت" أو "فكّرني بعد ساعة"، أو ابعت "مهامي".'}
            </p>
            {!me.phone && <p style={{ margin: 0, color: 'var(--amber)', fontSize: 14 }}>اكتب رقم موبايلك فوق واحفظ الأول.</p>}
            <label className="row" style={{ gap: 10, cursor: me.phone ? 'pointer' : 'not-allowed', opacity: me.phone ? 1 : 0.5 }}>
              <input type="checkbox" disabled={!me.phone} checked={!!me.phone && me.waOptIn !== false} onChange={(e) => { updateUser(me.id, { waOptIn: e.target.checked, waSince: e.target.checked ? new Date().toISOString() : me.waSince }); toast({ title: e.target.checked ? 'هتوصلك التنبيهات على واتساب' : 'وقفنا تنبيهات واتساب', tone: 'ok' }) }} style={{ width: 20, height: 20, accentColor: 'var(--green)' }} />
              <span style={{ fontWeight: 600 }}>ابعتلي التنبيهات على واتساب</span>
            </label>
          </>
        )}
      </div>

      {isOwner && <div className="card stack" style={{ gap: 12 }}>
        <h2>البيانات</h2>
        <p className="soft" style={{ margin: 0, fontSize: 14 }}>
          {syncOn() ? 'القسم ده بيظهر لصاحب مدار بس. النسخة الاحتياطية فيها بيانات الفريق كله، فاحفظها في مكان آمن.' : 'النسخة دي بتحفظ كل حاجة على الجهاز ده بس. الشركات والأسماء اللي موجودة دلوقتي أمثلة عشان تجرب.'}
        </p>
        <div className="row wrap">
          <button className="btn" onClick={downloadBackup}><Icon name="download" size={18} />{' نزّل نسخة احتياطية'}</button>
          <label className="btn" style={{ cursor: 'pointer' }}><Icon name="upload" size={18} /> {restoring ? 'بنرجّعها…' : 'رجّع نسخة'}
            <input type="file" accept="application/json,.json" hidden disabled={restoring} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) restoreFile(f) }} />
          </label>
          {!syncOn() && <button className="btn" onClick={async () => (await ask('نرجّع بيانات التجربة؟ أي تعديل هيتمسح.')) && (resetToSample(), toast({ title: 'رجعت بيانات التجربة', tone: 'ok' }))}><Icon name="refresh" size={18} />{' رجّع بيانات التجربة'}</button>}
          <button className="btn danger" onClick={eraseAll}><Icon name="trash" size={18} />{' ابدأ من الصفر'}</button>
        </div>
        <ServerBackups busy={restoring} onRestore={restoreServer} />
        <DeletedCompanies />
      </div>}

      <div className="card stack" style={{ gap: 12 }}>
        <h2>اللي في مدار، واللي جاي</h2>
        {ROADMAP.map((r) => (
          <div key={r.t} className="row" style={{ alignItems: 'flex-start' }}>
            <span className="cdot" style={{ marginTop: 8, background: r.on ? 'var(--green)' : 'var(--line-2)', boxShadow: r.on ? '0 0 8px var(--green)' : 'none' }} />
            <div>
              <div style={{ fontWeight: 600 }}>{r.t}</div>
              <div className="soft" style={{ fontSize: 13 }}>{r.d}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Removed companies stay on the server and can come back with everything in them */
/** The copies the server makes every night */
function ServerBackups({ busy, onRestore }: { busy: boolean; onRestore: (b: ServerBackup) => Promise<unknown> }) {
  const status = useSync((s) => s.status)
  const [list, setList] = useState<ServerBackup[] | null>(null)
  useEffect(() => { if (status === 'synced' && !busy) serverBackups().then(setList) }, [status, busy])
  if (!list) return null
  const late = !list.length || Date.now() - new Date(list[0].at).getTime() > 2 * 864e5
  return (
    <>
      <p style={{ margin: 0, fontSize: 14, color: late ? 'var(--amber)' : undefined }}>
        {late ? 'النسخة التلقائية متعملتش بقالها أكتر من يومين. نزّل نسخة بنفسك لحد ما تتحل.' : `مدار بياخد نسخة لوحده كل ليلة. آخر نسخة: ${fmtDay(list[0].at)} الساعة ${fmtTime(list[0].at)}.`}
      </p>
      {!!list.length && <details>
        <summary style={{ cursor: 'pointer' }}>النسخ التلقائية ({list.length})</summary>
        <div className="stack" style={{ gap: 8, marginTop: 10 }}>
          {list.map((b) => (
            <div key={b.id} className="row">
              <span style={{ flex: 1 }}>{fmtDay(b.at)} <span className="muted" style={{ fontSize: 12 }}>{fmtTime(b.at)} · {b.count} سجل</span></span>
              <button className="btn sm" disabled={busy} onClick={() => onRestore(b)}>رجّعها</button>
            </div>
          ))}
        </div>
      </details>}
    </>
  )
}

function DeletedCompanies() {
  const toast = useUI((s) => s.toast)
  const status = useSync((s) => s.status)
  const [list, setList] = useState<DeletedCompany[]>([])
  useEffect(() => { if (status === 'synced') deletedCompanies().then(setList) }, [status])
  if (!list.length) return null
  return (
    <details>
      <summary style={{ cursor: 'pointer' }}>شركات اتمسحت ({list.length})</summary>
      <div className="stack" style={{ gap: 8, marginTop: 10 }}>
        {list.map((c) => (
          <div key={c.id} className="row">
            <span style={{ flex: 1 }}>{c.name} <span className="muted" style={{ fontSize: 12 }}>{fmtDay(c.deleted_at)}</span></span>
            <button className="btn sm" onClick={async () => {
              const ok = await restoreCompany(c.id)
              if (ok) setList((xs) => xs.filter((x) => x.id !== c.id))
              toast(ok ? { title: `${c.name} رجعت بكل اللي فيها`, tone: 'ok' } : { title: 'مقدرناش نرجعها', tone: 'warn' })
            }}>رجّعها</button>
          </div>
        ))}
      </div>
    </details>
  )
}

function RingPicker({ style, label }: { style: PickStyle; label: string }) {
  const toast = useUI((s) => s.toast)
  const [pick, setPickState] = useState(() => getPicks()[style])
  const [custom, setCustomState] = useState(() => hasCustom(style))
  const choose = (id: string) => { setPick(style, id); setPickState(id); playSound(id, style) }
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <div style={{ width: 92, fontWeight: 600, fontSize: 14 }}>{label}</div>
      <select className="select" style={{ flex: 1, minWidth: 150 }} value={pick} onChange={(e) => choose(e.target.value)}>
        {SOUND_GROUPS.map((g) => (
          <optgroup key={g.title} label={g.title}>
            {g.sounds.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </optgroup>
        ))}
        {custom && <optgroup label="من عندك"><option value={CUSTOM}>الصوت اللي رفعته</option></optgroup>}
      </select>
      <button className="btn sm" onClick={() => playSound(pick, style)} aria-label={`اسمع صوت ${label}`}>▶ اسمع</button>
      <label className="btn sm" style={{ cursor: 'pointer' }}>
        ارفع صوت
        <input type="file" accept="audio/*" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ''
          if (!f) return
          const err = await setCustom(style, f)
          if (err) { toast({ title: err, tone: 'warn' }); return }
          setCustomState(true); setPickState(CUSTOM); playSound(CUSTOM, style)
          toast({ title: `اتحط صوتك لـ${label}`, tone: 'ok' })
        }} />
      </label>
    </div>
  )
}
