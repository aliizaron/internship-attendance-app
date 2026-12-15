import { Suspense, lazy, useEffect } from 'react'
import { StoreProvider, useStore } from './data/store.jsx'
import { useRoute, navigate } from './router.jsx'
import { Toast } from './components/ui.jsx'
import { Icon } from './components/icons.jsx'

import { Login, Verify } from './screens/auth/Login.jsx'
import { Days } from './screens/onboarding/Days.jsx'
import { Welcome } from './screens/onboarding/Welcome.jsx'
import { Home } from './screens/Home.jsx'
import { Result } from './screens/Result.jsx'
import { History } from './screens/History.jsx'
import { Requests } from './screens/Requests.jsx'
import { Profile } from './screens/Profile.jsx'
import { Logbook } from './screens/Logbook.jsx'
import { Events } from './screens/Events.jsx'
import { JoinEvent } from './screens/JoinEvent.jsx'
import { VerifyCert } from './screens/VerifyCert.jsx'
import { Roster } from './screens/supervisor/Roster.jsx'
import { Exceptions } from './screens/supervisor/Exceptions.jsx'
import { Reports } from './screens/supervisor/Reports.jsx'
import { DisplayHealth } from './screens/supervisor/DisplayHealth.jsx'
import { Person } from './screens/supervisor/Person.jsx'
import { Analytics } from './screens/supervisor/Analytics.jsx'
import { LogbookReview } from './screens/supervisor/LogbookReview.jsx'
import { EventsManager } from './screens/supervisor/EventsManager.jsx'
import { AdminDashboard } from './screens/admin/AdminDashboard.jsx'

const Scanner = lazy(() => import('./screens/Scanner.jsx').then((m) => ({ default: m.Scanner })))
const Kiosk = lazy(() => import('./screens/Kiosk.jsx').then((m) => ({ default: m.Kiosk })))

const INTERNEE_ROUTES = ['/', '/home', '/logbook', '/events', '/join', '/requests', '/history', '/schedule', '/profile', '/scan', '/result', '/days', '/welcome']
const PUBLIC = ['/login', '/verify', '/kiosk', '/verify-cert']
const PENDING_JOIN_KEY = 'ias-pending-join'

function RouteFallback() {
  return (
    <div className="phone">
      <div className="phone__body empty" style={{ paddingTop: 120 }}>
        <div className="empty__title">Loading…</div>
      </div>
    </div>
  )
}

function isPublicPath(path) {
  return PUBLIC.some((p) => path === p || path.startsWith(p + '/'))
}

function Screens() {
  const rawPath = useRoute()
  const path = rawPath.split('?')[0]
  const { authed, loading, profile } = useStore()
  const role = profile?.role || 'internee'

  const isInternee = role === 'internee'
  const isSupervisorOnly = role === 'supervisor'
  const isAdminRole = ['super_admin', 'campus_admin', 'programme_admin', 'admin', 'auditor'].includes(role)

  useEffect(() => {
    if (loading) return
    const isJoinPath = path === '/join' || path.startsWith('/join/')
    if (!authed) {
      if (isJoinPath) {
        try {
          sessionStorage.setItem(PENDING_JOIN_KEY, rawPath)
        } catch {
          /* ignore storage errors */
        }
      }
      if (!isPublicPath(path)) {
        navigate('/login')
      }
      return
    }

    try {
      const pendingJoin = sessionStorage.getItem(PENDING_JOIN_KEY)
      if (pendingJoin && pendingJoin.startsWith('/join')) {
        sessionStorage.removeItem(PENDING_JOIN_KEY)
        if (rawPath !== pendingJoin) {
          navigate(pendingJoin)
          return
        }
      }
    } catch {
      /* ignore storage errors */
    }

    if (isJoinPath) return

    // Strict 1-role = 1-portal route isolation
    if (isPublicPath(path)) return
    if (isInternee) {
      if (!INTERNEE_ROUTES.some((p) => path === p || path.startsWith(p + '/'))) navigate('/home')
    } else if (isSupervisorOnly) {
      if (!(path === '/supervisor' || path.startsWith('/supervisor/'))) navigate('/supervisor/roster')
      else if (path === '/supervisor') navigate('/supervisor/roster')
    } else if (isAdminRole) {
      if (!(path === '/admin' || path.startsWith('/admin/'))) navigate('/admin')
    }
  }, [path, rawPath, authed, loading, isInternee, isSupervisorOnly, isAdminRole])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [rawPath])

  if (path === '/kiosk') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <Kiosk />
      </Suspense>
    )
  }
  if (path === '/verify-cert' || path.startsWith('/verify-cert/')) {
    return <VerifyCert code={path.split('/')[2] || ''} />
  }
  if (path === '/login') return <Login />
  if (path === '/verify') return <Verify />

  if (!authed) return <Login />

  if (path === '/join' || path.startsWith('/join/')) {
    const joinCode = path.startsWith('/join/')
      ? decodeURIComponent(path.slice('/join/'.length).split('/')[0] || '')
      : ''
    return <JoinEvent code={joinCode} rawPath={rawPath} />
  }

  if (path === '/home' || path === '/') {
    if (isAdminRole) return <AdminDashboard />
    if (isSupervisorOnly) return <Roster />
    return <Home />
  }

  if (isInternee) {
    if (path === '/days') return <Days mode="onboarding" />
    if (path === '/welcome') return <Welcome />
    if (path === '/scan') {
      return (
        <Suspense fallback={<RouteFallback />}>
          <Scanner mode="in" />
        </Suspense>
      )
    }
    if (path === '/scan/out') {
      return (
        <Suspense fallback={<RouteFallback />}>
          <Scanner mode="out" />
        </Suspense>
      )
    }
    if (path.startsWith('/result/')) return <Result kind={path.split('/')[2]} />
    if (path === '/history') return <History />
    if (path === '/schedule') return <Days mode="schedule" />
    if (path === '/logbook') return <Logbook />
    if (path === '/events') return <Events />
    if (path === '/requests') return <Requests />
    if (path === '/profile') return <Profile />
  }

  if (isSupervisorOnly) {
    if (path === '/supervisor/roster') return <Roster />
    if (path === '/supervisor/events') return <EventsManager />
    if (path === '/supervisor/exceptions') return <Exceptions />
    if (path === '/supervisor/analytics') return <Analytics />
    if (path === '/supervisor/logbooks') return <LogbookReview />
    if (path === '/supervisor/reports') return <Reports />
    if (path === '/supervisor/display') return <DisplayHealth />
    if (path.startsWith('/supervisor/person/')) {
      return <Person id={path.split('/')[3]} />
    }
  }

  if (isAdminRole && (path === '/admin' || path.startsWith('/admin/'))) {
    return <AdminDashboard />
  }

  const defaultHome = isAdminRole ? '/admin' : isSupervisorOnly ? '/supervisor/roster' : '/home'

  return (
    <div className="phone">
      <div className="phone__body empty" style={{ paddingTop: 120 }}>
        <Icon name="alert" size={32} />
        <div className="empty__title">This page doesn't exist</div>
        <div className="empty__body">There is no screen at this address.</div>
        <button className="btn btn--primary mt-16" onClick={() => navigate(defaultHome)}>
          Go home
        </button>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <StoreProvider>
      <div className="app" style={{ paddingTop: 0 }}>
        <Screens />
        <Toast />
      </div>
    </StoreProvider>
  )
}
