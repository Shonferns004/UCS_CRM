import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiDelete, apiGet, apiPost } from "../../api/auth";

/**
 * Capture runs: queue searches from the CRM and let the installed extension
 * execute them in Chrome. The panel never opens Maps itself, it only shows
 * progress and the leads the run produced.
 */

const SITES = [
  { id: "google_maps", label: "Google Maps" },
  { id: "bing_search", label: "Bing search" },
  { id: "custom", label: "Custom URL" },
];

const STATUS_STYLE = {
  queued: { bg: "#f3f4f6", fg: "#374151", label: "Queued" },
  claimed: { bg: "#e0f2fe", fg: "#075985", label: "Claimed" },
  running: { bg: "#eef2ff", fg: "#3730a3", label: "Running" },
  done: { bg: "#dcfce7", fg: "#166534", label: "Done" },
  stopped: { bg: "#fef3c7", fg: "#92400e", label: "Stopped" },
  failed: { bg: "#fee2e2", fg: "#991b1b", label: "Failed" },
};

const JOB_STATUS_STYLE = {
  pending: { fg: "#6b7280", label: "Waiting" },
  running: { fg: "#3730a3", label: "Reading" },
  done: { fg: "#166534", label: "Saved" },
  failed: { fg: "#b91c1c", label: "Failed" },
};

function fmtDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtAgo(value) {
  if (!value) return "never";
  const diff = Date.now() - new Date(value).getTime();
  if (!Number.isFinite(diff) || diff < 0) return "just now";
  const seconds = Math.round(diff / 1000);
  if (seconds < 90) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return `${hours}h ago`;
}

function StatusPill({ status }) {
  const style = STATUS_STYLE[status] || STATUS_STYLE.queued;
  return <span className={`capture-status is-${status || "queued"}`}>{style.label}</span>;
}

