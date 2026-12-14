import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '../../api/auth';

const SITE_LABEL = {
  google_maps: 'Google Maps',
  bing_search: 'Bing',
  custom: 'Custom URL',
};

const STATUS_COLOR = {
  done: { bg: '#E7F3EC', fg: '#1f6f3f' },
  running: { bg: '#EAF1FB', fg: '#2563eb' },
  claimed: { bg: '#EAF1FB', fg: '#2563eb' },
  queued: { bg: '#F3F4F6', fg: '#6b7280' },
  stopped: { bg: '#FDF2E3', fg: '#B45309' },
  failed: { bg: '#FDE8E6', fg: '#B3392B' },
};

const fmtDate = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const fmtDateTime = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${fmtDate(d)}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
};

const n = (value) => Number(value || 0).toLocaleString('en-IN');

const Kpi = ({ label, value, hint, tone = 'green' }) => (
  <div
    style={{
      border: '1px solid var(--line)',
      borderRadius: 12,
      background: '#fff',
      padding: '14px 15px',
      minWidth: 150,
      flex: '1 1 150px',
      boxShadow: '0 1px 2px rgba(0,0,0,.03)',
    }}
  >
    <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: '#6b7280' }}>
      {label}
    </div>
    <div style={{ marginTop: 5, fontSize: 23, fontWeight: 750, letterSpacing: '-.03em', color: tone === 'purple' ? '#6d28d9' : '#111827' }}>
      {value}
    </div>
    {hint && <div style={{ marginTop: 3, fontSize: 11.5, color: '#6b7280', lineHeight: 1.4 }}>{hint}</div>}
  </div>
);

const Pill = ({ status }) => {
  const color = STATUS_COLOR[status] || STATUS_COLOR.queued;
  return (
    <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, background: color.bg, color: color.fg, fontSize: 10.5, fontWeight: 700, textTransform: 'capitalize' }}>
      {status}
    </span>
  );
};

