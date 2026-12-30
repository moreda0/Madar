import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ask, useStore, useUI } from '../lib/store'
import { assignableUsers, roleIn, seesAll, useCompanyMap, useMyCompanies, useUserMap } from '../lib/access'
import { ListenCard, useListen } from '../components/ListenCard'
import { canRun } from '../lib/listen'
import { MicLevel, Playback } from '../components/MicLevel'
import { FreeUsed, TextGoes } from '../components/TextGoes'
import { DRAFT_KEY, processMeeting, transcribeMeeting, type MeetingDraft } from '../lib/sync'
import { MeetingRecorder } from '../lib/audio'
import { kvDel, kvGet, kvSet } from '../lib/storage'
import type { ID, Meeting, MeetingSource, Priority } from '../lib/types'
import { fmtDay, fmtDuration, fmtTime, fromLocalInput, PRIORITY_LABEL, toLocalInput, uid } from '../lib/utils'
import { CompanyTag, Empty, Overlay } from '../components/ui'
import { TaskRow } from '../components/TaskRow'
import { Icon } from '../components/Icon'

const SOURCE_LABEL: Record<MeetingSource, string> = { live: 'متسجل في مدار', upload: 'تسجيل مرفوع', text: 'نص', whatsapp: 'من الواتساب' }

/** Meetings this person may open: admins see the company's, others the ones they were in or got work from */
function useVisibleMeetings(): Meeting[] {
  const me = useStore((s) => s.currentUserId)!
  const meetings = useStore((s) => s.meetings)
  const memberships = useStore((s) => s.memberships)
  const tasks = useStore((s) => s.tasks)
  const filter = useUI((s) => s.companyFilter)
  return meetings
    .filter((m) => filter === 'all' || m.companyId === filter)
    .filter((m) => {
      const role = roleIn(memberships, me, m.companyId)
      if (!role) return false
      return seesAll(role) || m.createdBy === me || m.attendeeIds.includes(me) || tasks.some((t) => t.meetingId === m.id && t.assigneeId === me)
    })
    .sort((a, b) => +new Date(b.at) - +new Date(a.at))
}

function minutesText(m: Meeting, names: Record<ID, string>, taskLines: string[], company?: string) {
  const out = [`📝 محضر اجتماع: ${m.title}`, `${fmtDay(m.at)} · ${fmtTime(m.at)}${company ? ` · ${company}` : ''}`]
  if (m.attendeeIds.length) out.push(`الحضور: ${m.attendeeIds.map((id) => names[id]).filter(Boolean).join('، ')}`)
  if (m.summary) out.push('', m.summary)
  if (m.points.length) out.push('', 'اللي اتناقش:', ...m.points.map((p) => `• ${p}`))
  if (m.decisions.length) out.push('', 'القرارات:', ...m.decisions.map((d) => `✅ ${d}`))
  if (taskLines.length) out.push('', 'المهام:', ...taskLines.map((t, i) => `${i + 1}. ${t}`))
  return out.join('\n')
}

