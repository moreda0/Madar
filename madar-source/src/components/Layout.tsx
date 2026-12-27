import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useStore, useUI } from '../lib/store'
import { useMe, useMyCompanies } from '../lib/access'
import { Avatar, CompanyChips, ConfirmDialog, Overlay, Toasts, useUnreadCount } from './ui'
import { SyncDot, logoutEverywhere, syncOn } from './Sync'
import { Icon } from './Icon'
import { PostBanner, PostReader } from './Post'
import { TaskDrawer } from './TaskDrawer'
import { MyProfile } from './MyProfile'
import { NewTaskModal } from './TaskForm'
import { TemplatesModal } from './Templates'
import { useReminderEngine } from '../lib/reminders'
import { enablePush } from '../lib/push'
import { useStorageProblem } from '../lib/storage'
import { useIsOwner, useSync } from '../lib/sync'
import { roleLabel } from '../lib/utils'

const VoiceTasks = lazy(() => import('./VoiceTasks'))

const NAV = [
  { to: '/', label: 'اليوم', icon: 'today', end: true },
  { to: '/assistant', label: 'مساعد مدار', icon: 'sparkle' },
  { to: '/tasks', label: 'المهام', icon: 'tasks' },
  { to: '/announcements', label: 'الإعلانات', icon: 'megaphone' },
  { to: '/meetings', label: 'الاجتماعات', short: 'اجتماعات', icon: 'mic' },
  { to: '/attendance', label: 'الحضور', icon: 'pin' },
  { to: '/performance', label: 'الأداء', icon: 'chart' },
  { to: '/notifications', label: 'التنبيهات', icon: 'bell' },
  { to: '/org', label: 'الهيكل التنظيمي', short: 'الهيكل', icon: 'org' },
  { to: '/settings', label: 'الإعدادات', icon: 'settings' },
]

/** the phone's bottom bar; the rest is under "المزيد" */
const TABS = ['/', '/tasks', '/attendance', '/notifications']

const TITLES: Record<string, string> = {
  '/': 'اليوم',
  '/assistant': 'مساعد مدار',
  '/tasks': 'المهام',
  '/announcements': 'الإعلانات',
  '/meetings': 'الاجتماعات',
  '/attendance': 'الحضور والانصراف',
  '/notifications': 'التنبيهات',
  '/performance': 'الأداء والتقييم',
  '/org': 'الهيكل التنظيمي',
  '/settings': 'الإعدادات',
}

