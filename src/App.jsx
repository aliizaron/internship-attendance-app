import { useEffect } from 'react'
import { StoreProvider, useStore } from './data/store.jsx'
import { useRoute, navigate } from './router.jsx'
import { Toast } from './components/ui.jsx'
import { Icon } from './components/icons.jsx'

import { Login, Verify } from './screens/auth/Login.jsx'
import { Days } from './screens/onboarding/Days.jsx'
import { Welcome } from './screens/onboarding/Welcome.jsx'
import { Home } from './screens/Home.jsx'
import { Scanner } from './screens/Scanner.jsx'
import { Result } from './screens/Result.jsx'
import { History } from './screens/History.jsx'
import { Requests } from './screens/Requests.jsx'
import { Profile } from './screens/Profile.jsx'
import { Kiosk } from './screens/Kiosk.jsx'
import { Roster } from './screens/supervisor/Roster.jsx'
import { Exceptions } from './screens/supervisor/Exceptions.jsx'
import { Reports } from './screens/supervisor/Reports.jsx'
import { DisplayHealth } from './screens/supervisor/DisplayHealth.jsx'
import { Person } from './screens/supervisor/Person.jsx'

const PUBLIC = ['/login', '/verify', '/days', '/welcome', '/kiosk']

function DemoBar() {
  const { clock, setClock, resetAll } = useStore()
  const path = useRoute()

  const isSupervisor = path.startsWith('/supervisor')
  const isKiosk = path.startsWith('/kiosk')

  return (
    <div className="demo-bar">
      <span className="demo-bar__tag">Demo</span>
      <button
        className={'demo-bar__link' + (!isSupervisor && !isKiosk ? ' is-active' : '')}
        onClick={() => navigate('/home')}
      >
        Internee
      </button>
      <button
        className={'demo-bar__link' + (isSupervisor ? ' is-active' : '')}
        onClick={() => navigate('/supervisor/roster')}
      >
        Supervisor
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
  const path = useRoute()
  const { authed, onboarded } = useStore()

  useEffect(() => {
    if (!authed && !PUBLIC.some((p) => path === p || path.startsWith(p + '/'))) {
      navigate('/login')
    }
  }, [path, authed])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [path])

  if (path === '/kiosk') return <Kiosk />
  if (path === '/login') return <Login />
  if (path === '/verify') return <Verify />
  if (path === '/days') return <Days mode="onboarding" />
  if (path === '/welcome') return <Welcome />

  if (!authed) return <Login />

  if (path === '/home' || path === '/') return <Home />
  if (path === '/scan') return <Scanner mode="in" />
  if (path === '/scan/out') return <Scanner mode="out" />
  if (path.startsWith('/result/')) return <Result kind={path.split('/')[2]} />
  if (path === '/history') return <History />
  if (path === '/schedule') return <Days mode="schedule" />
  if (path === '/requests') return <Requests />
  if (path === '/profile') return <Profile />

  if (path === '/supervisor/roster') return <Roster />
  if (path === '/supervisor/exceptions') return <Exceptions />
  if (path === '/supervisor/reports') return <Reports />
  if (path === '/supervisor/display') return <DisplayHealth />
  if (path.startsWith('/supervisor/person/')) {
    return <Person id={path.split('/')[3]} />
  }

  return (
    <div className="phone">
      <div className="phone__body empty" style={{ paddingTop: 120 }}>
        <Icon name="alert" size={32} />
        <div className="empty__title">This page doesn't exist</div>
        <div className="empty__body">The demo has no screen at this address.</div>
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
