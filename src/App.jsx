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

const PUBLIC = ['/login', '/verify', '/kiosk', '/verify-cert']

function RouteFallback() {
  return (
    <div className="phone">
      <div className="phone__body empty" style={{ paddingTop: 120 }}>
        <div className="empty__title">Loading…</div>
      </div>
    </div>
  )
}

function DemoBar() {
  const { clock, setClock, resetAll, authed, profile, switchRole } = useStore()
  const rawPath = useRoute()
  const path = rawPath.split('?')[0]

  const isSupervisor = path.startsWith('/supervisor')
  const isAdmin = path.startsWith('/admin')
  const isAuditor = isAdmin && profile?.role === 'auditor'
  const isKiosk = path.startsWith('/kiosk')

  async function jumpRole(role, target) {
    if (authed && typeof switchRole === 'function') {
      try {
        await switchRole(role)
      } catch {
        // fallback to direct navigation
      }
    }
    navigate(target)
  }

  return (
    <div className="demo-bar">
      <span className="demo-bar__tag">Demo</span>
      <button
        className={'demo-bar__link' + (!isSupervisor && !isAdmin && !isKiosk ? ' is-active' : '')}
        onClick={() => jumpRole('internee', '/home')}
      >
        Attendee
      </button>
      <button
        className={'demo-bar__link' + (isSupervisor ? ' is-active' : '')}
        onClick={() => jumpRole('supervisor', '/supervisor/roster')}
      >
        Organizer
      </button>
      <button
        className={'demo-bar__link' + (isAdmin && !isAuditor ? ' is-active' : '')}
        onClick={() => jumpRole('programme_admin', '/admin')}
      >
        Admin
      </button>
      <button
        className={'demo-bar__link' + (isAuditor ? ' is-active' : '')}
        onClick={() => jumpRole('auditor', '/admin')}
      >
        Auditor
      </button>
      <button
        className={'demo-bar__link' + (isKiosk ? ' is-active' : '')}
        onClick={() => navigate('/kiosk')}
      >
        Kiosk
      </button>
      <span className="demo-bar__sep" />
      <span style={{ color: '#70909a' }}>Time</span>
      <div className="demo-bar__clock">
        {[
          ['early', '07:12'],
          ['morning', '08:12'],
          ['evening', '16:42'],
        ].map(([key, label]) => (
          <button
            key={key}
            className={clock === key ? 'is-active' : ''}
            onClick={() => setClock(key)}
            title={key === 'early' ? 'Before the window' : key === 'morning' ? 'Window open' : 'Check-out time'}
          >
            {label}
          </button>
        ))}
      </div>
      <span className="demo-bar__spacer" />
      <button className="demo-bar__reset" onClick={resetAll} title="Clear demo state">
        Reset
      </button>
    </div>
  )
}

function Screens() {
  const rawPath = useRoute()
  const path = rawPath.split('?')[0]
  const { authed, loading, profile } = useStore()
  const role = profile?.role || 'internee'

  const isInternee = role === 'internee'
  const isSupervisorOnly = role === 'supervisor'
  const isAuditor = role === 'auditor'
  const isAdminRole = ['campus_admin', 'programme_admin', 'admin', 'auditor'].includes(role)

  useEffect(() => {
    if (loading) return
    if (!authed && !PUBLIC.some((p) => path === p || path.startsWith(p + '/'))) {
      navigate('/login')
      return
    }
    if (!authed) return
    // Strict per-role route isolation — keep each role strictly inside what they can access
    if (isInternee && (path.startsWith('/supervisor') || path.startsWith('/admin'))) {
      navigate('/home')
    } else if (isSupervisorOnly && path.startsWith('/admin')) {
      navigate('/supervisor/roster')
    } else if (isAuditor && !path.startsWith('/admin') && !path.startsWith('/supervisor') && !PUBLIC.some((p) => path === p || path.startsWith(p + '/'))) {
      navigate('/admin')
    }
  }, [path, authed, loading, isInternee, isSupervisorOnly, isAuditor])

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

  if (path === '/days') return <Days mode="onboarding" />
  if (path === '/welcome') return <Welcome />
  if (path === '/home' || path === '/') {
    if (isAuditor) return <AdminDashboard />
    if (isSupervisorOnly) return <Roster />
    return <Home />
  }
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

  if (!isInternee) {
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

  return (
    <div className="phone">
      <div className="phone__body empty" style={{ paddingTop: 120 }}>
        <Icon name="alert" size={32} />
        <div className="empty__title">This page doesn't exist</div>
        <div className="empty__body">There is no screen at this address.</div>
        <button className="btn btn--primary mt-16" onClick={() => navigate('/home')}>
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
        <DemoBar />
        <div style={{ paddingTop: 34 }}>
          <Screens />
        </div>
        <Toast />
      </div>
    </StoreProvider>
  )
}
