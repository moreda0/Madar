import { lazy, type ReactNode } from 'react'
import { HashRouter, MemoryRouter, Navigate, Route, Routes } from 'react-router-dom'
import { useMe } from './lib/access'
import { Layout } from './components/Layout'
import { Login } from './pages/Login'
import { Today } from './pages/Today'
import { Tasks } from './pages/Tasks'
import { FirstUpload, NewPassword, syncOn } from './components/Sync'
import { ErrorBoundary } from './components/ErrorBoundary'
import { isBlocked, useIsOwner, useSync } from './lib/sync'

// the first two screens come with the app; the rest load when opened (and the service worker keeps them)
const Attendance = lazy(() => import('./pages/Attendance').then((m) => ({ default: m.Attendance })))
const Notifications = lazy(() => import('./pages/Notifications').then((m) => ({ default: m.Notifications })))
const Announcements = lazy(() => import('./pages/Announcements').then((m) => ({ default: m.Announcements })))
const Org = lazy(() => import('./pages/Org').then((m) => ({ default: m.Org })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))
const Performance = lazy(() => import('./pages/Performance').then((m) => ({ default: m.Performance })))
const Assistant = lazy(() => import('./pages/Assistant').then((m) => ({ default: m.Assistant })))
const Meetings = lazy(() => import('./pages/Meetings').then((m) => ({ default: m.Meetings })))

// The shareable single-file preview keeps routes in memory (its host owns the URL hash)
const Router = import.meta.env.VITE_SINGLEFILE ? MemoryRouter : HashRouter

/** Everyone but the owner is sent home, also from a direct link */
function OwnerOnly({ children }: { children: ReactNode }) {
  const isOwner = useIsOwner()
  const known = useSync((s) => !!s.role)
  if (isOwner) return children
  return known ? <Navigate to="/" replace /> : <p className="muted">لحظة، بنتأكد من الحساب…</p>
}

export default function App() {
  const me = useMe()
  const sync = useSync()
  if (syncOn() && sync.recovery) return <NewPassword />
  if (syncOn() && sync.needsFirstUpload) return <FirstUpload />
  if (!me || (syncOn() && (sync.status === 'signed-out' || isBlocked(sync.role)))) return <Login />
  return (
    <ErrorBoundary>
    <Router>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Today />} />
          <Route path="assistant" element={<Assistant />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="meetings" element={<Meetings />} />
          <Route path="attendance" element={<Attendance />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="announcements" element={<Announcements />} />
          <Route path="performance" element={<Performance />} />
          <Route path="org" element={<Org />} />
          <Route path="settings" element={<OwnerOnly><Settings /></OwnerOnly>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Router>
    </ErrorBoundary>
  )
}
