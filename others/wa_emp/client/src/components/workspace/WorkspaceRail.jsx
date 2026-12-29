import { CircleDashed, MessageCircle, Phone, Radio, Settings, UsersRound } from 'lucide-react';
import { LogoMark } from '../Logo.jsx';
import Avatar from '../Avatar.jsx';

const NAV = [
  { id: 'chats', label: 'Chats', icon: MessageCircle },
  { id: 'calls', label: 'Calls', icon: Phone },
  { id: 'status', label: 'Status', icon: CircleDashed },
  { id: 'channels', label: 'Channels', icon: Radio },
  { id: 'communities', label: 'Communities', icon: UsersRound },
];

export default function WorkspaceRail({ view, onChange, user }) {
  return (
    <nav className="wa-rail" aria-label="Workspace sections">
      <div className="wa-rail-brand" title="WaEmp Workspace">
        <LogoMark size={30} />
      </div>
      <div className="wa-rail-nav">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`wa-rail-btn ${active ? 'is-active' : ''}`}
              onClick={() => onChange(item.id)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              data-tip={item.label}
            >
              <Icon size={22} strokeWidth={active ? 2.2 : 1.85} />
            </button>
          );
        })}
      </div>
      <div className="wa-rail-bottom">
        <button
          type="button"
          className={`wa-rail-btn ${view === 'settings' ? 'is-active' : ''}`}
          onClick={() => onChange('settings')}
          aria-label="Settings"
          aria-current={view === 'settings' ? 'page' : undefined}
          data-tip="Settings"
        >
          <Settings size={22} strokeWidth={view === 'settings' ? 2.1 : 1.85} />
        </button>
        <button
          type="button"
          className={`wa-rail-avatar ${view === 'settings' ? 'is-active' : ''}`}
          onClick={() => onChange('settings')}
          aria-label="Your profile and settings"
          data-tip={user?.name || 'Profile'}
        >
          <Avatar name={user?.name || 'User'} seed={user?.email || 'user'} size={30} />
        </button>
      </div>
    </nav>
  );
}
