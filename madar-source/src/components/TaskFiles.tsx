import { useEffect, useRef, useState } from 'react'
import { ask, useUI } from '../lib/store'
import { useUserMap } from '../lib/access'
import type { Task } from '../lib/types'
import { addFile, canShow, fmtSize, getFile, removeFile, taskFiles, type TaskFile, type TaskFiles as Files } from '../lib/files'
import { fmtDay } from '../lib/utils'
import { Overlay } from './ui'
import { Icon } from './Icon'

/** A task's files. Nothing shows until the company's Odoo is linked */
export function TaskFiles({ task }: { task: Task }) {
  const taskId = task.id
  const users = useUserMap()
  const toast = useUI((s) => s.toast)
  const [list, setList] = useState<Files | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [shown, setShown] = useState<{ file: TaskFile; url: string } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let off = false
    const load = () => { taskFiles(taskId).then((r) => { if (!off && r) setList(r) }) }
    load()
    const again = setTimeout(load, 3000) // a new status takes a moment to reach the server, and it decides what may be removed
    window.addEventListener('focus', load)
    return () => { off = true; clearTimeout(again); window.removeEventListener('focus', load) }
  }, [taskId, task.status, task.assigneeId])
  useEffect(() => () => { if (shown) URL.revokeObjectURL(shown.url) }, [shown])

  if (!list?.on || (!list.canAdd && !list.files.length)) return null

  const upload = async (files: File[]) => {
    setError('')
    const failed: string[] = []
    for (const [i, f] of files.entries()) {
      setBusy(files.length > 1 ? `بنرفع ${i + 1} من ${files.length}…` : 'بنرفع الملف…')
      try { setList(await addFile(taskId, f)) } catch (e) { failed.push(`${f.name}: ${(e as Error).message}`) }
    }
    setBusy('')
    if (failed.length) setError(failed.join('\n'))
    else toast({ title: files.length > 1 ? 'الملفات اترفعت' : 'الملف اترفع', tone: 'ok' })
  }
  const open = async (f: TaskFile) => {
    setError(''); setBusy('بنفتح الملف…')
    try {
      const bytes = await getFile(taskId, f.id)
      const url = URL.createObjectURL(new Blob([bytes], { type: canShow(f.mime) ? f.mime : 'application/octet-stream' }))
      if (canShow(f.mime)) setShown({ file: f, url })
      else { save(url, f.name); setTimeout(() => URL.revokeObjectURL(url), 60e3) }
    } catch (e) { setError((e as Error).message) } finally { setBusy('') }
  }
  const remove = async (f: TaskFile) => {
    if (!(await ask(`نمسح "${f.name}"؟ هيتمسح من أودو كمان ومش هيرجع.`))) return
    setError(''); setBusy('بنمسح الملف…')
    try { setList(await removeFile(taskId, f.id)) } catch (e) { setError((e as Error).message) } finally { setBusy('') }
  }

  return (
    <section className="card" style={{ padding: 14 }}>
      <div className="card-head" style={{ marginBottom: 8 }}>
        <h3>المرفقات</h3>
        <span className="spacer" />
        {list.files.length > 0 && <span className="num muted">{list.files.length}</span>}
      </div>
      <div className="stack" style={{ gap: 6 }}>
        {task.needsPhoto && (
          <div className="row" style={{ fontSize: 14, color: list.proof ? 'var(--green)' : 'var(--amber)' }}>
            <Icon name={list.proof ? 'check' : 'camera'} size={18} />
            <span>{list.proof ? 'صورة التنفيذ اترفعت' : `لازم صورة تثبت التنفيذ${users[task.assigneeId ?? ''] ? ` من ${users[task.assigneeId!].name}` : ''} قبل ما المهمة تتسلم`}</span>
          </div>
        )}
        {list.files.map((f) => (
          <div key={f.id} className="row">
            <button className="btn ghost" style={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'start', padding: '6px 8px' }} disabled={!!busy} onClick={() => open(f)}>
              <Icon name={f.mime.startsWith('image/') ? 'camera' : 'download'} size={18} />
              <span style={{ minWidth: 0 }}>
                <bdi style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</bdi>
                <span className="muted" style={{ fontSize: 12 }}>{users[f.userId]?.name} · {fmtDay(f.at)} · <span className="num">{fmtSize(f.size)}</span></span>
              </span>
            </button>
            {f.canDelete && <button className="btn ghost icon sm" disabled={!!busy} aria-label={`امسح ${f.name}`} onClick={() => remove(f)}><Icon name="trash" size={15} /></button>}
          </div>
        ))}
        {list.canAdd && (
          <div className="row wrap">
            <input ref={input} type="file" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) upload(fs) }} />
            <button className="btn" disabled={!!busy} onClick={() => input.current?.click()}><Icon name="upload" size={18} />{busy || 'ارفع ملف أو صورة'}</button>
            {task.needsPhoto && !list.proof && !busy && (
              <>
                <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) upload(fs) }} />
                <button className="btn primary" onClick={() => camera.current?.click()}><Icon name="camera" size={18} />صوّر دلوقتي</button>
              </>
            )}
            {!busy && <span className="muted" style={{ fontSize: 12 }}>لحد <span className="num">20</span> ميجا للملف</span>}
          </div>
        )}
        {!list.canAdd && busy && <span className="muted">{busy}</span>}
        {error && <div className="tone-late" role="alert" style={{ fontSize: 14, whiteSpace: 'pre-wrap' }}>{error}</div>}
      </div>
      {shown && (
        <Overlay onClose={() => setShown(null)} label={shown.file.name}>
          <div className="stack">
            <div className="row">
              <bdi style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{shown.file.name}</bdi>
              <button className="btn ghost icon" aria-label="نزّل" onClick={() => save(shown.url, shown.file.name)}><Icon name="download" /></button>
              <button className="btn ghost icon" aria-label="إغلاق" onClick={() => setShown(null)}><Icon name="close" /></button>
            </div>
            <img src={shown.url} alt={shown.file.name} style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 14 }} />
          </div>
        </Overlay>
      )}
    </section>
  )
}

function save(url: string, name: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}
