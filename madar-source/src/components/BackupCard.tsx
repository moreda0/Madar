import { downloadBackup, useIsOwner, useSync } from '../lib/sync'
import { useUI } from '../lib/store'
import { useMe } from '../lib/access'
import { Icon } from './Icon'

/** The nightly copies live on the server itself, so once a week the owner keeps one outside it */
export function BackupCard() {
  const me = useMe()!
  const owner = useIsOwner()
  const synced = useSync((s) => s.status === 'synced')
  const toast = useUI((s) => s.toast)
  if (!owner || !synced || (me.backupAt && Date.now() - new Date(me.backupAt).getTime() < 7 * 864e5)) return null
  return (
    <div className="card glow row wrap" style={{ gap: 14 }}>
      <Icon name="download" size={28} style={{ color: 'var(--cyan-2)' }} />
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontWeight: 600 }}>نزّل نسخة الأسبوع على جهازك</div>
        <div className="soft" style={{ fontSize: 13 }}>فيها بيانات الفريق كله، فاحفظها في مكان آمن ومتبعتهاش لحد.</div>
      </div>
      <button className="btn primary" onClick={() => { downloadBackup(); toast({ title: 'النسخة نزلت على جهازك', tone: 'ok' }) }}>نزّلها</button>
    </div>
  )
}