export function Layout() {
  useReminderEngine()
  const me = useMe()
  const companies = useMyCompanies()
  const memberships = useStore((s) => s.memberships)
  const unread = useUnreadCount()
  const openNewTask = useUI((s) => s.openNewTask)
  const openTaskId = useUI((s) => s.openTaskId)
  const voice = useUI((s) => s.voice)
  const loc = useLocation()
  const nav = useNavigate()
  // #/tasks?t=<id> (the link inside WhatsApp messages) opens that task
  // once signed in, keep this device's closed-app notifications registered (never prompts)
  const signedIn = useSync((s) => s.status === 'synced' || s.status === 'saving')
  useEffect(() => { if (signedIn) enablePush(true) }, [signedIn])
  useEffect(() => {
    if (!me?.id) return
    useStore.getState().pruneAlerts(me.id)
    if (!syncOn()) useStore.getState().applyDuePromotions(me.id) // online, the server does it
  }, [me?.id])
  const linkedTask = new URLSearchParams(loc.search).get('t')
  useEffect(() => {
    if (!linkedTask) return
    useUI.getState().openTask(linkedTask)
    nav(loc.pathname, { replace: true })
  }, [linkedTask, loc.pathname, nav])
  const [more, setMore] = useState(false)
  const [profile, setProfile] = useState(false)
  const saveFailed = useStorageProblem((s) => s.failed)
  const isOwner = useIsOwner()
  const links = NAV.filter((n) => isOwner || n.to !== '/settings')
  const moreLinks = links.filter((n) => !TABS.includes(n.to))
  const myRoles = memberships.filter((m) => m.userId === me?.id)
  const topRole = myRoles.some((m) => m.role === 'admin') ? 'admin' : myRoles.some((m) => m.role === 'manager') ? 'manager' : myRoles.some((m) => m.role === 'viewer') ? 'viewer' : 'employee'

  const who = (
    <>
      <Avatar user={me} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{me?.name}</div>
        <div className="muted row" style={{ fontSize: 12, gap: 8 }}>{roleLabel(topRole, me)}<SyncDot /></div>
      </div>
    </>
  )

  return (
    <div className="app">
      <aside className="sidebar" aria-label="القائمة">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">مدار</span>
        </div>
        {links.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            <Icon name={n.icon} />
            {n.label}
            {n.to === '/notifications' && unread > 0 && <span className="badge">{unread}</span>}
          </NavLink>
        ))}
        {companies.length > 0 && <div className="sidebar-section">شركاتي</div>}
        {companies.map((c) => (
          <button
            key={c.id}
            className="nav-link"
            style={{ background: 'none', border: 0, cursor: 'pointer', textAlign: 'start', width: '100%' }}
            onClick={() => useUI.getState().setCompanyFilter(c.id)}
          >
            <span className="cdot" style={{ background: c.color, boxShadow: `0 0 8px ${c.color}`, width: 10, height: 10 }} />
            {c.name}
          </button>
        ))}
        <div className="sidebar-foot">
          <div className="row" style={{ padding: '10px 8px', borderTop: '1px solid var(--line)' }}>
            {isOwner ? who : (
              <button className="row" style={{ flex: 1, minWidth: 0, background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', textAlign: 'start', cursor: 'pointer' }} onClick={() => setProfile(true)} title="ملفي" aria-haspopup="dialog">{who}</button>
            )}
            <button className="btn ghost icon sm" onClick={logoutEverywhere} aria-label="تسجيل خروج" title="تسجيل خروج"><Icon name="logout" size={18} /></button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1 style={{ fontSize: 20, whiteSpace: 'nowrap' }} className="topbar-title">{TITLES[loc.pathname] ?? 'مدار'}</h1>
          <div className="topbar-chips">
            <CompanyChips />
          </div>
          {loc.pathname !== '/assistant' && (
            <NavLink to="/assistant" className="mobile-only ai-orb sm" aria-label="مساعد مدار" title="مساعد مدار">
              <Icon name="sparkle" size={18} />
            </NavLink>
          )}
          {isOwner ? (
            <NavLink to="/settings" className="mobile-only row" style={{ gap: 6 }} aria-label="الإعدادات والحساب">
              <SyncDot />
              <Avatar user={me} size="sm" />
            </NavLink>
          ) : (
            <button className="mobile-only row" style={{ gap: 6, background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => setProfile(true)} aria-label="ملفي" aria-haspopup="dialog">
              <SyncDot />
              <Avatar user={me} size="sm" />
            </button>
          )}
        </header>
        <main className={`content ${loc.pathname === '/' || loc.pathname === '/tasks' ? 'with-fab' : ''}`}>
          {saveFailed && (
            <div className="card row" role="alert" style={{ borderColor: 'var(--rose)', marginBottom: 16 }}>
              <Icon name="alert" style={{ color: 'var(--rose)' }} />
              <span>الجهاز مش راضي يحفظ البيانات (المساحة خلصانة أو المتصفح في وضع خاص). فضّي مساحة قبل ما تقفل مدار، عشان مفيش حاجة تضيع.</span>
            </div>
          )}
          <PostBanner />
          <Suspense fallback={null}><Outlet /></Suspense>
        </main>
      </div>

      {(loc.pathname === '/' || loc.pathname === '/tasks') && <button className="fab" onClick={() => openNewTask()} aria-label="مهمة جديدة" title="مهمة جديدة">
        <Icon name="plus" size={26} stroke={2.4} />
      </button>}

      <nav className="bottom-nav" aria-label="التنقل">
        {NAV.filter((n) => TABS.includes(n.to)).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <Icon name={n.icon} size={22} />
            {n.short ?? n.label}
            {n.to === '/notifications' && unread > 0 && <span className="dot" />}
          </NavLink>
        ))}
        <button className={moreLinks.some((n) => n.to === loc.pathname) ? 'active' : ''} onClick={() => setMore(true)} aria-haspopup="dialog">
          <Icon name="list" size={22} />
          المزيد
        </button>
      </nav>
      {more && (
        <Overlay onClose={() => setMore(false)} label="المزيد">
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            {moreLinks.map((n) => (
              <NavLink key={n.to} to={n.to} className="card row" style={{ color: 'inherit', gap: 10, padding: 16 }} onClick={() => setMore(false)}>
                <Icon name={n.icon} />{n.label}
              </NavLink>
            ))}
            {!isOwner && (
              <button className="card row" style={{ color: 'inherit', font: 'inherit', gap: 10, padding: 16, cursor: 'pointer' }} onClick={() => { setMore(false); setProfile(true) }}>
                <Icon name="user" />ملفي
              </button>
            )}
          </div>
          <button className="btn ghost" style={{ marginTop: 14 }} onClick={() => { setMore(false); logoutEverywhere() }}><Icon name="logout" size={18} /> خروج</button>
        </Overlay>
      )}

      {profile && me && <MyProfile role={roleLabel(topRole, me)} onClose={() => setProfile(false)} />}

      <PostReader />
      <TaskDrawer key={openTaskId ?? 'none'} />
      <NewTaskModal />
      <TemplatesModal />
      {voice && <Suspense fallback={null}><VoiceTasks onClose={() => useUI.getState().openVoice(false)} /></Suspense>}
      <ConfirmDialog />
      <Toasts />
    </div>
  )
}
