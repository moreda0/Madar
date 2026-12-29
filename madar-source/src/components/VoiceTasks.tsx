import { useEffect, useRef, useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { assignableUsers, useMyCompanies } from '../lib/access'
import { tasksWord } from '../lib/assistant'
import { MeetingRecorder } from '../lib/audio'
import { ListenCard, useListen } from './ListenCard'
import { MeetingError, tasksFromSpeech, transcribeMeeting } from '../lib/sync'
import { toReview } from '../lib/voice'
import type { ID, Priority } from '../lib/types'
import { fromLocalInput, PRIORITY_LABEL, toLocalInput, uid } from '../lib/utils'
import { Empty, Overlay } from './ui'
import { Icon } from './Icon'

/** long enough for anyone's whole list, short enough that a phone left recording doesn't eat the day's free allowance */
const MAX_SECONDS = 10 * 60

const ERRORS: Record<string, string> = {
  offline: 'مفيش نت دلوقتي. كلامك لسه هنا، جرب تاني لما النت يرجع.',
  missing: 'خدمة الصوت لسه مش متركبة على السيرفر.',
  quota: 'الحد المجاني للصوت بتاع النهارده خلص، وبيرجع بعد نص الليل بساعتين أو تلاتة. تقدر تضيف المهام بإيدك من "مهمة جديدة".',
  'bad-audio': 'مقدرتش أقرا التسجيل. جرب تاني، أو اكتب المهام تحت.',
  'empty-audio': 'مسمعتش كلام واضح. قرّب من المايك وجرب تاني.',
  'too-short': 'الكلام قليل أوي. قول المهمة وميعادها ومين المسؤول.',
}

interface Row { key: string; on: boolean; title: string; description: string; who: string; companyId: ID; assigneeId: string; dueAt: string; priority: Priority }

/** Say everything on your mind once; it comes back as separate tasks to review. Nothing is saved before that */
export default function VoiceTasks({ onClose }: { onClose: () => void }) {
  const me = useStore((s) => s.currentUserId)!
  const s = useStore()
  const toast = useUI((x) => x.toast)
  const filter = useUI((x) => x.companyFilter)
  const companies = useMyCompanies()
  const company = companies.find((c) => c.id === filter)?.id ?? companies[0]?.id ?? ''
  const [step, setStep] = useState<'capture' | 'working' | 'review'>('capture')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [said, setSaid] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState('')
  const [writing, setWriting] = useState(false)
  const here = useListen((x) => x.state === 'ready')
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const recorder = useRef<MeetingRecorder | null>(null)
  const starting = useRef(false)
  const gone = useRef(false)
  const t0 = useRef(0)

  // the browser's own speech-to-text is not used: it sends the talk to the browser's maker
  const start = async () => {
    if (starting.current) return
    starting.current = true
    setError('')
    try {
      let stream: MediaStream
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { setError('اسمح للمايك من إعدادات المتصفح وجرب تاني.'); return }
      if (gone.current) { stream.getTracks().forEach((t) => t.stop()); return }
      try { recorder.current = new MeetingRecorder(stream) } catch { stream.getTracks().forEach((t) => t.stop()); setError('المتصفح ده مش بيسجّل صوت. اكتب المهام تحت.'); setWriting(true); return }
      setText(''); setFiles([]); setWriting(false)
      t0.current = Date.now()
      setElapsed(0)
      setRecording(true)
    } finally { starting.current = false }
  }
  const stop = async () => {
    const r = recorder.current
    if (!r) return
    recorder.current = null
    setRecording(false)
    const done = await r.stop()
    setFiles(done)
    await work(done, '')
  }
  const stopRef = useRef(stop)
  stopRef.current = stop
  useEffect(() => {
    if (!recording) return
    const h = setInterval(() => {
      const n = Math.floor((Date.now() - t0.current) / 1000)
      setElapsed(n)
      if (n >= MAX_SECONDS) stopRef.current()
    }, 500)
    return () => clearInterval(h)
  }, [recording])
  useEffect(() => { gone.current = false; return () => { gone.current = true; recorder.current?.stop() } }, [])

  const context = () => ({
    now: new Date().toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    companies: companies.map((c) => ({ id: c.id, name: c.name })),
    people: [...new Set(companies.flatMap((c) => assignableUsers(s, me, c.id)))].map((u) => ({ id: u.id, name: u.name })),
  })

  const work = async (audio: File[], typed: string) => {
    setError('')
    if (!typed.trim() && !audio.length) { setError(ERRORS['empty-audio']); return }
    setStep('working')
    try {
      const words = typed.trim() || await transcribeMeeting(audio, context())
      if (gone.current) return
      setText(words) // trying again after this starts from the words, not the recording
      const found = toReview(await tasksFromSpeech(words, context()), words, { me, users: s.users, companies: s.companies, units: s.units, memberships: s.memberships }, company)
      if (gone.current) return
      if (!found.length) { setError('ملقتش مهام في الكلام ده. عدّله تحت، أو اتكلم تاني.'); setWriting(true); setStep('capture'); return }
      setRows((old) => [...old, ...found.map((t) => ({ ...t, key: uid('dt_'), on: true, dueAt: toLocalInput(t.dueAt) }))])
      setSaid((old) => [old, words].filter(Boolean).join('\n'))
      setText(''); setFiles([]); setWriting(false)
      setStep('review')
    } catch (e) {
      if (gone.current) return
      setError((e instanceof MeetingError && ERRORS[e.code]) || (e instanceof Error ? e.message : String(e)))
      setStep('capture')
    }
  }

  const patch = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  const peopleIn = (companyId: ID) => assignableUsers(s, me, companyId)
  const chosen = rows.filter((r) => r.on && r.title.trim())
  const unowned = chosen.filter((r) => !r.assigneeId)
  const forAll = unowned.length > 1 ? peopleIn(unowned[0].companyId).filter((u) => unowned.every((r) => peopleIn(r.companyId).some((x) => x.id === u.id))) : []

  const save = () => {
    if (!chosen.length || unowned.length) return
    for (const r of chosen)
      s.addTask({ companyId: r.companyId, title: r.title.trim(), description: r.description.trim(), status: 'todo', priority: r.priority, assigneeId: r.assigneeId, creatorId: me, dueAt: fromLocalInput(r.dueAt), remindBefore: 30, subtasks: [],
        unitId: s.memberships.find((m) => m.userId === r.assigneeId && m.companyId === r.companyId)?.unitId }, me)
    toast({ title: chosen.length === 1 ? 'اتضافت المهمة' : chosen.length === 2 ? 'اتضافت المهمتين' : `اتضافت ${tasksWord(chosen.length)}`, tone: 'ok' })
    onClose()
  }

  const close = async () => {
    if ((recording || step === 'working' || rows.length || files.length || text.trim()) && !(await ask('تقفل من غير حفظ؟ المهام دي لسه ما اتضافتش.'))) return
    onClose()
  }

  if (!companies.length)
    return (
      <Overlay onClose={onClose} label="مهام بالصوت">
        <Empty icon="building" title="ضيف شركة الأول من الهيكل التنظيمي" />
      </Overlay>
    )

  return (
    <Overlay onClose={close} kind="drawer" label="مهام بالصوت">
      <div className="stack" style={{ gap: 16 }}>
        <div className="row">
          <h2 style={{ fontSize: 20 }}>{step === 'review' ? `راجع ${rows.length === 1 ? 'المهمة' : 'المهام'} قبل الحفظ` : 'مهام بالصوت'}</h2>
          <span className="spacer" />
          <button className="btn ghost icon" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        </div>

        {step !== 'review' && (
          <>
            <div className="card rec-card">
              <button className={`rec-btn ${recording ? 'on' : ''}`} onClick={recording ? stop : start} disabled={step === 'working'} aria-label={recording ? 'خلصت كلام' : 'ابدأ الكلام'}>
                <Icon name={recording ? 'check' : 'mic'} size={30} />
              </button>
              <div className="num" role="status" style={{ fontSize: 20, fontWeight: 600 }}>
                {step === 'working' ? (text ? 'بطلّع المهام…' : 'بكتب اللي قلته…') : recording ? `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}` : 'دوس واتكلم'}
              </div>
              <div className="soft" style={{ fontSize: 14, textAlign: 'center', lineHeight: 1.8, maxWidth: 420 }}>
                {recording ? 'سامعك… قول كل المهام ورا بعض، ولما تخلص دوس على العلامة.' : <>قول كل اللي في دماغك مرة واحدة، ومع كل مهمة اسم المسؤول وميعادها. مثلاً:<br />«فكرني أراجع عقد المورد بكرة الساعة 11، وسارة تبعت عرض الأسعار يوم الخميس»</>}
              </div>
            </div>

            <ListenCard busy={recording || step === 'working'} />

            {error && <div className="card tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}

            {!recording && step === 'capture' && (
              writing || text ? (
                <>
                  <label className="field">
                    <span>{text && !writing ? 'اللي سمعته منك (تقدر تعدّله)' : 'اكتب المهام'}</span>
                    <textarea className="textarea input" style={{ minHeight: 130 }} value={text} onChange={(e) => { setText(e.target.value); setWriting(true) }} placeholder="اكتب كل المهام ورا بعض بالكلام العادي" />
                  </label>
                  <button className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={text.trim().length < 5} onClick={() => work([], text)}><Icon name="sparkle" size={18} /> طلّع المهام</button>
                </>
              ) : (
                <div className="row wrap" style={{ gap: 8 }}>
                  {files.length > 0 && <button className="btn primary" onClick={() => work(files, '')}>جرب تاني بنفس التسجيل</button>}
                  <button className="btn ghost sm" onClick={() => setWriting(true)}><Icon name="edit" size={16} /> أو اكتبهم بدل الكلام</button>
                </div>
              )
            )}
            {rows.length > 0 && !recording && step === 'capture' && <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setError(''); setStep('review') }}>ارجع للمهام اللي طلعت ({rows.length})</button>}

            <div className="muted" style={{ fontSize: 12 }}>{here ? 'صوتك بيتحوّل لكلام على الكمبيوتر ده ومش بيخرج منه. والكلام المكتوب بيتبعت مشفّر لخدمة Cloudflare عشان يتحول لمهام.' : 'كلامك بيتبعت مشفّر لخدمة Cloudflare عشان يتحول لمهام.'} سياستهم إنه مش بيتستخدم في تدريب، ومش بيتحفظ عندهم بعد ما الطلب يخلص. ومدار مش بيحفظ التسجيل ولا الكلام، المهام بس.</div>
          </>
        )}

        {step === 'review' && (
          <>
            {forAll.length > 0 && (
              <label className="field">
                <span>{tasksWord(unowned.length)} من غير مسؤول. لو كلهم لشخص واحد، اختاره هنا</span>
                <select className="select" value="" onChange={(e) => { const keys = unowned.map((r) => r.key); setRows((rs) => rs.map((r) => (keys.includes(r.key) ? { ...r, assigneeId: e.target.value } : r))) }}>
                  <option value="" disabled>اختار المسؤول عنهم كلهم</option>
                  {forAll.map((u) => <option key={u.id} value={u.id}>{u.id === me ? `أنا (${u.name})` : u.name}</option>)}
                </select>
              </label>
            )}
            {rows.map((r, i) => {
              const people = peopleIn(r.companyId)
              const past = !!r.dueAt && new Date(r.dueAt) < new Date()
              return (
                <div key={r.key} className={`card draft-task ${r.on ? '' : 'off'}`} role="group" aria-label={`مهمة ${i + 1}`}>
                  <div className="row" style={{ gap: 10 }}>
                    <input type="checkbox" checked={r.on} onChange={(e) => patch(r.key, { on: e.target.checked })} aria-label="ضيف المهمة دي" />
                    <input className="input" style={{ flex: 1 }} value={r.title} onChange={(e) => patch(r.key, { title: e.target.value })} placeholder="المهمة" aria-label="المهمة" />
                  </div>
                  {r.description && <textarea className="textarea input" style={{ marginTop: 8, minHeight: 56, fontSize: 14 }} value={r.description} onChange={(e) => patch(r.key, { description: e.target.value })} aria-label="التفاصيل" />}
                  <div className="voice-fields">
                    <label className="field">
                      <span>المسؤول</span>
                      <select className="select" value={r.assigneeId} onChange={(e) => patch(r.key, { assigneeId: e.target.value })} aria-invalid={r.on && !r.assigneeId}>
                        {!r.assigneeId && <option value="" disabled>اختار المسؤول</option>}
                        {people.map((u) => <option key={u.id} value={u.id}>{u.id === me ? `أنا (${u.name})` : u.name}</option>)}
                      </select>
                      {r.on && !r.assigneeId && <small className="tone-warn">{r.who ? `سمعت "${r.who}" ومش متأكد مين، اختاره` : 'ما قلتش اسم، اختار المسؤول'}</small>}
                    </label>
                    <label className="field">
                      <span>الميعاد</span>
                      <input className="input num" type="datetime-local" value={r.dueAt} onChange={(e) => patch(r.key, { dueAt: e.target.value })} />
                      {r.on && past ? <small className="tone-warn">الميعاد ده فات</small> : r.on && !r.dueAt && <small className="soft">من غير ميعاد</small>}
                    </label>
                    <label className="field">
                      <span>الأولوية</span>
                      <select className="select" value={r.priority} onChange={(e) => patch(r.key, { priority: e.target.value as Priority })}>
                        {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                      </select>
                    </label>
                    {companies.length > 1 && (
                      <label className="field">
                        <span>الشركة</span>
                        <select className="select" value={r.companyId} onChange={(e) => patch(r.key, { companyId: e.target.value, assigneeId: peopleIn(e.target.value).some((u) => u.id === r.assigneeId) ? r.assigneeId : '' })}>
                          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              )
            })}
            <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setError(''); setStep('capture') }}><Icon name="mic" size={16} /> قول مهام كمان</button>
            <details className="transcript">
              <summary>اللي سمعته منك</summary>
              <p>{said}</p>
            </details>
            {unowned.length > 0 && <div className="soft" style={{ fontSize: 14 }}>اختار المسؤول {unowned.length === 1 ? 'عن المهمة اللي ناقصها مسؤول' : `عن الـ ${unowned.length} اللي ناقصهم مسؤول`}، أو شيل العلامة من عليها.</div>}
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={close}>إلغاء</button>
              <button className="btn primary" onClick={save} disabled={!chosen.length || unowned.length > 0}><Icon name="check" size={18} /> {chosen.length > 1 ? `ضيف ${tasksWord(chosen.length)}` : 'ضيف المهمة'}</button>
            </div>
          </>
        )}
      </div>
    </Overlay>
  )
}
