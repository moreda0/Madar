import { useEffect, useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { useSync } from '../lib/sync'
import { FILE_ERRORS, fileStores, type FileStore } from '../lib/files'
import type { Company } from '../lib/types'
import { fmtDay } from '../lib/utils'
import { CompanyTag } from './ui'
import { Icon } from './Icon'
import { syncOn } from './Sync'

/** Settings card, owner only: where each company's task files are kept. Separate from the attendance link */
export function FilesCard() {
  const email = useSync((s) => s.email)
  const companies = useStore((s) => s.companies)
  const [stores, setStores] = useState<FileStore[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!syncOn() || !email) return
    let off = false
    fileStores('status').then((r) => { if (!off) setStores(r.stores) }).catch((e) => { if (!off) setError((e as Error).message) })
    return () => { off = true }
  }, [email])
  if (!syncOn() || !email) return null
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="row"><Icon name="upload" /><h2 style={{ flex: 1 }}>مرفقات المهام على أودو</h2></div>
      <p className="soft" style={{ margin: 0, fontSize: 14 }}>الملفات اللي الفريق بيرفعها على المهام بتتحفظ على أودو بتاع الشركة. زرار الرفع بيظهر للفريق أول ما تربط. الربط ده للملفات بس، ومش بيسحب الحضور.</p>
      {!stores && !error && <span className="muted">بنشوف حالة الربط…</span>}
      {error && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}
      {stores && companies.map((c) => <CompanyStore key={c.id} company={c} store={stores.find((s) => s.companyId === c.id)} onChange={setStores} />)}
    </div>
  )
}

function CompanyStore({ company, store, onChange }: { company: Company; store?: FileStore; onChange: (s: FileStore[]) => void }) {
  const toast = useUI((s) => s.toast)
  const [form, setForm] = useState<{ url: string; db: string; login: string; apiKey: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: 'configure' | 'disconnect', extra = {}) => {
    setBusy(true); setError('')
    try { onChange((await fileStores(action, { companyId: company.id, ...extra })).stores); return true } catch (e) { setError((e as Error).message); return false } finally { setBusy(false) }
  }
  const field = (k: 'url' | 'db' | 'login' | 'apiKey', label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="field"><span>{label}</span><input className="input num" dir="ltr" autoComplete="off" value={form![k]} onChange={(e) => setForm({ ...form!, [k]: e.target.value })} {...more} /></label>
  )
  return (
    <div className="stack" style={{ gap: 10, padding: 12, border: '1px solid var(--line)', borderRadius: 14 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <CompanyTag company={company} />
        <span className="spacer" />
        <span className={store?.lastError ? 'tone-late' : store ? '' : 'muted'} style={{ fontSize: 13 }}>{store?.lastError ? 'فيه مشكلة' : store ? 'مربوطة' : 'مش مربوطة'}</span>
      </div>
      {form ? (
        <form className="stack" style={{ gap: 10 }} onSubmit={async (e) => { e.preventDefault(); if (await run('configure', form)) { setForm(null); toast({ title: 'أودو اتربط، وجربنا ملف وراح ورجع سليم', tone: 'ok' }) } }}>
          {field('url', 'رابط أودو زي ما بتفتحه', { required: true, placeholder: 'https://mycompany.odoo.com' })}
          {field('login', 'إيميل الدخول على أودو', { required: true, type: 'email' })}
          {field('apiKey', store ? 'مفتاح الـ API (سيبه فاضي عشان يفضل القديم)' : 'مفتاح الـ API', { required: !store, type: 'password', autoComplete: 'new-password' })}
          {field('db', 'اسم قاعدة البيانات (سيبه فاضي، ولو احتاجناه هنقولك)')}
          <p className="soft" style={{ margin: 0, fontSize: 13 }}>المفتاح من أودو: صورتك فوق ← التفضيلات ← أمان الحساب ← مفتاح API جديد، واختار أطول مدة. بيتحفظ على سيرفر مدار بس. خلّي الحساب ده ثابت، لأن الملفات بتبقى باسمه.</p>
          <div className="row wrap">
            <button className="btn primary" disabled={busy}>{busy ? 'بنجرب ملف…' : 'اربط وجرب'}</button>
            <button type="button" className="btn ghost" onClick={() => { setForm(null); setError('') }}>إلغاء</button>
          </div>
        </form>
      ) : (
        <>
          {store && <div className="soft num" dir="ltr" style={{ fontSize: 13, textAlign: 'start' }}>{store.url} · {store.login}</div>}
          {store && <div className="muted" style={{ fontSize: 12 }}>المفتاح متسجل من {fmtDay(store.keyAt)}</div>}
          {store?.lastError && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>{FILE_ERRORS[store.lastError.error] ?? 'آخر محاولة فشلت.'}</div>}
          <div className="row wrap">
            <button className="btn sm" disabled={busy} onClick={() => setForm({ url: store?.url ?? '', db: store?.db ?? '', login: store?.login ?? '', apiKey: '' })}>{store ? 'غيّر المفتاح أو الرابط' : `اربط أودو ${company.short}`}</button>
            {store && <button className="btn ghost danger sm" disabled={busy} onClick={async () => { if (await ask(`نفصل ملفات ${company.short} عن أودو؟ الملفات هتفضل على أودو، بس مش هتظهر في مدار لحد ما تربط تاني.`)) await run('disconnect') }}>افصل</button>}
          </div>
        </>
      )}
      {error && <div className="tone-late" role="alert" style={{ fontSize: 14 }}>{error}</div>}
    </div>
  )
}
