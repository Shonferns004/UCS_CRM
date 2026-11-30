import { Suspense, useMemo, useState } from 'react';
import { lazyWithRetry as lazy } from '../utils/lazyWithRetry';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { MessageSquare, Loader2 } from 'lucide-react';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRole } from '../hooks/useRole';
import { useToast } from '../hooks/useToast';
import {
  useSessionsQuery,
  useSessionStatsQuery,
  useStopSessionMutation,
} from '../hooks/queries';
import { PageHeader } from '../components/PageHeader';
import { RecentDeletions } from '../components/RecentDeletions';
import { NewNumberAlerts } from '../components/NewNumberAlerts';
import { isSessionStarted } from '../utils/sessionActions';
import { openwaAssignmentsApi } from '../services/crmAssignments';
import './Dashboard.css';
import { formatLastActive, formatSessionStatus } from '../utils/sessionDisplay';

// recharts is heavy (~116 kB gzip); load the analytics section on demand so it never bloats the
// main/login bundle, and only for an unscoped admin key: /stats/messages refuses every other key.
const DashboardCharts = lazy(() => import('../components/DashboardCharts').then(m => ({ default: m.DashboardCharts })));

// How often the overview re-reads the sessions and their statistics while it stays open. It holds no socket, so without
// this a session dropping changed nothing here until the window lost and regained focus. Paused while the tab is hidden.
const SESSION_REFRESH_MS = 30_000;

