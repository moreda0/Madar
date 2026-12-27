import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useStore, useUI } from '../lib/store'
import { useCompanyMap } from '../lib/access'
import { useIsOwner } from '../lib/sync'
import type { NotificationKind } from '../lib/types'
import { fmtShortDate, fmtTime, isToday, ink } from '../lib/utils'
import { Empty } from '../components/ui'
import { Icon } from '../components/Icon'
import { PushCard } from '../components/PushCard'
import { syncOn } from '../components/Sync'

const KIND: Record<NotificationKind, { icon: string; color: string; label: string }> = {
  assigned: { icon: 'user', color: '#8B4CA8', label: 'تكليف' },
  reminder: { icon: 'clock', color: '#B45309', label: 'تذكير' },
  overdue: { icon: 'alert', color: '#C0397A', label: 'تنبيه تأخير' },
  comment: { icon: 'comment', color: '#B5579A', label: 'تعليق' },
  status: { icon: 'check', color: '#15803D', label: 'تحديث' },
  attendance: { icon: 'pin', color: '#733A8F', label: 'حضور' },
  performance: { icon: 'chart', color: '#B45309', label: 'الأداء' },
  meeting: { icon: 'mic', color: '#B5579A', label: 'اجتماع' },
  system: { icon: 'sparkle', color: '#8E3F79', label: 'النظام' },
}

const POST = { icon: 'megaphone', color: '#8B4CA8', label: 'إعلان' }

export function Notifications() {
  const me = useStore((s) => s.currentUserId)!
  const isOwner = useIsOwner()
  const waReady = useStore((s) => { const u = s.users.find((x) => x.id === s.currentUserId); return !!u?.phone && u.waOptIn !== false })
  const all = useStore((s) => s.notifications)
  const markRead = useStore((s) => s.markRead)
  const markAllRead = useStore((s) => s.markAllRead)
  const clearRead = useStore((s) => s.clearRead)
  const openTask = useUI((s) => s.openTask)
  const openPost = useUI((s) => s.openPost)
  const filter = useUI((s) => s.companyFilter)
  const companies = useCompanyMap()
  const [onlyUnread, setOnlyUnread] = useState(false)

  const list = all
    .filter((n) => n.userId === me && (filter === 'all' || n.companyId === filter) && (!onlyUnread || !n.read))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at))
  const today = list.filter((n) => isToday(n.at))
  const earlier = list.filter((n) => !isToday(n.at))

  return (
    <div className="stack" style={{ gap: 18, maxWidth: 820 }}>
      <div className="page-head">
        <div className="seg" role="group" aria-label="فلتر">
          <button className={!onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(false)}>الكل</button>
          <button className={onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(true)}>اللي ما اتقراش</button>
        </div>
        <span className="spacer" />
        <button className="btn sm" onClick={() => markAllRead(me)}><Icon name="check" size={16} />{' علّم الكل مقروء'}</button>
        <button className="btn ghost sm" onClick={() => clearRead(me)}>امسح المقروء</button>
      </div>

      <PushCard />

      {list.length === 0 && <div className="card"><Empty icon="bell" title={onlyUnread ? 'قريت كل حاجة' : 'مفيش تنبيهات'} /></div>}
      {[{ t: 'النهارده', items: today }, { t: 'قبل كده', items: earlier }].map((g) =>
        g.items.length ? (
          <section key={g.t} className="stack">
            <h3 className="muted">{g.t}</h3>
            {g.items.map((n) => {
              const k = n.postId ? POST : KIND[n.kind]
              const c = n.companyId ? companies[n.companyId] : undefined
              return (
                <button
                  key={n.id}
                  className="task-row"
                  style={{ alignItems: 'flex-start', background: n.read ? '#FFFFFF' : 'var(--panel-2)' }}
                  onClick={() => {
                    markRead(n.id)
                    if (n.taskId) openTask(n.taskId)
                    if (n.postId) openPost(n.postId)
                  }}
                >
                  <span style={{ width: 40, height: 40, borderRadius: 13, display: 'grid', placeItems: 'center', background: `${k.color}22`, color: k.color, flex: 'none' }}>
                    <Icon name={k.icon} size={19} />
                  </span>
                  <span className="body">
                    <span style={{ fontWeight: n.read ? 400 : 600, fontSize: 14.5 }}>{n.title}</span>
                    <span className="soft" style={{ fontSize: 13, whiteSpace: 'pre-line' }}>{n.body}</span>
                    <span className="meta">
                      <span style={{ color: k.color }}>{k.label}</span>
                      {c && <span style={{ color: ink(c.color) }}>{c.short}</span>}
                      <span className="num">{isToday(n.at) ? fmtTime(n.at) : `${fmtShortDate(n.at)} · ${fmtTime(n.at)}`}</span>
                    </span>
                  </span>
                  {!n.read && <span className="dot" style={{ marginTop: 8 }} />}
                </button>
              )
            })}
          </section>
        ) : null,
      )}

      {isOwner && syncOn() && !waReady && (
        <Link to="/settings" className="card row wrap" style={{ gap: 14, color: 'inherit' }}>
          <Icon name="whatsapp" size={28} style={{ color: 'var(--green)' }} />
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontWeight: 600 }}>التنبيهات على واتساب</div>
            <div className="soft" style={{ fontSize: 13 }}>اكتب رقمك وفعّلها من الإعدادات، والتنبيه يوصلك بأزرار، وردك هناك يحدّث المهمة هنا.</div>
          </div>
          <Icon name="chevron" size={18} className="muted" />
        </Link>
      )}
    </div>
  )
}
