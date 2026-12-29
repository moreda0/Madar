import { useEffect } from 'react'
import { create } from 'zustand'
import { DOWNLOAD_SIZE, download, isDownloaded, removeDownload } from '../listen/files'
import { canRun } from '../lib/listen'
import { ask } from '../lib/store'
import { Icon } from './Icon'

/** Outside the page, so closing the drawer doesn't stop the download */
export const useListen = create<{ state: 'checking' | 'cannot' | 'absent' | 'loading' | 'ready'; share: number; failed: boolean }>(() => ({ state: 'checking', share: 0, failed: false }))

async function check() {
  if (useListen.getState().state === 'loading') return
  if (!canRun()) return useListen.setState({ state: 'cannot' })
  useListen.setState({ state: await isDownloaded().catch(() => false) ? 'ready' : 'absent' })
}

async function get() {
  useListen.setState({ state: 'loading', share: 0, failed: false })
  try { await download((share) => useListen.setState({ share })); useListen.setState({ state: 'ready' }) }
  catch (e) { console.error('listen download', e); useListen.setState({ state: 'absent', failed: true }) }
}

/** Offers the download that lets this computer write Egyptian speech down by itself; a phone gets nothing */
export function ListenCard({ busy }: { busy: boolean }) {
  const { state, share, failed } = useListen()
  useEffect(() => { check() }, [])
  if (state === 'checking' || state === 'cannot') return null
  if (state === 'ready')
    return (
      <div className="row wrap muted" style={{ fontSize: 13, gap: 8 }}>
        <Icon name="check" size={16} /> <span>فاهم المصري شغال على الكمبيوتر ده</span>
        <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await ask('نشيله من الكمبيوتر ده؟ الصوت هيرجع يتحوّل لكلام أونلاين.')) { await removeDownload(); check() } }}>شيله</button>
      </div>
    )
  return (
    <div className="card stack" style={{ gap: 8, fontSize: 14 }}>
      <b>خلّي مدار يفهم المصري أحسن</b>
      <span className="soft">نزّل فاهم المصري على الكمبيوتر ده مرة واحدة (حوالي {Math.round(DOWNLOAD_SIZE / 1e6)} ميجا). بعدها الصوت بيتحوّل لكلام هنا، ومش بيخرج من الكمبيوتر.</span>
      {failed && <span role="alert">التنزيل وقف. دوس تاني وهيكمّل من مكانه.</span>}
      <button className="btn primary sm" style={{ alignSelf: 'flex-start' }} disabled={state === 'loading'} onClick={get}>
        {state === 'loading' ? <span role="status">بينزل… {Math.floor(share * 100)}%</span> : failed ? 'كمّل التنزيل' : 'نزّله'}
      </button>
    </div>
  )
}