export function Dashboard({
  onViewSession,
  onViewLogs,
  onViewLeads,
}: {
  onViewSession?: () => void;
  onViewLogs?: () => void;
  onViewLeads?: () => void;
} = {}) {
  const { t } = useTranslation();
  useDocumentTitle(t('dashboard.title'));
  const { canWrite, isAdmin, scoped } = useRole();
  // The cross-session statistics also refuse a session-scoped key, whatever its role.
  const canReadStats = isAdmin && !scoped;
  const toast = useToast();
  const {
    data: sessions = [],
    isLoading: loadingSessions,
    error: sessionsError,
    isLoadingError: sessionsNeverLoaded,
  } = useSessionsQuery(SESSION_REFRESH_MS);
  const { data: stats } = useSessionStatsQuery(SESSION_REFRESH_MS);

  // NGO breakdown: the gateway session list has no NGO column, so the CRM assignments
  // are the source. A session shared by several stations still counts once.
  const { data: assignmentsData } = useQuery({
    queryKey: ['openwa-assignments'],
    queryFn: openwaAssignmentsApi.list,
    enabled: isAdmin,
    staleTime: 30_000,
  });
  const assignments = assignmentsData?.assignments || [];
  const { data: ngoMeta } = useQuery({
    queryKey: ['openwa-ngos'],
    queryFn: openwaAssignmentsApi.meta,
    enabled: isAdmin,
    staleTime: 60_000,
  });
  const [ngoFilter, setNgoFilter] = useState('all');
  const sessionNgo = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const row of assignments) {
      if (row.session_id && row.ngo_id) {
        map.set(row.session_id, { id: row.ngo_id, name: row.ngo_name || row.ngo_id });
      }
    }
    return map;
  }, [assignments]);
  const ngoOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const ngo of ngoMeta?.ngos || []) map.set(ngo.id, ngo.name);
    for (const row of assignments) {
      if (row.ngo_id) map.set(row.ngo_id, row.ngo_name || row.ngo_id);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [assignments, ngoMeta]);
  // Only sessions that still exist in the gateway count. An assignment row left
  // behind by a deleted session used to keep the old number in these cards.
  const liveSessionIds = useMemo(() => new Set(sessions.map((session) => session.id)), [sessions]);
  const ngoStats = useMemo(() => {
    const byNgo = new Map<
      string,
      { id: string; name: string; total: number; connected: number; sessionIds: Set<string> }
    >();
    for (const ngo of ngoMeta?.ngos || []) {
      byNgo.set(ngo.id, {
        id: ngo.id,
        name: ngo.name,
        total: 0,
        connected: 0,
        sessionIds: new Set<string>(),
      });
    }
    for (const row of assignments) {
      if (!row.ngo_id) continue;
      if (!row.session_id || !liveSessionIds.has(row.session_id)) continue;
      const entry = byNgo.get(row.ngo_id) || {
        id: row.ngo_id,
        name: row.ngo_name || row.ngo_id,
        total: 0,
        connected: 0,
        sessionIds: new Set<string>(),
      };
      entry.sessionIds.add(row.session_id);
      byNgo.set(row.ngo_id, entry);
    }
    for (const entry of byNgo.values()) {
      entry.total = entry.sessionIds.size;
      entry.connected = sessions.filter(
        session => entry.sessionIds.has(session.id) && session.status === 'ready',
      ).length;
    }
    return [...byNgo.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [assignments, sessions, liveSessionIds, ngoMeta]);
  const visibleSessions =
    ngoFilter === 'all'
      ? sessions
      : sessions.filter(session => sessionNgo.get(session.id)?.id === ngoFilter);

  const stopMutation = useStopSessionMutation();
  const loading = loadingSessions;
  // Statistics that are unread or refused do not mean no session is connected: the list says which are.
  const readyCount = stats?.ready ?? sessions.filter(session => session.status === 'ready').length;
  // Only a read that never succeeded replaces the page: a failed background refetch keeps its cached
  // data, so the last good view stays on screen.
  const error = sessionsNeverLoaded
    ? sessionsError instanceof Error
      ? sessionsError.message
      : t('dashboard.loadError')
    : null;

  const handleDisconnect = async (id: string) => {
    try {
      await stopMutation.mutateAsync(id);
    } catch (err) {
      toast.error(t('dashboard.disconnectFailed'), err instanceof Error ? err.message : undefined);
    }
  };

  const displayNgos = ngoStats.filter(
    ngo => ngo.name.trim().toLowerCase() !== 'other' && ngo.total > 0,
  );
  const statsCards = [
    // One card per NGO, in the same style as the old Connected/Webhooks cards.
    ...displayNgos.map(ngo => ({
      label: ngo.name,
      value: ngo.total,
      icon: MessageSquare,
      detail: `${ngo.connected} connected`,
    })),
    {
      label: 'Total WhatsApp',
      value: sessions.length,
      icon: MessageSquare,
      detail: 'live WhatsApp sessions',
    },
  ];

  if (loading) {
    return (
      <div
        className="dashboard"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '400px' }}
      >
        <Loader2 className="animate-spin" size={32} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="dashboard" style={{ padding: '2rem' }}>
        <div
          role="alert"
          style={{
            background: 'rgba(239, 68, 68, 0.12)',
            padding: '1rem',
            borderRadius: '8px',
            color: 'var(--error-text)',
          }}
        >
          {t('dashboard.errorPrefix', { message: error })}
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard">
      <PageHeader
        title={t('dashboard.title')}
        subtitle={t('dashboard.subtitle')}
        badge={
          <span className={`status-badge ${readyCount > 0 ? 'connected' : 'disconnected'}`}>
            {readyCount > 0 ? t('common.connected') : t('common.disconnected')}
          </span>
        }
      />

      <div className="stats-grid">
        {statsCards.map(({ label, value, icon: Icon, detail }) => (
          <div key={label} className="stat-card">
            <Icon className="stat-watermark" />
            <div className="stat-header">
              <span className="stat-label">{label}</span>
              <Icon size={20} className="stat-icon" />
            </div>
            <div className="stat-value">{typeof value === 'number' ? value.toLocaleString() : value}</div>
            {detail && <div className="stat-detail">{detail}</div>}
          </div>
        ))}
      </div>

      <NewNumberAlerts onViewLeads={onViewLeads} />

      <RecentDeletions onViewAll={onViewLogs} />

      {canReadStats && (
        <Suspense fallback={null}>
          <DashboardCharts />
        </Suspense>
      )}

      <section className="sessions-section">
        <div className="section-header">
          <h2>{t('dashboard.sessionsOverview')}</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {ngoOptions.length > 0 && (
              <select
                aria-label="Filter sessions by NGO"
                value={ngoFilter}
                onChange={event => setNgoFilter(event.target.value)}
                style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg-white)' }}
              >
                <option value="all">All NGOs</option>
                {ngoOptions.map(ngo => (
                  <option key={ngo.id} value={ngo.id}>{ngo.name}</option>
                ))}
              </select>
            )}
            <span className="section-subtitle">
              {t('dashboard.showingSessions', {
                shown: visibleSessions.length,
                total: stats?.total ?? sessions.length,
              })}
            </span>
          </div>
        </div>

        <div className="sessions-table">
          <div className="table-header">
            <span>{t('dashboard.columns.sessionId')}</span>
            <span>{t('dashboard.columns.phone')}</span>
            <span>{t('dashboard.columns.status')}</span>
            <span>{t('dashboard.columns.lastActive')}</span>
            <span>{t('dashboard.columns.actions')}</span>
          </div>
          {visibleSessions.length === 0 ? (
            <div className="table-row" style={{ justifyContent: 'center', color: 'var(--text-muted)' }}>
              {t('dashboard.noSessions')}
            </div>
          ) : (
            visibleSessions.map(session => (
              <div key={session.id} className="table-row">
                <div className="session-info-cell">
                  <span className="session-id">{session.id.substring(0, 12)}</span>
                  <span className="session-name" title={session.name}>
                    {session.name}
                  </span>
                </div>
                <span className="phone">{session.phone || '—'}</span>
                <span className={`status-pill ${session.status}`}>{formatSessionStatus(t, session.status)}</span>
                <span className="last-active">{formatLastActive(t, session.lastActive)}</span>
                <div className="actions">
                  <button className="btn-sm" onClick={() => onViewSession?.()}>
                    {t('dashboard.view')}
                  </button>
                  {/* Stopping a session is an operator write; a read-only key would only collect a 403. */}
                  {canWrite && isSessionStarted(session) && (
                    <button className="btn-sm danger" onClick={() => handleDisconnect(session.id)}>
                      {t('dashboard.disconnect')}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
