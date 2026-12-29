import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  ArrowLeft, ExternalLink, LayoutDashboard, LogOut, Menu, MessageCircle, QrCode, Settings, Trash2, Users, X,
} from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { api, SOCKET_PATH, SOCKET_URL } from '../api.js';
import { useToast } from '../components/Toast.jsx';
import { Logo } from '../components/Logo.jsx';
import Avatar from '../components/Avatar.jsx';
import OverviewView from '../components/admin/OverviewView.jsx';
import WhatsAppView from '../components/admin/WhatsAppView.jsx';
import EmployeesView from '../components/admin/EmployeesView.jsx';
import DeletionLogView from '../components/admin/DeletionLogView.jsx';
import AdminSettingsView from '../components/admin/AdminSettingsView.jsx';

const SECTIONS = {
  overview: { label: 'Overview', icon: LayoutDashboard },
  whatsapp: { label: 'WhatsApp', icon: QrCode },
  employees: { label: 'Employees', icon: Users },
  logs: { label: 'Deletion log', icon: Trash2 },
  settings: { label: 'Settings', icon: Settings },
};

function aggregateAccounts(accounts) {
  const connected = accounts.filter((a) => a.status === 'connected');
  const busy = accounts.find((a) => ['qr', 'connecting', 'reconnecting'].includes(a.status));
  const lead = connected[0] || busy || accounts[0] || null;
  return {
    status: connected.length ? 'connected' : (lead?.status || 'disconnected'),
    me: lead?.me || null,
    error: lead?.error || null,
    connectedAt: lead?.connectedAt || null,
    hasSession: accounts.some((a) => a.hasSession) || connected.length > 0,
    syncing: accounts.some((a) => a.syncing),
    sync: lead?.sync || { chats: 0, messages: 0, contacts: 0, progress: null, lastSyncAt: null },
    totalAccounts: accounts.length,
    connectedAccounts: connected.length,
    accounts,
  };
}

function upsertAccount(list, account) {
  if (!account?.id) return list;
  const index = list.findIndex((a) => a.id === account.id);
  if (index === -1) return [...list, account];
  const next = [...list];
  next[index] = { ...next[index], ...account };
  return next;
}

function navStatus(wa) {
  if (!wa) return 'idle';
  if (wa.status === 'connected') return 'on';
  if (['connecting', 'qr', 'reconnecting'].includes(wa.status)) return 'wait';
  return 'off';
}

