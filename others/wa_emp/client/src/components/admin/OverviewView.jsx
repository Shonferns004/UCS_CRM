import {
  ArrowRight, Check, CheckCircle2, Circle, Clock, MessageCircle, Plus, QrCode, RefreshCw,
  UserPlus, Users, Wifi, WifiOff,
} from 'lucide-react';
import Avatar from '../Avatar.jsx';
import { formatDateTime, formatChatTime } from '../../utils.js';

function statTone(value) {
  return value ? 'is-done' : 'is-pending';
}

export default function OverviewView({ data, loading, wa, onRefresh, onNavigate }) {
  const activeWa = wa || data?.whatsapp || {};
  const status = activeWa.status || 'disconnected';
  const connected = status === 'connected';
  const connectedBusy = ['connecting', 'qr', 'reconnecting'].includes(status);
  const stats = data?.stats || {};
  const checklist = data?.checklist || {};
  const total = stats.employees || 0;
  const completion = [
    connected,
    total > 0,
    data?.checklist?.hasSession,
  ].filter(Boolean).length;
  const percent = Math.round((completion / 3) * 100);

  if (loading && !data) {
    return (
      <div className="admin-view">
        <div className="admin-skeleton-grid">
          {[0, 1, 2, 3].map((i) => <div className="admin-skeleton sk-card" key={i} />)}
        </div>
        <div className="admin-skeleton-grid two">
          <div className="admin-skeleton sk-panel" />
          <div className="admin-skeleton sk-panel" />
        </div>
      </div>
    );
  }

  const nextStep = !connected
    ? { label: 'Link WhatsApp', copy: 'Scan the QR from the admin console to connect your shared number.', action: 'Open WhatsApp', target: 'whatsapp', icon: QrCode }
    : total === 0
      ? { label: 'Add your first employee', copy: 'Create a login and hand it to a teammate so they can open the workspace.', action: 'Add employee', target: 'employees', icon: UserPlus }
      : { label: 'Share logins with your team', copy: 'Employees can now sign in with the credentials you created and start using the shared inbox.', action: 'View employees', target: 'employees', icon: MessageCircle };

  const NextIcon = nextStep.icon;

  return (
    <div className="admin-view">
      <div className="overview-hero">
        <div>
          <span className="admin-eyebrow">Workspace command centre</span>
          <h2>{connected && total > 0 ? 'Your team is ready to chat.' : connected ? 'WhatsApp is linked. Now add your team.' : 'Let’s get your workspace live.'}</h2>
          <p>{connected
            ? 'Employees you add below can sign in immediately and land in the full WhatsApp-style inbox.'
            : 'Start by linking WhatsApp with a QR scan. Then add employees from the database and they can sign in straight away.'}</p>
        </div>
        <div className="overview-hero-side">
          <div className="progress-ring" style={{ '--pct': `${percent}%` }} aria-label={`Setup ${percent}% complete`}>
            <div><strong>{percent}%</strong><small>setup</small></div>
          </div>
          <button type="button" className="btn btn-outline btn-sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      <div className="next-step-card">
        <span className="next-step-ico"><NextIcon size={21} /></span>
        <div>
          <small>Next step</small>
          <strong>{nextStep.label}</strong>
          <p>{nextStep.copy}</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate(nextStep.target)}>
          {nextStep.action} <ArrowRight size={15} />
        </button>
      </div>

      <div className="overview-stats">
        <article className="ov-stat">
          <div className="ov-stat-top"><span className="ov-stat-ico ico-green"><Users size={19} /></span><span className="ov-stat-trend">{stats.activeEmployees || 0} active</span></div>
          <strong>{total}</strong>
          <span>Team members</span>
          <small>{stats.suspendedEmployees ? `${stats.suspendedEmployees} suspended` : 'All employee logins active'}</small>
        </article>
        <article className="ov-stat">
          <div className="ov-stat-top">
            <span className={`ov-stat-ico ${connected ? 'ico-green' : connectedBusy ? 'ico-amber' : 'ico-gray'}`}>{connected ? <Wifi size={19} /> : <WifiOff size={19} />}</span>
            <span className={`ov-stat-trend ${connected ? 'good' : ''}`}>{connected ? 'Live' : connectedBusy ? 'Working…' : 'Not linked'}</span>
          </div>
          <strong className="ov-stat-text">{connected ? 'Linked' : connectedBusy ? 'Linking' : 'Offline'}</strong>
          <span>WhatsApp status</span>
          <small>{connected ? (activeWa.me?.name || 'Shared number') + (activeWa.me?.phone ? ` · +${activeWa.me.phone}` : '') : 'Admin console only'}</small>
        </article>
        <article className="ov-stat">
          <div className="ov-stat-top"><span className="ov-stat-ico ico-blue"><MessageCircle size={19} /></span><span className="ov-stat-trend">{stats.unread ? `${stats.unread} unread` : 'Inbox'}</span></div>
          <strong>{stats.chats || 0}</strong>
          <span>Chats synced</span>
          <small>{connected ? 'From the linked WhatsApp account' : 'Will sync after linking'}</small>
        </article>
        <article className="ov-stat">
          <div className="ov-stat-top"><span className="ov-stat-ico ico-violet"><Clock size={19} /></span><span className="ov-stat-trend">Stored locally</span></div>
          <strong>{stats.messages || 0}</strong>
          <span>Messages in workspace</span>
          <small>Searchable and shared with the team</small>
        </article>
      </div>

      <div className="overview-grid">
        <section className="panel-card">
          <div className="panel-head">
            <div><h3>Setup checklist</h3><p>Three actions and your team is in.</p></div>
            <span className="chip chip-green">{completion}/3 done</span>
          </div>
          <ul className="check-list">
            <li className={statTone(connected)}>
              <span className="check-mark">{connected ? <Check size={15} /> : <Circle size={15} />}</span>
              <div><strong>Admin signs in</strong><small>You&apos;re in the protected admin console.</small></div>
              <span className="check-tag">Done</span>
            </li>
            <li className={statTone(connected)}>
              <span className="check-mark">{connected ? <Check size={15} /> : connectedBusy ? <RefreshCw size={15} className="spin" /> : <Circle size={15} />}</span>
              <div><strong>Scan the WhatsApp QR</strong><small>{connected ? `Connected as ${activeWa.me?.name || 'WhatsApp'}${activeWa.me?.phone ? ` (+${activeWa.me.phone})` : ''}` : connectedBusy ? 'Waiting for the QR to be scanned…' : 'Open WhatsApp, go to Linked devices and scan the code.'}</small></div>
              {connected ? <span className="check-tag">Done</span> : <button type="button" className="link-btn" onClick={() => onNavigate('whatsapp')}>{connectedBusy ? 'View QR' : 'Connect'} <ArrowRight size={13} /></button>}
            </li>
            <li className={statTone(total > 0)}>
              <span className="check-mark">{total > 0 ? <Check size={15} /> : <Circle size={15} />}</span>
              <div><strong>Add employees from the database</strong><small>{total > 0 ? `${total} team member${total === 1 ? '' : 's'} can sign in${stats.activeEmployees !== total ? ` (${stats.suspendedEmployees} suspended)` : ''}.` : 'Each employee gets their own email and password.'}</small></div>
              {total > 0 ? <span className="check-tag">Done</span> : <button type="button" className="link-btn" onClick={() => onNavigate('employees')}>Add <ArrowRight size={13} /></button>}
            </li>
          </ul>
          <div className="panel-foot-note">
            <CheckCircle2 size={16} />
            <span>Employees only see the workspace once WhatsApp is linked. Until then, they get a friendly waiting screen.</span>
          </div>
        </section>

        <section className="panel-card">
          <div className="panel-head">
            <div><h3>Recent team members</h3><p>The newest logins in your workspace.</p></div>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => onNavigate('employees')}><Plus size={15} /> Manage</button>
          </div>
          {(data?.recentEmployees || []).length === 0 ? (
            <div className="panel-empty">
              <span className="panel-empty-ico"><UserPlus size={22} /></span>
              <strong>No employees yet</strong>
              <p>Add your first teammate from the Employees tab. They can sign in as soon as you save.</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate('employees')}><Plus size={15} /> Add employee</button>
            </div>
          ) : (
            <ul className="recent-list">
              {data.recentEmployees.map((emp) => (
                <li key={emp.id}>
                  <Avatar name={emp.name} seed={emp.email} size={40} />
                  <div className="recent-copy">
                    <strong>{emp.name}</strong>
                    <small>{emp.email}{emp.department ? ` · ${emp.department}` : ''}</small>
                  </div>
                  <div className="recent-side">
                    <span className={`chip ${emp.status === 'active' ? 'chip-green' : 'chip-red'}`}>{emp.status === 'active' ? 'Active' : 'Suspended'}</span>
                    <small>{emp.lastLoginAt ? `Last in ${formatChatTime(new Date(emp.lastLoginAt).getTime())}` : 'Never signed in'}</small>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="panel-foot-row">
            <span><strong>Session:</strong> {activeWa.hasSession ? 'Saved — reconnects after restart' : 'Not linked yet'}</span>
            {connected && <span className="muted">Since {formatDateTime(new Date(activeWa.connectedAt).getTime())}</span>}
          </div>
        </section>
      </div>
    </div>
  );
}
