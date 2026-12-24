import { useState } from 'react'
import { ask, useStore, useUI } from '../lib/store'
import { builtInConfig, connect, firstUpload, forgotPassword, getSyncConfig, isOwnerRole, needsCode, sendAll, setNewPassword, setSyncConfig, signIn, signOut, syncNow, SYNC_COLOR, SYNC_LABEL, useSync } from '../lib/sync'
import { Icon } from './Icon'

export const syncOn = () => !!getSyncConfig()

/** Leave the app: ends the online session too when sync is on */
export async function logoutEverywhere() {
  if (syncOn()) {
    const left = await sendAll()
    if (left && !(await ask(`لسه فيه ${left} تعديل متبعتش للسيرفر${navigator.onLine ? '' : ' عشان مفيش نت'}. لو خرجت دلوقتي هيضيع. نخرج برضه؟`))) return
    await signOut()
  }
  useStore.getState().logout()
}

export function SyncDot({ withLabel }: { withLabel?: boolean }) {
  const status = useSync((s) => s.status)
  if (status === 'off') return null
  const c = SYNC_COLOR[status]
  return (
    <span className="row" style={{ gap: 6, fontSize: 12 }} title={(SYNC_LABEL[status])} role="status">
      <span className="cdot" style={{ background: c, boxShadow: `0 0 8px ${c}`, width: 8, height: 8 }} />
      {withLabel ? <span className="muted">{(SYNC_LABEL[status])}</span> : <span className="sr-only">{(SYNC_LABEL[status])}</span>}
    </span>
  )
}

/** Email + password, used on the login screen when sync is on */
export function SyncLoginForm() {
  const syncError = useSync((s) => s.error)
  const status = useSync((s) => s.status)
  const role = useSync((s) => s.role)
  const signedInAs = useSync((s) => (s.status !== 'signed-out' ? s.email : undefined))
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  if (signedInAs && needsCode(role)) {
    return (
      <form className="card stack" style={{ gap: 14 }} onSubmit={async (e) => { e.preventDefault(); setBusy(true); await connect(code); setBusy(false) }}>
        <h2>كود الدعوة</h2>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {'اكتب الكود اللي المدير بعتهولك. بنسأل عليه أول مرة بس، عشان نتأكد إن الحساب '}<span dir="ltr" className="num">{signedInAs}</span> بتاعك فعلاً.
        </p>
        <label className="field"><span>الكود</span>
          <input className="input num" dir="ltr" required autoFocus autoComplete="one-time-code" autoCapitalize="characters" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXXXXX" />
        </label>
        {syncError && <p role="alert" style={{ margin: 0, color: 'var(--rose)', fontSize: 14 }}>{syncError}</p>}
        <div className="row wrap">
          <button className="btn primary" disabled={busy || code.trim().length < 8}>{busy ? 'لحظة…' : 'ادخل'}</button>
          <button type="button" className="btn ghost" onClick={() => signOut()}><Icon name="logout" size={18} />{' ادخل بإيميل تاني'}</button>
        </div>
      </form>
    )
  }

  if (signedInAs && status !== 'connecting') {
    // signed in, but can't enter (not invited / no matching person)
    return (
      <div className="card stack" style={{ gap: 12 }}>
        <h2>{'داخل بـ '}<span dir="ltr" className="num">{signedInAs}</span></h2>
        {syncError && <p style={{ margin: 0, color: 'var(--rose)' }}>{syncError}</p>}
        <div className="row wrap">
          <button className="btn primary" onClick={() => connect()}><Icon name="refresh" size={18} />{' جرب تاني'}</button>
          <button className="btn ghost" onClick={() => signOut()}><Icon name="logout" size={18} />{' ادخل بإيميل تاني'}</button>
        </div>
      </div>
    )
  }

  return (
    <form
      className="card stack"
      style={{ gap: 14 }}
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true); setError(undefined)
        if (mode === 'forgot') {
          const err = await forgotPassword(email)
          setError(err); setSent(!err); setBusy(false)
          return
        }
        const r = await signIn(email, password, mode)
        if (r.ok) await connect()
        else setError(r.error)
        setBusy(false)
      }}
    >
      <div className="seg" role="tablist" style={{ alignSelf: 'flex-start' }}>
        <button type="button" className={mode === 'login' ? 'on' : ''} aria-selected={mode === 'login'} role="tab" onClick={() => setMode('login')}>دخول</button>
        <button type="button" className={mode === 'signup' ? 'on' : ''} aria-selected={mode === 'signup'} role="tab" onClick={() => setMode('signup')}>أول مرة</button>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {mode === 'login' ? 'ادخل بالإيميل والباسورد بتوعك.' : mode === 'signup' ? 'اكتب الإيميل اللي المدير ضافه لك، واختار باسورد. بعدها هنسألك على كود الدعوة اللي المدير بعتهولك.' : 'كلّم صاحب مدار يعملك باسورد جديد، وهتدخل بيه على طول. اللينك اللي تحت لصاحب مدار بس.'}
      </p>
      <label className="field"><span>الإيميل</span>
        <input className="input num" dir="ltr" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      {mode !== 'forgot' && <label className="field"><span>الباسورد{mode === 'signup' && ' (8 حروف أو أكتر)'}</span>
        <input className="input num" dir="ltr" type="password" minLength={mode === 'signup' ? 8 : 6} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>}
      {sent && mode === 'forgot' && <p role="status" style={{ margin: 0, color: 'var(--green)', fontSize: 14 }}>لو الإيميل ده ليه حساب، هيوصله اللينك خلال دقايق. بص في الـ Spam كمان.</p>}
      {(error || syncError) && <p style={{ margin: 0, color: 'var(--rose)', fontSize: 14 }}>{error || syncError}</p>}
      <button className="btn primary" disabled={busy || status === 'connecting'}>
        {busy || status === 'connecting' ? 'لحظة…' : mode === 'login' ? 'ادخل' : mode === 'signup' ? 'اعمل الحساب وادخل' : 'ابعت اللينك'}
      </button>
      {mode === 'login' && <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setMode('forgot'); setSent(false); setError(undefined) }}>نسيت الباسورد</button>}
    </form>
  )
}