export default function AdminPage() {
  const { user, token, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [section, setSection] = useState('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [employeesError, setEmployeesError] = useState('');
  const [logVersion, setLogVersion] = useState(0);
  const overviewTimer = useRef(null);

  const handleAuthFailure = useCallback((err) => {
    if (err?.status === 401) {
      logout();
      navigate('/login/admin', { replace: true });
      return true;
    }
    return false;
  }, [logout, navigate]);

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setOverviewLoading(true);
    try {
      const data = await api('/admin/overview');
      setOverview(data);
      setAccounts((prev) => (prev.length ? prev : (data.whatsapp?.accounts || [])));
    } catch (err) {
      if (!handleAuthFailure(err)) toast(err.message || 'Could not load the overview.', 'error');
    } finally {
      setOverviewLoading(false);
    }
  }, [handleAuthFailure, toast]);

  const scheduleOverview = useCallback((delay = 500) => {
    if (overviewTimer.current) window.clearTimeout(overviewTimer.current);
    overviewTimer.current = window.setTimeout(() => loadOverview({ silent: true }), delay);
  }, [loadOverview]);

  const loadEmployees = useCallback(async () => {
    setEmployeesLoading(true);
    setEmployeesError('');
    try {
      const data = await api('/admin/employees');
      setEmployees(data.employees || []);
    } catch (err) {
      if (!handleAuthFailure(err)) setEmployeesError(err.message || 'Could not load employees.');
    } finally {
      setEmployeesLoading(false);
    }
  }, [handleAuthFailure]);

  useEffect(() => {
    loadOverview();
    loadEmployees();
    return () => { if (overviewTimer.current) window.clearTimeout(overviewTimer.current); };
  }, [loadOverview, loadEmployees]);

  useEffect(() => {
    if (!token) return undefined;
    const socketOptions = { path: SOCKET_PATH, auth: { token }, transports: ['websocket', 'polling'] };
    const socket = SOCKET_URL ? io(SOCKET_URL, socketOptions) : io(socketOptions);
    socket.on('wa:accounts', (list) => {
      if (Array.isArray(list)) setAccounts(list);
    });
    socket.on('wa:account:status', (status) => {
      if (!status?.id) return;
      setAccounts((prev) => upsertAccount(prev, status));
      if (status.status === 'connected' || status.status === 'logged_out') scheduleOverview(700);
    });
    socket.on('wa:account:removed', ({ accountId } = {}) => {
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      scheduleOverview(400);
    });
    socket.on('wa:sync', (payload) => {
      scheduleOverview(payload?.done ? 300 : 1200);
    });
    socket.on('workspace:reset', () => scheduleOverview(400));
    socket.on('employees:changed', () => {
      loadEmployees();
      scheduleOverview(400);
    });
    socket.on('deletion:logged', () => setLogVersion((v) => v + 1));
    socket.on('connect_error', (err) => {
      if (String(err?.message || '').toLowerCase().includes('unauthorized')) {
        logout();
        navigate('/login/admin', { replace: true });
      }
    });
    return () => { socket.disconnect(); };
  }, [token, loadEmployees, scheduleOverview, logout, navigate]);

  const reloadAfterChange = useCallback(() => {
    loadEmployees();
    scheduleOverview(200);
  }, [loadEmployees, scheduleOverview]);

  const wa = aggregateAccounts(accounts);
  const sk = navStatus(wa);

  const go = (next) => {
    setSidebarOpen(false);
    if (next === 'workspace') {
      navigate('/app');
      return;
    }
    setSection(next);
  };

  const handleLogout = () => {
    logout();
    navigate('/login/admin', { replace: true });
  };

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar ${sidebarOpen ? 'is-open' : ''}`}>
        <div className="admin-sidebar-inner">
          <div className="admin-brand-row">
            <Link to="/" aria-label="WaEmp home"><Logo compact /></Link>
            <button type="button" className="icon-btn admin-sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close navigation"><X size={19} /></button>
          </div>
          <div className="admin-ws-label">Admin console</div>
          <nav className="admin-nav" aria-label="Admin sections">
            {Object.entries(SECTIONS).map(([key, item]) => {
              const Icon = item.icon;
              return (
                <button key={key} type="button" className={`admin-nav-item ${section === key ? 'is-active' : ''}`} onClick={() => go(key)} aria-current={section === key ? 'page' : undefined}>
                  <Icon size={17} />
                  <span>{item.label}</span>
                  {key === 'whatsapp' && <span className={`admin-nav-dot dot-${sk}`} aria-hidden="true" />}
                </button>
              );
            })}
          </nav>
          <div className="admin-nav-sep" />
          <button type="button" className="admin-nav-item admin-nav-workspace" onClick={() => navigate('/app')}>
            <MessageCircle size={17} />
            <span>Open workspace</span>
            <ExternalLink size={13} className="admin-nav-end" />
          </button>

          <div className="admin-sidebar-spacer" />
          <Link to="/" className="admin-back-link"><ArrowLeft size={14} /> Back to website</Link>
          <div className="admin-user-row">
            <Avatar name={user?.name || 'Admin'} seed={user?.email || 'admin'} size={34} />
            <div className="admin-user-copy">
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
            </div>
            <button type="button" className="icon-btn" onClick={handleLogout} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      {sidebarOpen && <button type="button" className="admin-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}

      <div className="admin-main">
        <button type="button" className="admin-mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
        <main className="admin-content">
          {section === 'overview' && (
            <OverviewView data={overview} loading={overviewLoading} wa={wa} onRefresh={() => loadOverview()} onNavigate={go} />
          )}
          {section === 'whatsapp' && (
            <WhatsAppView accounts={accounts} onAccountsChange={setAccounts} navigateToWorkspace={() => navigate('/app')} />
          )}
          {section === 'employees' && (
            <EmployeesView employees={employees} loading={employeesLoading} error={employeesError} onChanged={reloadAfterChange} onAuthFailure={handleAuthFailure} />
          )}
          {section === 'logs' && <DeletionLogView version={logVersion} />}
          {section === 'settings' && <AdminSettingsView />}
        </main>
      </div>
    </div>
  );
}
