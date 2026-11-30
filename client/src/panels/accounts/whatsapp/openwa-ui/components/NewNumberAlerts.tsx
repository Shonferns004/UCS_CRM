import { useQuery } from '@tanstack/react-query';
import { Bell, Loader2 } from 'lucide-react';
import { api } from '../../../../../api/auth';

type NewNumberAlert = {
  id: string;
  chat_id: string;
  session_id?: string | null;
  session_name?: string | null;
  chat_name?: string | null;
  chat_phone?: string | null;
  createdAt: string;
};

function timeOf(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * Dashboard strip: numbers that are not in the donor database yet and were answered by
 * the AI. One row per chat per day; a human still has to claim it from Leads.
 */
export function NewNumberAlerts({ onViewLeads }: { onViewLeads?: () => void }) {
  const { data, isLoading } = useQuery({
    queryKey: ['openwa-ai-alerts'],
    queryFn: () => api('/openwa-ai-settings/alerts?limit=6'),
    staleTime: 15_000,
  });
  const items: NewNumberAlert[] = Array.isArray(data?.items) ? data.items : [];
  if (!isLoading && items.length === 0) return null;

  return (
    <section className="ai-alert-strip">
      <div className="ai-alert-head">
        <div className="ai-alert-title">
          <Bell size={18} />
          <div>
            <h2>New numbers answered by AI</h2>
            <p>Not in the donor database yet — the AI replied and the chat is waiting in Leads.</p>
          </div>
        </div>
        {onViewLeads && (
          <button type="button" className="btn-secondary" onClick={onViewLeads}>
            Open Leads
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="ai-alert-state">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : (
        <ul className="ai-alert-list">
          {items.map((item) => (
            <li key={item.id} className="ai-alert-row">
              <span className="ai-alert-who">
                {item.chat_name || item.chat_phone || item.chat_id}
              </span>
              <span className="ai-alert-number">{item.chat_phone || '—'}</span>
              <span className="ai-alert-session">{item.session_name || item.session_id || '—'}</span>
              <span className="ai-alert-time">{timeOf(item.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