/** Opened from the "forgot my password" email, or after signing in with a temporary password */
export function NewPassword() {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <div className="login-wrap">
      <form className="login-card card stack" style={{ gap: 14 }} onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(await setNewPassword(password)); setBusy(false) }}>
        <h1 style={{ fontSize: 24 }}>باسورد جديد</h1>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>اختار باسورد ليك انت بس، وهتدخل بيه من دلوقتي.</p>
        <label className="field"><span>اختار باسورد (8 حروف أو أكتر)</span>
          <input className="input num" dir="ltr" type="password" minLength={8} required autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p role="alert" style={{ margin: 0, color: 'var(--rose)', fontSize: 14 }}>{error}</p>}
        <div className="row wrap">
          <button className="btn primary" disabled={busy}>{busy ? 'لحظة…' : 'احفظ وادخل'}</button>
          <button type="button" className="btn ghost" onClick={() => signOut()}>إلغاء</button>
        </div>
      </form>
    </div>
  )
}

/** Owner's first connection to an empty workspace */
export function FirstUpload() {
  const me = useStore((s) => s.users.find((u) => u.id === s.currentUserId))
  const companies = useStore((s) => s.companies.length)
  const tasks = useStore((s) => s.tasks.length)
  const [name, setName] = useState(me?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const go = async (mode: 'local' | 'empty') => { setBusy(true); setError(await firstUpload(mode, name)); setBusy(false) }
  return (
    <div className="login-wrap">
      <div className="login-card stack" style={{ gap: 20 }}>
        <div className="row" style={{ gap: 14 }}>
          <span className="brand-mark" style={{ width: 54, height: 54, borderRadius: 18 }} aria-hidden="true" />
          <div>
            <h1 style={{ fontSize: 26 }}>أهلاً، مدار بقى أونلاين</h1>
            <div className="soft">السيرفر لسه فاضي. نبدأ بإيه؟</div>
          </div>
        </div>
        <label className="field"><span>اسمك</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button className="user-pick" disabled={busy} onClick={() => go('local')}>
          <Icon name="upload" />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600 }}>ارفع اللي على الجهاز ده</div>
            <div className="muted" style={{ fontSize: 12 }}><span className="num">{companies}</span> شركات و<span className="num">{tasks}</span> مهمة (لو دي بيانات التجربة هتترفع زي ما هي)</div>
          </div>
        </button>
        <button className="user-pick" disabled={busy} onClick={() => go('empty')}>
          <Icon name="sparkle" />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600 }}>ابدأ على نضافة</div>
            <div className="muted" style={{ fontSize: 12 }}>من غير أمثلة، وتضيف شركاتك وفريقك بنفسك</div>
          </div>
        </button>
        {error && <p role="alert" style={{ margin: 0, color: 'var(--rose)', fontSize: 14 }}>{error}</p>}
        <button className="btn ghost" onClick={() => signOut()}><Icon name="logout" size={18} />{' مش دلوقتي، اخرج'}</button>
      </div>
    </div>
  )
}