function ProgressBar({ run, now }) {
  const total = Math.max(0, Number(run.totalJobs) || 0);
  const done = Math.min(total, Number(run.doneJobs) || 0);
  const waiting = run.status === "queued" || (run.status === "claimed" && total === 0);

  if (waiting) {
    const created = new Date(run.createdAt).getTime();
    const elapsedMs = Number.isFinite(created) ? Math.max(0, now - created) : 0;
    const pct = Math.min(90, Math.round((elapsedMs / 30000) * 100));
    const seconds = Math.min(30, Math.floor(elapsedMs / 1000));
    return (
      <div className="capture-progress is-waiting">
        <div className="capture-progress-track">
          <div className="capture-progress-fill" style={{ width: `${Math.max(4, pct)}%` }} />
        </div>
        <div className="capture-progress-label">
          {elapsedMs < 30000
            ? `Waiting for extension · ${pct}% · ${seconds}s`
            : "Extension hasn't picked this up yet — keep Chrome open."}
        </div>
      </div>
    );
  }

  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="capture-progress">
      <div className="capture-progress-track">
        <div
          className={`capture-progress-fill${run.status === "failed" ? " is-failed" : ""}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="capture-progress-label">
        {done} of {total} searches ({pct}%)
      </div>
    </div>
  );
}

export default function CaptureRuns({ onViewLeads, onViewAll }) {
  const [runs, setRuns] = useState([]);
  const [devices, setDevices] = useState([]);
  const [online, setOnline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [expanded, setExpanded] = useState({});
  const [jobsByRun, setJobsByRun] = useState({});
  const [now, setNow] = useState(Date.now());
  const timer = useRef(null);

  const [site, setSite] = useState("google_maps");
  const [raw, setRaw] = useState("");
  const [region, setRegion] = useState("");
  const [scrollSteps, setScrollSteps] = useState(40);
  const [gapSeconds, setGapSeconds] = useState(8);
  const [deepMaps, setDeepMaps] = useState(true);
  const [activeTab, setActiveTab] = useState(false);
  const [targetPhones, setTargetPhones] = useState(0);
  const [targetEmails, setTargetEmails] = useState(0);
  const [ultimateScroll, setUltimateScroll] = useState(true);
  const [folders, setFolders] = useState([]);
  const [folderId, setFolderId] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderSaving, setFolderSaving] = useState(false);

  const activeRun = useMemo(
    () => runs.find((run) => run.status === "claimed" || run.status === "running") || null,
    [runs],
  );
  const queued = useMemo(() => runs.filter((run) => run.status === "queued").length, [runs]);

  const load = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/runs?limit=25");
      setRuns(Array.isArray(data?.runs) ? data.runs : []);
      setDevices(Array.isArray(data?.devices) ? data.devices : []);
      setOnline(Boolean(data?.online));
    } catch (e) {
      setError(e?.message || "Could not load capture runs.");
    }
  }, []);

  const loadFolders = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/folders");
      setFolders(Array.isArray(data?.folders) ? data.folders : []);
    } catch {
      setFolders([]);
    }
  }, []);

  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);

  const createFolder = async () => {
    const name = newFolderName.trim();
    if (!name) {
      setError("Enter a folder name.");
      return;
    }
    setFolderSaving(true);
    setError("");
    try {
      const data = await apiPost("/accounts/extractor/folders", { name });
      await loadFolders();
      if (data?.folder?.id) setFolderId(data.folder.id);
      setNewFolderName("");
      setNewFolderOpen(false);
    } catch (e) {
      setError(e?.message || "Could not create the folder.");
    } finally {
      setFolderSaving(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [load]);

  // Poll faster while a run is moving, slowly otherwise.
  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    const delay = activeRun || queued > 0 ? 3000 : 20000;
    timer.current = setInterval(() => { void load(); }, delay);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [activeRun, queued, load]);

  // Keep the queued wait bar moving even between three-second polls.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const toggleExpand = async (runId) => {
    const next = !expanded[runId];
    setExpanded((prev) => ({ ...prev, [runId]: next }));
    if (next && !jobsByRun[runId]) {
      try {
        const data = await apiGet(`/accounts/extractor/runs/${runId}`);
        setJobsByRun((prev) => ({ ...prev, [runId]: data?.jobs || [] }));
      } catch {
        // The next poll will still show the summary counts.
      }
    }
  };

  // Keep the expanded run's job list fresh while it is running.
  useEffect(() => {
    if (!activeRun || !expanded[activeRun.id]) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const data = await apiGet(`/accounts/extractor/runs/${activeRun.id}`);
        if (!cancelled) setJobsByRun((prev) => ({ ...prev, [activeRun.id]: data?.jobs || [] }));
      } catch {
        // ignore
      }
    };
    void tick();
    const id = setInterval(tick, 4000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [activeRun, expanded]);

  const start = async () => {
    setError("");
    setNotice("");
    if (!raw.trim()) {
      setError("Add at least one search, one per line.");
      return;
    }
    setStarting(true);
    try {
      const data = await apiPost("/accounts/extractor/runs", {
        site,
        raw,
        region,
        folderId: folderId || undefined,
        settings: {
          scrollSteps: Math.min(60, Math.max(0, Number(scrollSteps) || 40)),
          gapMs: Math.min(60, Math.max(4, Number(gapSeconds) || 8)) * 1000,
          deepMaps,
          activeTab,
          targetPhones: Math.max(0, Number(targetPhones) || 0),
          targetEmails: Math.max(0, Number(targetEmails) || 0),
          ultimateScroll,
        },
      });
      const count = data?.run?.totalJobs ?? 0;
      setNotice(
        `Queued ${count} search${count === 1 ? "" : "es"}. ${
          online
            ? "The extension will start within 30 seconds."
            : "Open Chrome with the extension installed so it can start."
        }`,
      );
      if (Array.isArray(data?.errors) && data.errors.length) {
        setError(data.errors.join(" "));
      }
      setRaw("");
      await load();
    } catch (e) {
      setError(e?.message || "Could not queue this run.");
    } finally {
      setStarting(false);
    }
  };

  const cancel = async (run) => {
    if (!window.confirm(`Cancel run "${run.id}"? Pages already captured stay in the lead list.`)) return;
    try {
      await apiPost(`/accounts/extractor/runs/${run.id}/cancel`, {});
      setNotice("Cancellation requested.");
      await load();
    } catch (e) {
      setError(e?.message || "Could not cancel this run.");
    }
  };

  const remove = async (run) => {
    if (!window.confirm("Remove this run from the list? Captured leads are kept.")) return;
    try {
      await apiDelete(`/accounts/extractor/runs/${run.id}`);
      await load();
    } catch (e) {
      setError(e?.message || "Could not remove this run.");
    }
  };

  const viewLeads = async (run) => {
    let jobs = jobsByRun[run.id];
    if (!jobs) {
      try {
        const data = await apiGet(`/accounts/extractor/runs/${run.id}`);
        jobs = data?.jobs || [];
        setJobsByRun((prev) => ({ ...prev, [run.id]: jobs }));
      } catch {
        setError("Could not load this run's searches.");
        return;
      }
    }
    const batchIds = jobs.flatMap((job) => job.batchIds || []).filter(Boolean);
    if (!batchIds.length) {
      setError("No saved batches were reported for this run yet.");
      return;
    }
    onViewLeads?.(batchIds);
  };

  return (
    <div className="capture-stack">
      {error && <div className="extractor-banner is-error">{error}</div>}
      {notice && !error && <div className="extractor-banner is-notice">{notice}</div>}

      <div className="capture-layout">
        <section className="extractor-panel">
          <div className="extractor-panel-head capture-panel-head">
            <div className="capture-title-row">
              <span className="capture-title-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
                  <circle cx="12" cy="12" r="5" />
                  <circle cx="12" cy="12" r="1.5" />
                </svg>
              </span>
              <div>
                <h2 className="extractor-panel-title">New Capture</h2>
                <p className="extractor-panel-sub">
                  Add one search per line. Add <code>| City</code> on a line to override the city for
                  that search.
                </p>
              </div>
            </div>
          </div>

          <div className="capture-form">
            <label className="extractor-field capture-query">
              <span>Searches</span>
              <textarea
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                rows={5}
                placeholder={
                  site === "custom"
                    ? "https://www.justdial.com/Mumbai/Restaurants\nhttps://example.com/search?q={q}&city={region}"
                    : "restaurants\ndentists\ngyms | Pune"
                }
              />
            </label>

            <div className="capture-folder-row">
              <label className="extractor-field capture-folder-field">
                <span>Save leads in folder</span>
                <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                  <option value="">Unfiled (no folder)</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}{folder.leadCount ? ` (${folder.leadCount})` : ""}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => { setNewFolderOpen((v) => !v); setError(""); }}
              >
                {newFolderOpen ? "Cancel" : "+ New folder"}
              </button>
            </div>

            {newFolderOpen && (
              <div className="capture-folder-create">
                <input
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void createFolder(); }}
                  placeholder="Folder name e.g. Restaurants Mumbai"
                  maxLength={80}
                  autoFocus
                />
                <button type="button" className="btn btn-primary" onClick={() => void createFolder()} disabled={folderSaving || !newFolderName.trim()}>
                  {folderSaving ? "Creating…" : "Create & select"}
                </button>
              </div>
            )}

            <div className="capture-grid">
              <label className="extractor-field">
                <span>Source</span>
                <select value={site} onChange={(e) => setSite(e.target.value)}>
                  {SITES.map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </select>
              </label>

              <label className="extractor-field">
                <span>City / region</span>
                <input
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder={site === "custom" ? "Fills {region} in the URL" : "Mumbai, Pune"}
                />
              </label>

              <label className="extractor-field">
                <span>Scroll steps</span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={scrollSteps}
                  disabled={ultimateScroll}
                  title={ultimateScroll ? "Ultimate scroll is on; it scrolls until the target is reached or page ends." : undefined}
                  onChange={(e) => setScrollSteps(e.target.value)}
                />
              </label>

              <label className="extractor-field">
                <span>Gap (s)</span>
                <input
                  type="number"
                  min={4}
                  max={60}
                  value={gapSeconds}
                  onChange={(e) => setGapSeconds(e.target.value)}
                />
              </label>

              <label className="extractor-field">
                <span>Stop at phones</span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={50}
                  value={targetPhones}
                  onChange={(e) => setTargetPhones(e.target.value)}
                />
              </label>

              <label className="extractor-field">
                <span>Stop at emails</span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={10}
                  value={targetEmails}
                  onChange={(e) => setTargetEmails(e.target.value)}
                />
              </label>
            </div>

            <div className="capture-checks">
              <label className="extractor-check">
                <input type="checkbox" checked={ultimateScroll} onChange={(e) => setUltimateScroll(e.target.checked)} />
                Ultimate scroll — keep scrolling until phone/email target is reached or page ends
              </label>
              <label className="extractor-check">
                <input type="checkbox" checked={deepMaps} onChange={(e) => setDeepMaps(e.target.checked)} />
                Open each Maps result to read its phone (slower, essential)
              </label>
              <label className="extractor-check">
                <input type="checkbox" checked={activeTab} onChange={(e) => setActiveTab(e.target.checked)} />
                Focus each tab while it works (more reliable, stops you using Chrome)
              </label>
            </div>

            <div className="capture-submit">
              <button type="button" className="btn btn-primary" onClick={start} disabled={starting || !raw.trim()}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M8 5l11 7-11 7V5z" />
                </svg>
                {starting ? "Queuing…" : "Start Capture"}
              </button>
              <span className="capture-submit-note">
                Only mobile numbers are stored; landlines come back as rejections.
              </span>
            </div>
          </div>
        </section>

        <aside className="capture-side">
          <section className="capture-side-card capture-connection-card">
            <span className="capture-chrome-icon" aria-hidden="true" />
            <div className="capture-connection-copy">
              <h3>
                {online
                  ? "Extension Connected"
                  : devices.length > 0
                    ? "Extension Not Responding"
                    : "Extension Not Installed"}
              </h3>
              <p>
                {online
                  ? "Queued searches start automatically."
                  : devices.length > 0
                    ? `Open Chrome. Last seen ${fmtAgo(devices[0]?.lastSeenAt)}.`
                    : "Install it once from Extension Setup."}
              </p>
            </div>
            <span className={`capture-connection-badge ${online ? "is-live" : devices.length ? "is-warn" : ""}`}>
              {online ? "Connected" : devices.length ? "Waiting" : "Setup"}
            </span>
          </section>

          <section className="capture-side-card">
            <div className="capture-side-head">
              <div>
                <h3>Recent Runs</h3>
                <p>Latest captures from Chrome</p>
              </div>
              <button type="button" className="capture-view-all" onClick={() => onViewAll?.()}>
                View All →
              </button>
            </div>

            {runs.length === 0 ? (
              <p className="capture-empty">No runs yet. Start a capture to see progress here.</p>
            ) : (
              <div>
                {runs.slice(0, 4).map((run) => {
                  const jobs = jobsByRun[run.id] || [];
                  const isOpen = Boolean(expanded[run.id]);
                  const siteName =
                    run.site === "google_maps"
                      ? "Google Maps"
                      : run.site === "bing_search"
                        ? "Bing"
                        : "Custom URL";
                  const siteMark =
                    run.site === "google_maps" ? "G" : run.site === "bing_search" ? "B" : "↗";
                  return (
                    <article className="capture-recent" key={run.id}>
                      <div className="capture-recent-head">
                        <div className="capture-recent-title">
                          <span className={`capture-source-icon is-${run.site}`}>{siteMark}</span>
                          <div>
                            <strong>{siteName}{run.region ? ` · ${run.region}` : ""}</strong>
                            <span className="capture-recent-time">
                              {fmtDate(run.createdAt)}
                              {run.requestedByName ? ` · ${run.requestedByName}` : ""}
                            </span>
                          </div>
                        </div>
                        <StatusPill status={run.status} />
                      </div>

                      {run.message && <p className="capture-recent-message">{run.message}</p>}
                      <ProgressBar run={run} now={now} />

                      <div className="capture-recent-stats">
                        <span><b>{run.rowsCaptured}</b> rows</span>
                        <span><b>{run.phonesCaptured}</b> phones</span>
                        {run.cancelRequested && run.status !== "stopped" && (
                          <span>Stopping…</span>
                        )}
                      </div>

                      <div className="capture-recent-actions">
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => viewLeads(run)}
                          disabled={run.rowsCaptured === 0}
                          title={run.rowsCaptured === 0 ? "No saved rows yet" : "Open the leads this run saved"}
                        >
                          View leads
                        </button>
                        <button type="button" className="btn btn-outline" onClick={() => toggleExpand(run.id)}>
                          {isOpen ? "Hide searches" : "Searches"}
                        </button>
                        {(run.status === "queued" || run.status === "claimed" || run.status === "running") && (
                          <button type="button" className="btn btn-outline capture-danger" onClick={() => cancel(run)}>
                            Cancel
                          </button>
                        )}
                        {(run.status === "done" || run.status === "stopped" || run.status === "failed") && (
                          <button type="button" className="btn btn-outline capture-danger" onClick={() => remove(run)}>
                            Delete
                          </button>
                        )}
                      </div>

                      {isOpen && (
                        <div className="capture-jobs">
                          {jobs.length === 0 ? (
                            <div className="capture-recent-message">Loading searches…</div>
                          ) : (
                            jobs.map((job) => {
                              const style = JOB_STATUS_STYLE[job.status] || JOB_STATUS_STYLE.pending;
                              return (
                                <div className="capture-job" key={job.position}>
                                  <span className="capture-job-copy">
                                    <span className={`capture-job-status is-${job.status}`}>{style.label}</span>
                                    {job.label}
                                    {job.error && <span className="capture-job-error"> — {job.error}</span>}
                                  </span>
                                  <span className="capture-job-meta">
                                    {job.rows} rows · {job.phones} phones
                                  </span>
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