function downloadCsv(data) {
  if (!data) return;
  const rows = [];
  rows.push(['Extractor report', `${data.period.from} to ${data.period.to}`]);
  rows.push([]);
  rows.push(['Runs', data.totals.runs]);
  rows.push(['Searches', data.totals.searches]);
  rows.push(['Unique phones', data.totals.uniquePhones]);
  rows.push(['Unique emails', data.totals.uniqueEmails]);
  rows.push(['Emails sent', data.totals.emailsSent]);
  rows.push(['Unique emails sent', data.totals.uniqueEmailsSent]);
  rows.push([]);
  rows.push(['Date', 'Source', 'Region', 'Searches', 'Status', 'Rows', 'Phones']);
  data.runs.forEach((run) => {
    rows.push([
      fmtDateTime(run.createdAt),
      SITE_LABEL[run.site] || run.site,
      run.region || '',
      run.searches.map((s) => s.label).join(' | '),
      run.status,
      run.rows,
      run.phones,
    ]);
  });
  rows.push([]);
  rows.push(['Search / keyword', 'Runs', 'Rows', 'Phones']);
  data.keywords.forEach((k) => rows.push([k.label, k.runs, k.rows, k.phones]));
  const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `extractor-report-${data.period.from}-to-${data.period.to}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function ExtractorReport({ from, to }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scope, setScope] = useState('period');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const reportFrom = scope === 'all' ? '2000-01-01' : from;
    const reportTo = scope === 'all' ? new Date().toISOString().slice(0, 10) : to;
    apiGet(`/accounts/extractor/report?from=${encodeURIComponent(reportFrom)}&to=${encodeURIComponent(reportTo)}`)
      .then((result) => {
        if (alive) setData(result);
      })
      .catch((err) => {
        if (alive) setError(err?.message || 'Could not load the extractor report.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [from, to, scope]);

  const coverage = useMemo(() => {
    const found = data?.totals?.uniqueEmails || 0;
    const sent = data?.totals?.uniqueEmailsSent || 0;
    return found > 0 ? Math.round((sent / found) * 100) : 0;
  }, [data]);

  if (loading) {
    return <div className="card" style={{ padding: 28, color: 'var(--ink-soft)', fontSize: 13 }}>Loading extractor report…</div>;
  }

  if (error) {
    return <div className="card" style={{ padding: 20, color: '#B3392B', background: '#FDE8E6', border: '1px solid #F5C6C0', fontSize: 13 }}>{error}</div>;
  }

  if (!data) return null;

  return (
    <div className="rp-card">
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, color: 'var(--ink)' }}>Extractor activity</h3>
          <p style={{ margin: '3px 0 0', fontSize: 12.5, color: 'var(--ink-soft)' }}>
            {fmtDate(data.period.from)} – {fmtDate(data.period.to)} · runs, searches, unique contacts and email outreach
          </p>
        </div>
        <div className="no-print" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', gap: 2, padding: 3, border: '1px solid var(--line)', borderRadius: 8, background: '#f9fafb' }}>
            <button
              type="button"
              onClick={() => setScope('period')}
              style={{ border: 0, borderRadius: 6, padding: '5px 10px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', background: scope === 'period' ? '#fff' : 'transparent', color: scope === 'period' ? '#1f6f3f' : '#6b7280', boxShadow: scope === 'period' ? '0 1px 2px rgba(0,0,0,.08)' : 'none' }}
            >
              This period
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              style={{ border: 0, borderRadius: 6, padding: '5px 10px', fontSize: 11.5, fontWeight: 600, cursor: 'pointer', background: scope === 'all' ? '#fff' : 'transparent', color: scope === 'all' ? '#1f6f3f' : '#6b7280', boxShadow: scope === 'all' ? '0 1px 2px rgba(0,0,0,.08)' : 'none' }}
            >
              All time
            </button>
          </div>
          <button type="button" className="btn btn-outline" onClick={() => downloadCsv(data)}>
            Download CSV
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
        <Kpi label="Extractor runs" value={n(data.totals.runs)} hint={`${n(data.totals.done)} done · ${n(data.totals.failed)} failed`} />
        <Kpi label="Searches" value={n(data.totals.searches)} hint="Keywords queued across runs" />
        <Kpi label="Unique phones" value={n(data.totals.uniquePhones)} hint={`${n(data.totals.phones)} captured in runs`} />
        <Kpi label="Unique emails" value={n(data.totals.uniqueEmails)} hint="Distinct email addresses found" tone="purple" />
        <Kpi label="Emails sent" value={n(data.totals.emailsSent)} hint={`${n(data.totals.uniqueEmailsSent)} unique recipients`} />
        <Kpi label="Email coverage" value={`${coverage}%`} hint="Unique emails contacted" />
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <h3 style={{ margin: 0, fontSize: 14, color: 'var(--ink)' }}>Runs & keywords</h3>
          <span style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Newest first · up to 200 runs</span>
        </div>
        <div className="table-wrap" style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12.5, minWidth: 980 }}>
            <thead>
              <tr style={{ textAlign: 'left', fontSize: 10.5, letterSpacing: '.04em', textTransform: 'uppercase', color: '#6b7280', background: '#f9fafb' }}>
                <th style={{ padding: '9px 12px' }}>Run</th>
                <th style={{ padding: '9px 12px' }}>Source</th>
                <th style={{ padding: '9px 12px' }}>Region</th>
                <th style={{ padding: '9px 12px' }}>Searches / keywords</th>
                <th style={{ padding: '9px 12px' }}>Status</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>Rows</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>Phones</th>
              </tr>
            </thead>
            <tbody>
              {data.runs.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 28, textAlign: 'center', color: '#6b7280' }}>No extractor runs in this period.</td></tr>
              ) : data.runs.map((run) => (
                <tr key={run.id} style={{ borderTop: '1px solid var(--line)', verticalAlign: 'top' }}>
                  <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{fmtDateTime(run.createdAt)}</td>
                  <td style={{ padding: '9px 12px', whiteSpace: 'nowrap' }}>{SITE_LABEL[run.site] || run.site}</td>
                  <td style={{ padding: '9px 12px' }}>{run.region || '—'}</td>
                  <td style={{ padding: '9px 12px', maxWidth: 390 }}>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {run.searches.length === 0 ? <span style={{ color: '#9ca3af' }}>—</span> : run.searches.slice(0, 8).map((search, index) => (
                        <span key={`${run.id}-${index}`} title={search.label} style={{ padding: '2px 7px', borderRadius: 999, background: '#F3EEFF', color: '#5B21B6', fontSize: 10.5, fontWeight: 600 }}>
                          {search.label}
                        </span>
                      ))}
                      {run.searches.length > 8 && <span style={{ color: '#6b7280', fontSize: 10.5, alignSelf: 'center' }}>+{run.searches.length - 8} more</span>}
                    </div>
                  </td>
                  <td style={{ padding: '9px 12px' }}><Pill status={run.status} /></td>
                  <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 650 }}>{n(run.rows)}</td>
                  <td style={{ padding: '9px 12px', textAlign: 'right', fontWeight: 650 }}>{n(run.phones)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <h3 style={{ margin: 0, fontSize: 14, color: 'var(--ink)' }}>Keyword performance</h3>
          <span style={{ fontSize: 11.5, color: 'var(--ink-soft)' }}>Grouped across the runs in this period</span>
        </div>
        <div className="table-wrap" style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', fontSize: 12.5, minWidth: 620 }}>
            <thead>
              <tr style={{ textAlign: 'left', fontSize: 10.5, letterSpacing: '.04em', textTransform: 'uppercase', color: '#6b7280', background: '#f9fafb' }}>
                <th style={{ padding: '9px 12px' }}>Search / keyword</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>Runs</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>Rows</th>
                <th style={{ padding: '9px 12px', textAlign: 'right' }}>Phones</th>
              </tr>
            </thead>
            <tbody>
              {data.keywords.length === 0 ? (
                <tr><td colSpan={4} style={{ padding: 28, textAlign: 'center', color: '#6b7280' }}>No searches in this period.</td></tr>
              ) : data.keywords.map((keyword) => (
                <tr key={keyword.label} style={{ borderTop: '1px solid var(--line)' }}>
                  <td style={{ padding: '9px 12px', fontWeight: 600 }}>{keyword.label}</td>
                  <td style={{ padding: '9px 12px', textAlign: 'right' }}>{n(keyword.runs)}</td>
                  <td style={{ padding: '9px 12px', textAlign: 'right' }}>{n(keyword.rows)}</td>
                  <td style={{ padding: '9px 12px', textAlign: 'right' }}>{n(keyword.phones)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