/** Settings card: status, sync now, and (if not built in) the server keys */
export function SyncCard() {
  const st = useSync()
  const toast = useUI((s) => s.toast)
  const cfg = getSyncConfig()
  const [url, setUrl] = useState(cfg?.url ?? '')
  const [key, setKey] = useState(cfg?.key ?? '')

  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="row"><Icon name="refresh" /><h2 style={{ flex: 1 }}>المزامنة أونلاين</h2><SyncDot withLabel /></div>
      {cfg ? (
        <>
          <p className="soft" style={{ margin: 0, fontSize: 14 }}>
            كل تعديل بيتحفظ على السيرفر ويظهر على كل الأجهزة والفريق على طول. لو النت فصل بتكمل عادي، وأول ما يرجع بنرفع.
          </p>
          {st.email && <div className="row" style={{ fontSize: 14 }}><span className="muted">داخل بـ</span><span dir="ltr" className="num">{st.email}</span>{isOwnerRole(st.role) ? <span className="pill" style={{ background: 'rgba(139,76,168,.12)', color: 'var(--cyan-2)' }}>صاحب مدار</span> : null}</div>}
          {st.pending > 0 && <div className="muted" style={{ fontSize: 13 }}>مستني يترفع: <span className="num">{st.pending}</span></div>}
          {st.lastSync && <div className="muted" style={{ fontSize: 13 }}>آخر مزامنة: <span className="num">{new Date(st.lastSync).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })}</span></div>}
          {st.error && st.status === 'error' && <p style={{ margin: 0, color: 'var(--rose)', fontSize: 14 }}>{st.error}</p>}
          <div className="row wrap">
            <button className="btn" onClick={async () => { const ok = await syncNow(); toast(ok ? { title: 'اتزامن', tone: 'ok' } : { title: 'لسه متزامنش', body: useSync.getState().error ?? 'هنحاول تاني لوحدنا أول ما النت يبقى كويس', tone: 'warn' }) }}><Icon name="refresh" size={18} />{' زامن دلوقتي'}</button>
            {!builtInConfig && (
              <button className="btn ghost" onClick={async () => (await ask('نقفل المزامنة على الجهاز ده؟ البيانات هتتشال من عليه وتفضل على السيرفر.')) && (await logoutEverywhere(), useSync.getState().status === 'signed-out' && (setSyncConfig(null), useSync.setState({ status: 'off' })))}>اقفل المزامنة هنا</button>
            )}
          </div>
        </>
      ) : (
        <form
          className="stack"
          style={{ gap: 12 }}
          onSubmit={async (e) => {
            e.preventDefault()
            setSyncConfig({ url: url.trim().replace(/\/+$/, ''), key: key.trim() })
            useSync.setState({ status: 'signed-out', error: undefined })
            useStore.getState().logout()
          }}
        >
          <p className="soft" style={{ margin: 0, fontSize: 14 }}>
            دلوقتي البيانات على الجهاز ده بس. حط بيانات مشروع Supabase عشان تتزامن بين اللابتوب والموبايل والفريق.
          </p>
          <label className="field"><span>Project URL</span><input className="input num" dir="ltr" required placeholder="https://xxxx.supabase.co" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
          <label className="field"><span>anon public key</span><input className="input num" dir="ltr" required value={key} onChange={(e) => setKey(e.target.value)} /></label>
          <div className="row"><button className="btn primary" disabled={!/^https:\/\//.test(url.trim()) || key.trim().length < 20}>شغّل المزامنة</button></div>
        </form>
      )}
    </div>
  )
}