export function Meetings() {
  const list = useVisibleMeetings()
  const companies = useCompanyMap()
  const users = useUserMap()
  const tasks = useStore((s) => s.tasks)
  const [params, setParams] = useSearchParams()
  const [creating, setCreating] = useState<null | { draft: SavedDraft | null }>(null)
  const [hasDraft, setHasDraft] = useState(false)
  useEffect(() => { if (!creating) kvGet(DRAFT_KEY).then((d) => setHasDraft(!!d)) }, [creating])
  const start = async () => setCreating({ draft: await kvGet<SavedDraft>(DRAFT_KEY) })
  const openId = params.get('m')
  const open = list.find((m) => m.id === openId)

  return (
    <div className="stack" style={{ gap: 18, maxWidth: 920 }}>
      <div className="page-head">
        <div className="soft" style={{ fontSize: 14, flex: 1, minWidth: 220 }}>سجّل الاجتماع أو المكالمة، ومدار يطلّع المحضر ويوزع المهام على كل واحد.</div>
        <button className="btn primary" onClick={start}><Icon name="mic" size={18} /> اجتماع جديد</button>
      </div>
      {hasDraft && !creating && (
        <div className="card row wrap" style={{ borderColor: 'var(--amber)' }}>
          <Icon name="mic" />
          <span style={{ flex: 1, minWidth: 180 }}>فيه اجتماع لسه متحفظش، كل اللي اتسجل منه موجود على الجهاز ده.</span>
          <button className="btn sm" onClick={start}>كمّل عليه</button>
        </div>
      )}

      {list.length === 0 && (
        <div className="card">
          <Empty icon="mic" title="لسه مفيش اجتماعات">
            <div className="muted" style={{ fontSize: 13, maxWidth: 380 }}>{'دوس "اجتماع جديد" وسجّل، أو ارفع تسجيل مكالمة، أو ابعت التسجيل لـ Instinct على الواتساب.'}</div>
          </Empty>
        </div>
      )}

      {list.map((m) => {
        const mt = tasks.filter((t) => t.meetingId === m.id)
        const done = mt.filter((t) => t.status === 'done').length
        return (
          <button key={m.id} className="card meeting-card" onClick={() => setParams({ m: m.id })}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <CompanyTag company={companies[m.companyId]} />
              <span className="pill" style={{ background: 'rgba(181,87,154,.12)', color: '#8E3F79' }}><Icon name={m.source === 'whatsapp' ? 'whatsapp' : 'mic'} size={12} /> {SOURCE_LABEL[m.source]}</span>
              <span className="spacer" />
              <span className="muted num" style={{ fontSize: 13 }}>{fmtDay(m.at)} · {fmtTime(m.at)}</span>
            </div>
            <h3 style={{ margin: '10px 0 6px', fontSize: 17 }}>{m.title}</h3>
            {m.summary && <p className="soft clamp-2" style={{ margin: 0, fontSize: 14 }}>{m.summary}</p>}
            <div className="row muted" style={{ gap: 14, marginTop: 10, fontSize: 13 }}>
              <span><Icon name="tasks" size={14} /> {mt.length ? `${done}/${mt.length} مهام خلصت` : 'من غير مهام'}</span>
              {m.decisions.length > 0 && <span><Icon name="check" size={14} /> {m.decisions.length} قرارات</span>}
              {m.attendeeIds.length > 0 && <span><Icon name="users" size={14} /> {m.attendeeIds.map((id) => users[id]?.name.split(' ')[0]).filter(Boolean).slice(0, 4).join('، ')}</span>}
            </div>
          </button>
        )
      })}

      {creating && <NewMeeting draft={creating.draft} onClose={() => setCreating(null)} onSaved={(id) => { setCreating(null); setParams({ m: id }) }} />}
      {open && <MeetingView meeting={open} onClose={() => setParams({})} />}
    </div>
  )
}

/* ---------- one meeting ---------- */

