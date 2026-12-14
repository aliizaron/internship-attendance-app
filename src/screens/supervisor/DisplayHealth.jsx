import { PageHead } from '../../components/ui.jsx'
import { Icon } from '../../components/icons.jsx'
import { useStore } from '../../data/store.jsx'
import { SupervisorShell } from './Roster.jsx'
import { ADMIN_CAMPUSES } from '../../data/seed.js'

export function DisplayHealth() {
  const store = useStore()
  return (
    <SupervisorShell queueCount={store.queue.length}>
      <PageHead
        eyebrow="Displays"
        title="Display health"
        meta="Each attendance screen rotates its code every 60 seconds."
      />

      <div className="kpi-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <div className="card">
          <div className="row between">
            <span className="eyebrow">Lagos Main</span>
            <span className="badge badge--present">
              <Icon name="check" size={12} strokeWidth={2.4} />
              Online
            </span>
          </div>
          <div className="mono-sm muted mt-12">Last rotation 4 s ago</div>
          <div className="caption dim">Uptime 99.9% · today</div>
        </div>
        <div className="card">
          <div className="row between">
            <span className="eyebrow">Abuja Annex</span>
            <span className="badge badge--present">
              <Icon name="check" size={12} strokeWidth={2.4} />
              Online
            </span>
          </div>
          <div className="mono-sm muted mt-12">Last rotation 11 s ago</div>
          <div className="caption dim">Uptime 99.4% · today</div>
        </div>
        <div className="card" style={{ borderColor: 'var(--amber-500)' }}>
          <div className="row between">
            <span className="eyebrow">Ibadan Hub</span>
            <span className="badge badge--held">
              <Icon name="wifiOff" size={12} strokeWidth={2.2} />
              Offline
            </span>
          </div>
          <div className="mono-sm muted mt-12">Last seen 14:02</div>
          <div className="caption dim">Checked every 30 s · 3 checks missed</div>
        </div>
      </div>

      <div className="table-wrap mt-24">
        <table className="table">
          <thead>
            <tr>
              <th>Campus</th>
              <th>Display</th>
              <th className="num">Expected</th>
              <th className="num">Present</th>
              <th className="num">Late</th>
              <th className="num">Absent</th>
              <th>Last rotation</th>
            </tr>
          </thead>
          <tbody>
            {ADMIN_CAMPUSES.map((c) => (
              <tr key={c.name}>
                <td className="strong">{c.name}</td>
                <td>
                  <span className={`badge badge--${c.display === 'online' ? 'present' : 'held'}`}>
                    <Icon name={c.display === 'online' ? 'check' : 'wifiOff'} size={12} strokeWidth={2.2} />
                    {c.display === 'online' ? 'Online' : 'Offline'}
                  </span>
                </td>
                <td className="num">{c.expected}</td>
                <td className="num">{c.present}</td>
                <td className="num">{c.late}</td>
                <td className="num">{c.absent}</td>
                <td className="mono-sm muted">
                  {c.display === 'online' ? '4 s ago' : '14:02'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="inline-note inline-note--warn mt-16">
        <Icon name="wifiOff" size={16} />
        Ibadan Hub has been offline for 38 minutes. Its last code has expired, so scans there fail
        safely. Ask the site to check the display's power and network.
      </div>
    </SupervisorShell>
  )
}
