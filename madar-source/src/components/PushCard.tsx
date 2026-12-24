import { useEffect, useState } from 'react'
import { useUI } from '../lib/store'
import { enablePush, pushState, type PushState } from '../lib/push'
import { requestSystemNotifications } from '../lib/reminders'
import { Icon } from './Icon'

/** Without a server there is no push, only the browser's own permission */
async function currentState(): Promise<PushState> {
  const s = await pushState()
  if (s !== 'needs-sync') return s
  if (!('Notification' in window)) return 'unsupported'
  return Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'denied' : 'off'
}

/** Turns this device's notifications on; gone once they are. brief = only while one tap here can do it */
export function PushCard({ brief }: { brief?: boolean }) {
  const toast = useUI((s) => s.toast)
  const [state, setState] = useState<PushState | null>(null)
  useEffect(() => { currentState().then(setState) }, [])
  if (!state || state === 'on' || state === 'needs-sync' || (brief && state !== 'off')) return null

  const turnOn = async () => {
    if ((await pushState()) === 'needs-sync') await requestSystemNotifications()
    else await enablePush()
    const s = await currentState()
    setState(s)
    if (s === 'on') toast({ title: 'تمام، الإشعارات اتفعلت على الجهاز ده', tone: 'ok' })
    else toast({ title: 'مقدرناش نفعّلها', body: 'اسمح بالإشعارات لمدار وجرب تاني', tone: 'warn' })
  }

  return (
    <div className="card glow row wrap" style={{ gap: 14 }}>
      <Icon name="bell" size={28} style={{ color: 'var(--cyan-2)' }} />
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontWeight: 600 }}>{state === 'off' ? 'فعّل إشعارات الجهاز' : 'إشعارات الجهاز مش شغالة'}</div>
        <div className="soft" style={{ fontSize: 13 }}>
          {state === 'denied' ? 'الإشعارات مقفولة لمدار من إعدادات المتصفح أو الموبايل، افتحها من هناك'
            : state === 'needs-install' ? 'على الآيفون: ثبّت مدار على الشاشة الرئيسية الأول، وافتحه من هناك وارجع هنا'
            : state === 'unsupported' ? 'المتصفح ده مش بيدعمها، جرب Chrome'
            : 'المهام الجديدة والتذكيرات توصلك حتى لو مدار مقفول.'}
        </div>
      </div>
      {state === 'off' && <button className="btn primary" onClick={turnOn}>فعّل</button>}
    </div>
  )
}