function MeetingView({ meeting: m, onClose }: { meeting: Meeting; onClose: () => void }) {
  const me = useStore((s) => s.currentUserId)!
  const memberships = useStore((s) => s.memberships)
  const tasks = useStore((s) => s.tasks).filter((t) => t.meetingId === m.id)
  const removeMeeting = useStore((s) => s.removeMeeting)
  const toast = useUI((s) => s.toast)
  const users = useUserMap()
  const companies = useCompanyMap()
  const names = Object.fromEntries(Object.values(users).map((u) => [u.id, u.name]))
  const canDelete = m.createdBy === me || roleIn(memberships, me, m.companyId) === 'admin'
  const text = minutesText(m, names, tasks.map((t) => `${t.title} — ${names[t.assigneeId ?? ''] ?? 'من غير مسؤول'}${t.dueAt ? ` (${fmtDay(t.dueAt)})` : ''}`), companies[m.companyId]?.name)

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast({ title: 'المحضر اتنسخ', tone: 'ok' }) } catch { toast({ title: 'مقدرتش أنسخ', tone: 'warn' }) }
  }

  return (
    <Overlay onClose={onClose} kind="drawer" label={m.title}>
      <div className="stack" style={{ gap: 18 }}>
        <div className="row">
          <CompanyTag company={companies[m.companyId]} />
          <span className="muted num" style={{ fontSize: 13 }}>{fmtDay(m.at)} · {fmtTime(m.at)}{m.durationMin ? ` · ${fmtDuration(m.durationMin)}` : ''}</span>
          <span className="spacer" />
          {canDelete && (
            <button className="btn ghost icon" aria-label="امسح الاجتماع" onClick={async () => { if (await ask('نمسح الاجتماع ده؟ المهام اللي طلعت منه هتفضل موجودة.')) { removeMeeting(m.id); onClose() } }}>
              <Icon name="trash" />
            </button>
          )}
          <button className="btn ghost icon" onClick={onClose} aria-label="إغلاق"><Icon name="close" /></button>
        </div>

        <div>
          <h2 style={{ fontSize: 22, lineHeight: 1.4 }}>{m.title}</h2>
          {m.attendeeIds.length > 0 && <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>الحضور: {m.attendeeIds.map((id) => users[id]?.name).filter(Boolean).join('، ')}</div>}
          {m.summary && <p className="soft" style={{ margin: '10px 0 0', lineHeight: 1.8 }}>{m.summary}</p>}
        </div>

        {m.points.length > 0 && (
          <section className="stack" style={{ gap: 6 }}>
            <h3 className="muted">اللي اتناقش</h3>
            <ul className="minutes-list">{m.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
          </section>
        )}
        {m.decisions.length > 0 && (
          <section className="stack" style={{ gap: 6 }}>
            <h3 className="muted">القرارات</h3>
            <ul className="minutes-list decisions">{m.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul>
          </section>
        )}

        <section className="stack" style={{ gap: 8 }}>
          <h3 className="muted">المهام ({tasks.length})</h3>
          {tasks.length ? tasks.map((t) => <TaskRow key={t.id} task={t} />) : <div className="muted" style={{ fontSize: 14 }}>مطلعش منه مهام.</div>}
        </section>

        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" onClick={copy}><Icon name="list" size={16} />{' انسخ المحضر'}</button>
          <a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><Icon name="whatsapp" size={16} />{' ابعته واتساب'}</a>
        </div>

        {m.transcript && (
          <details className="transcript">
            <summary>النص الكامل للاجتماع</summary>
            <p>{m.transcript}</p>
          </details>
        )}
      </div>
    </Overlay>
  )
}

/* ---------- new meeting: capture -> minutes -> review ---------- */

interface DraftTask { key: string; on: boolean; title: string; description: string; assigneeId: string; dueAt: string; priority: Priority }

/** A room, not a call: the browser's clean-up for calls wipes out whoever sits far away, and a call playing on the speaker */
const ROOM: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: true }

/** Kept on the device while working, so a closed page or a dead battery doesn't lose an hour of talk */
interface SavedDraft {
  companyId: ID; mode: 'live' | 'upload' | 'text'; step: 'capture' | 'review'; transcript: string; file: File | null; parts?: File[]; startedAt: string; minutes: number
  title: string; summary: string; points: string; decisions: string; rows: DraftTask[]
}

function NewMeeting({ draft, onClose, onSaved }: { draft: SavedDraft | null; onClose: () => void; onSaved: (id: ID) => void }) {
  const me = useStore((s) => s.currentUserId)!
  const s = useStore()
  const toast = useUI((st) => st.toast)
  const companies = useMyCompanies()
  const filter = useUI((st) => st.companyFilter)
  const [companyId, setCompanyId] = useState<ID>(draft && companies.some((c) => c.id === draft.companyId) ? draft.companyId : filter !== 'all' && companies.some((c) => c.id === filter) ? filter : companies[0]?.id ?? '')
  const [mode, setMode] = useState<'live' | 'upload' | 'text'>(draft?.mode ?? 'live')
  const [step, setStep] = useState<'capture' | 'working' | 'review'>(draft?.step ?? 'capture')
  const [transcript, setTranscript] = useState(draft?.transcript ?? '')
  const [file, setFile] = useState<File | null>(draft?.file ?? null)
  // a live recording, as five-minute files (older drafts kept it as one)
  const [parts, setParts] = useState<File[]>(draft?.parts ?? (draft?.mode === 'live' && draft.file ? [draft.file] : []))
  const here = useListen((x) => x.state === 'ready')
  const [told, setTold] = useState(false)
  const [error, setError] = useState('')
  const [sound, setSound] = useState<MediaStream | null>(null)
  const [sparse, setSparse] = useState(false)
  const [startedAt, setStartedAt] = useState<string>(draft?.startedAt ?? new Date().toISOString())
  const [minutes, setMinutes] = useState(draft?.minutes ?? 0)
  // review
  const [title, setTitle] = useState(draft?.title ?? '')
  const [summary, setSummary] = useState(draft?.summary ?? '')
  const [points, setPoints] = useState(draft?.points ?? '')
  const [decisions, setDecisions] = useState(draft?.decisions ?? '')
  const [rows, setRows] = useState<DraftTask[]>(draft?.rows ?? [])
  const [keepText, setKeepText] = useState(false)
  const people = assignableUsers(s, me, companyId)
  const members = s.users.filter((u) => s.memberships.some((m) => m.userId === u.id && m.companyId === companyId))

  // live recording. The browser's own speech-to-text is not used: it sends the talk to the browser's maker
  const [recording, setRecording] = useState(false)
  const [progress, setProgress] = useState(0)
  const recorder = useRef<MeetingRecorder | null>(null)
  const t0 = useRef(0)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => { if (!recording) return; const i = setInterval(() => setElapsed(Math.floor((Date.now() - t0.current) / 1000)), 1000); return () => clearInterval(i) }, [recording])
  useEffect(() => () => { recorder.current?.stop() }, [])

  const finished = useRef(false)
  const latest = useRef<() => SavedDraft>(null!)
  latest.current = () => ({ companyId, mode, step: step === 'review' ? 'review' : 'capture', transcript, file, parts, startedAt, minutes, title, summary, points, decisions, rows })
  const keep = (extra: Partial<SavedDraft> = {}) => {
    if (finished.current) return
    const d = { ...latest.current(), ...extra }
    if (d.transcript.trim() || d.file || d.parts?.length || d.title || d.summary || d.rows.length) kvSet(DRAFT_KEY, d)
  }
  const keepRef = useRef(keep)
  keepRef.current = keep
  useEffect(() => { const h = setTimeout(() => keepRef.current(), 800); return () => clearTimeout(h) }, [companyId, mode, step, transcript, file, parts, title, summary, points, decisions, rows])
  useEffect(() => () => keepRef.current(), [])
  // while recording, the audio so far is saved every 20 seconds
  useEffect(() => {
    if (!recording) return
    const h = setInterval(() => { const sofar = recorder.current?.files() ?? []; if (sofar.length) keepRef.current({ parts: sofar, minutes: Math.max(1, Math.round((Date.now() - t0.current) / 60000)) }) }, 20000)
    return () => clearInterval(h)
  }, [recording])
  const startOver = async () => {
    if (!(await ask('نمسح اللي اتسجل ونبدأ من الأول؟'))) return
    await kvDel(DRAFT_KEY)
    setStep('capture'); setTranscript(''); setFile(null); setParts([]); setTitle(''); setSummary(''); setPoints(''); setDecisions(''); setRows([]); setMinutes(0); setError('')
  }

  const startRec = async () => {
    setError('')
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: ROOM }) } catch { setError('اسمح للمايك من إعدادات المتصفح وجرب تاني.'); return }
    try { recorder.current = new MeetingRecorder(stream) } catch { stream.getTracks().forEach((t) => t.stop()); setError('المتصفح ده مش بيسجّل صوت.'); return }
    setSound(stream)
    setTranscript('')
    setParts([])
    t0.current = Date.now()
    setElapsed(0)
    setStartedAt(new Date().toISOString())
    setRecording(true)
  }
  const stopRec = () => {
    recorder.current?.stop().then((files) => { setParts(files); keepRef.current({ parts: files }) })
    recorder.current = null
    setMinutes(Math.max(1, Math.round((Date.now() - t0.current) / 60000)))
    setRecording(false)
  }

  const context = () => {
    const c = s.companies.find((x) => x.id === companyId)
    return {
      now: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      companies: c ? [{ id: c.id, name: c.name }] : [],
      people: members.map((u) => ({ id: u.id, name: u.name, title: s.memberships.find((m) => m.userId === u.id && m.companyId === companyId)?.title })),
    }
  }

  const fill = (d: Partial<MeetingDraft>) => {
    setTitle(d.title ?? '')
    setSummary(d.summary ?? '')
    setPoints((d.points ?? []).join('\n'))
    setDecisions((d.decisions ?? []).join('\n'))
    setRows((d.tasks ?? []).map((t) => ({
      key: uid('dt_'), on: true, title: t.title, description: t.description,
      assigneeId: t.assigneeId && people.some((p) => p.id === t.assigneeId) ? t.assigneeId : '',
      dueAt: toLocalInput(t.dueAt ?? undefined), priority: (['low', 'medium', 'high', 'urgent'].includes(t.priority) ? t.priority : 'medium') as Priority,
    })))
    setStep('review')
  }

  const go = async (again = false) => {
    setError('')
    const text = again ? '' : transcript.trim()
    // a recording already written down (or an older draft that has its text) isn't sent again
    const audio = mode === 'upload' ? (file ? [file] : []) : mode === 'live' && text.length < 20 ? parts : []
    if (mode === 'upload' && !file) { setError('اختار ملف التسجيل الأول.'); return }
    if (file && mode === 'upload' && file.size > 100 * 1024 * 1024) { setError('الملف كبير أوي (أقصى حاجة 100 ميجا). قسمه أو صغّر جودته.'); return }
    if (!audio.length && text.length < 20) { setError(mode === 'live' ? 'لسه مفيش كلام متسجل.' : 'اكتب أو الصق كلام الاجتماع الأول.'); return }
    setProgress(0)
    setStep('working')
    try {
      const said = audio.length ? await transcribeMeeting(audio, context(), (done, of) => setProgress(Math.max(1, Math.round((done / of) * 100)))) : text
      if (audio.length) setTranscript(said)
      setProgress(0)
      // people say about 13 letters a second: far fewer means the voices didn't come through
      const seconds = mode !== 'live' ? 0 : elapsed || (minutes > 1 ? minutes * 60 : 0)
      if (audio.length && said.length < 20) throw new Error(`${seconds >= 60 ? `التسجيل حوالي ${minutes === 1 ? 'دقيقة' : minutes === 2 ? 'دقيقتين' : minutes <= 10 ? `${minutes} دقايق` : `${minutes} دقيقة`}، بس` : 'التسجيل'} مطلعش منه كلام كفاية${said ? ` («${said}»)` : ''}. الصوت غالبًا واطي أو بعيد عن المايك. ${mode === 'live' ? 'شغّل التسجيل فوق واسمعه، ولو الكلام واضح فيه' : 'لو الكلام واضح فيه'} ${here ? 'دوس «اسمع التسجيل من الأول تاني».' : canRun() ? 'دوس «نزّله» وبعدها «اسمع التسجيل من الأول تاني».' : 'افتح مدار من الكمبيوتر وارفع التسجيل من هناك، هيفهمه أحسن.'}`)
      setSparse(audio.length > 0 && seconds >= 60 && said.length < seconds * 2)
      const d = await processMeeting(said, context())
      // what was heard, with the misheard words put right
      if (mode !== 'text' && d.transcript) setTranscript(d.transcript)
      fill(d)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setStep('capture')
    }
  }

  const chosen = rows.filter((r) => r.on && r.title.trim())
  const unowned = chosen.filter((r) => !r.assigneeId).length
  const save = () => {
    const company = companyId
    const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean)
    if (unowned) return
    const mid = s.addMeeting({
      companyId: company, title: title.trim() || 'اجتماع', at: startedAt, durationMin: mode === 'live' ? minutes || undefined : undefined,
      source: mode, attendeeIds: [...new Set([me, ...chosen.map((r) => r.assigneeId)])], transcript: keepText ? transcript.trim() : '',
      summary: summary.trim(), decisions: lines(decisions), points: lines(points), taskIds: [], createdBy: me,
    })
    const ids = chosen.map((r) =>
      s.addTask({ companyId: company, title: r.title.trim(), description: r.description, status: 'todo', priority: r.priority, assigneeId: r.assigneeId, creatorId: me, dueAt: fromLocalInput(r.dueAt), remindBefore: 30, subtasks: [], meetingId: mid,
        unitId: s.memberships.find((m) => m.userId === r.assigneeId && m.companyId === company)?.unitId }, me),
    )
    s.updateMeeting(mid, { taskIds: ids })
    finished.current = true
    kvDel(DRAFT_KEY)
    toast({ title: 'المحضر اتحفظ', body: ids.length ? `${ids.length} مهام اتوزعت على أصحابها` : undefined, tone: 'ok' })
    onSaved(mid)
  }

  const patchRow = (key: string, p: Partial<DraftTask>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))

  const hasWork = !!(transcript.trim() || file || parts.length || title || rows.length)
  const close = () => {
    if (recording) stopRec()
    if (hasWork || recording) toast({ title: 'الاجتماع محفوظ كمسودة', body: 'هتلاقيه في صفحة الاجتماعات', tone: 'ok' })
    onClose()
  }
  const mustTell = mode !== 'text' && !told

  if (!companies.length)
    return (
      <Overlay onClose={onClose} label="اجتماع جديد">
        <Empty icon="building" title="ضيف شركة الأول من الهيكل التنظيمي" />
      </Overlay>
    )

  return (
    <Overlay onClose={() => { if (!recording) close() }} kind="drawer" label="اجتماع جديد">
      <div className="stack" style={{ gap: 16 }}>
        <div className="row">
          <h2 style={{ fontSize: 20 }}>{step === 'review' ? 'راجع المحضر والمهام' : 'اجتماع جديد'}</h2>
          <span className="spacer" />
          {hasWork && !recording && step !== 'working' && <button className="btn ghost sm" onClick={startOver}>ابدأ من الأول</button>}
          <button className="btn ghost icon" onClick={close} aria-label="إغلاق"><Icon name="close" /></button>
        </div>

        {step !== 'review' && (
          <>
            {companies.length > 1 && (
              <label className="field"><span>الشركة</span>
                <select className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)} disabled={step === 'working'}>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            )}
            <div className="seg" role="group" aria-label="طريقة التسجيل" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
              {([['live', 'mic', 'سجّل دلوقتي'], ['upload', 'upload', 'ارفع تسجيل'], ['text', 'edit', 'الصق النص']] as const).map(([k, icon, label]) => (
                <button key={k} className={mode === k ? 'on' : ''} aria-pressed={mode === k} disabled={recording || step === 'working'} onClick={() => { setMode(k); setError('') }}>
                  <Icon name={icon} size={14} /> {label}
                </button>
              ))}
            </div>

            {mode !== 'text' && (
              <label className="row" style={{ gap: 10, cursor: 'pointer', alignItems: 'flex-start', fontSize: 14 }}>
                <input type="checkbox" checked={told || recording} disabled={recording} onChange={(e) => setTold(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, accentColor: 'var(--cyan-2)' }} />
                <span>كل اللي في الاجتماع عارفين إنه بيتسجل وموافقين</span>
              </label>
            )}

            {mode !== 'text' && <ListenCard busy={recording || step === 'working'} />}

            {mode === 'live' && (
              <div className="card rec-card">
                <button className={`rec-btn ${recording ? 'on' : ''}`} onClick={recording ? stopRec : startRec} disabled={step === 'working' || (!recording && mustTell)} aria-label={recording ? 'وقّف التسجيل' : 'ابدأ التسجيل'}>
                  <Icon name={recording ? 'close' : 'mic'} size={30} />
                </button>
                <div className="num" style={{ fontSize: 22, fontWeight: 600 }}>{recording ? `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}` : parts.length || transcript ? 'التسجيل خلص' : 'جاهزة'}</div>
                <div className="muted" style={{ fontSize: 13, textAlign: 'center' }}>
                  {recording ? 'بسمع… خلّي الموبايل أو اللابتوب قريب من اللي بيتكلموا.' : 'للمكالمات: افتح السبيكر وسجّل من هنا، أو ارفع تسجيل المكالمة.'}
                </div>
                {recording && sound && <MicLevel stream={sound} />}
                {!recording && parts.length > 0 && <Playback files={parts} />}
                {transcript && !recording && (
                  <textarea className="textarea input" style={{ width: '100%', minHeight: 140 }} value={transcript} onChange={(e) => setTranscript(e.target.value)} aria-label="الكلام المتسجل" />
                )}
                {(transcript || error) && !recording && parts.length > 0 && <button className="btn sm" onClick={() => go(true)} disabled={step === 'working' || mustTell}><Icon name="mic" size={16} /> اسمع التسجيل من الأول تاني</button>}
              </div>
            )}

            {mode === 'upload' && (
              <label className="card upload-box">
                <Icon name="upload" size={28} />
                <span>{file ? file.name : 'اختار تسجيل الاجتماع أو المكالمة'}</span>
                <span className="muted" style={{ fontSize: 12 }}>mp3, m4a, wav, ogg, webm · لحد 100 ميجا</span>
                <input type="file" accept="audio/*,video/mp4,video/webm,.m4a,.mp3,.wav,.ogg,.opus,.aac" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            )}

            {mode === 'text' && (
              <textarea className="textarea input" style={{ minHeight: 200 }} placeholder="الصق هنا كلام الاجتماع أو ملاحظاتك عنه…" value={transcript} onChange={(e) => setTranscript(e.target.value)} />
            )}

            {error && <div className="card tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}
            <div className="muted" style={{ fontSize: 12 }}><TextGoes here={here} /> التسجيل مش بيتحفظ في مدار بعد حفظ المحضر.</div>

            <div className="row wrap" style={{ justifyContent: 'flex-end', gap: 8 }}>
              {error && step === 'capture' && <button className="btn ghost" onClick={() => fill({})}>كمّل يدوي</button>}
              <button className="btn primary" onClick={() => go()} disabled={recording || step === 'working' || mustTell}>
                <Icon name="sparkle" size={18} /> {step === 'working' ? (progress ? `بحوّل الكلام لنص… ${progress}%` : 'بكتب المحضر…') : 'طلّع المحضر والمهام'}
              </button>
            </div>
          </>
        )}

        {step === 'review' && (
          <>
            <FreeUsed />
            {sparse && <div className="card muted" role="status" style={{ fontSize: 13 }}>الكلام اللي طلع قليل على مدة التسجيل، فممكن يكون فيه كلام ضاع. راجعه كويس.</div>}
            <label className="field"><span>العنوان</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="اجتماع" /></label>
            <label className="field"><span>الملخص</span><textarea className="textarea input" value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
            <div className="grid grid-2">
              <label className="field"><span>اللي اتناقش (كل نقطة في سطر)</span><textarea className="textarea input" value={points} onChange={(e) => setPoints(e.target.value)} /></label>
              <label className="field"><span>القرارات (كل قرار في سطر)</span><textarea className="textarea input" value={decisions} onChange={(e) => setDecisions(e.target.value)} /></label>
            </div>

            <div className="row"><h3 className="muted">المهام</h3><span className="spacer" />
              <button className="btn sm ghost" onClick={() => setRows((r) => [...r, { key: uid('dt_'), on: true, title: '', description: '', assigneeId: '', dueAt: '', priority: 'medium' }])}><Icon name="plus" size={16} /> مهمة</button>
            </div>
            {rows.length === 0 && <div className="muted" style={{ fontSize: 14 }}>مطلعش مهام. تقدر تضيف بإيدك.</div>}
            {rows.map((r) => (
              <div key={r.key} className={`card draft-task ${r.on ? '' : 'off'}`}>
                <div className="row" style={{ gap: 10 }}>
                  <input type="checkbox" checked={r.on} onChange={(e) => patchRow(r.key, { on: e.target.checked })} aria-label="ضيف المهمة دي" />
                  <input className="input" style={{ flex: 1 }} value={r.title} onChange={(e) => patchRow(r.key, { title: e.target.value })} placeholder="المهمة" aria-label="المهمة" />
                </div>
                {r.description && <div className="muted" style={{ fontSize: 13, margin: '6px 28px 0 0' }}>{r.description}</div>}
                <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
                  <select className="select" value={r.assigneeId} onChange={(e) => patchRow(r.key, { assigneeId: e.target.value })} aria-label="المسؤول" aria-invalid={r.on && !!r.title.trim() && !r.assigneeId}>
                    {!r.assigneeId && <option value="" disabled>اختار المسؤول</option>}
                    {people.map((u) => <option key={u.id} value={u.id}>{u.name}{u.id === me ? ' (أنا)' : ''}</option>)}
                  </select>
                  <input className="input num" type="datetime-local" value={r.dueAt} onChange={(e) => patchRow(r.key, { dueAt: e.target.value })} aria-label="الميعاد" />
                  <select className="select" value={r.priority} onChange={(e) => patchRow(r.key, { priority: e.target.value as Priority })} aria-label="الأولوية">
                    {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                  </select>
                </div>
              </div>
            ))}

            {transcript.trim() && (
              <label className="row" style={{ gap: 10, cursor: 'pointer', alignItems: 'flex-start', fontSize: 14 }}>
                <input type="checkbox" checked={keepText} onChange={(e) => setKeepText(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, accentColor: 'var(--cyan-2)' }} />
                <span>احفظ كلام الاجتماع كله مع المحضر<span className="muted" style={{ display: 'block', fontSize: 12 }}>المحضر، والكلام لو اتحفظ، بيشوفهم صاحب الحساب ومديرين الشركة واللي كتب الاجتماع وكل واحد خد منه مهمة.</span></span>
              </label>
            )}

            {unowned > 0 && <div className="soft" style={{ fontSize: 14 }}>اختار المسؤول {unowned === 1 ? 'عن المهمة اللي ناقصها مسؤول' : `عن الـ ${unowned} اللي ناقصهم مسؤول`}، أو شيل العلامة من عليها.</div>}
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn ghost" onClick={() => setStep('capture')}>رجوع</button>
              <button className="btn primary" onClick={save} disabled={unowned > 0}><Icon name="check" size={18} />{' احفظ ووزّع المهام'}</button>
            </div>
          </>
        )}
      </div>
    </Overlay>
  )
}
