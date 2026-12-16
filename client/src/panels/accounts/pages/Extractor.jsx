import { useCallback, useEffect, useMemo, useState } from "react";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { apiGet, apiGetBlob, apiPost } from "../api/auth";
import { getToken } from "../../../api/auth";
import { EXPORT_FORMATS } from "../data/extractorExport";
import CaptureRuns from "./extractor/CaptureRuns";
import "./Extractor.css";

const PAGE_SIZES = [25, 50, 100];

const LEAD_STATUSES = [
  { id: "new", label: "New" },
  { id: "not_contacted", label: "Not contacted" },
  { id: "contacted", label: "Contacted" },
  { id: "interested", label: "Interested" },
  { id: "follow_up", label: "Follow up" },
  { id: "converted", label: "Converted" },
  { id: "not_interested", label: "Not interested" },
  { id: "invalid", label: "Invalid" },
];

function pad2(value) {
  return String(value).padStart(2, "0");
}

/** dd/mm/yyyy, with optional HH:mm. */
function fmtDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Convert the dd/mm/yyyy the user types into the YYYY-MM-DD the API accepts. */
function ddmmyyyyToIso(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value || "").trim());
  if (!match) return "";
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return "";
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Convert the dd/mm/yyyy value used in filters into a Date for the picker. */
function ddmmyyyyToDate(value) {
  const iso = ddmmyyyyToIso(value);
  if (!iso) return null;
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** Date -> dd/mm/yyyy (the string the filter query understands). */
function dateToDdmmyyyy(date) {
  if (!date) return "";
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

const EMAIL_CHECK_REASONS = {
  smtp_ok: "Mail server accepted this mailbox.",
  invalid_syntax: "Invalid email format.",
  disposable_domain: "Disposable email domain.",
  no_mail_server: "Domain has no mail server (MX record).",
  mailbox_rejected: "Mailbox does not exist on the mail server.",
  mailbox_temp_rejected: "Mail server temporarily rejected the address.",
  mail_server_unreachable: "Mail server did not answer — sending would bounce.",
  validation_error: "Address could not be verified.",
};

const FILTER_LABELS = {
  q: "Search",
  category: "Category",
  status: "Status",
  batchId: "Batch",
  folderId: "Folder",
  hasPhone: "Has phone",
  hasEmail: "Has email",
  emailValid: "Email check",
  capturedFrom: "From",
  capturedTo: "To",
};

function StatusChip({ status }) {
  const label = (LEAD_STATUSES.find((s) => s.id === status) || { label: status || "New" }).label;
  return <span className={`extractor-status-chip is-${status || "new"}`}>{label}</span>;
}

function ExtractorKpi({ label, value, hint, icon, badge, badgeTone = "" }) {
  return (
    <div className="extractor-kpi">
      <span className="extractor-kpi-icon" aria-hidden="true">{icon}</span>
      <div className="extractor-kpi-copy">
        <div className="extractor-kpi-label">{label}</div>
        <div className="extractor-kpi-value-row">
          <span className="extractor-kpi-value">{value ?? "—"}</span>
          {badge && (
            <span className={`extractor-kpi-badge${badgeTone ? ` is-${badgeTone}` : ""}`}>
              {badge}
            </span>
          )}
        </div>
        {hint && <div className="extractor-kpi-hint">{hint}</div>}
      </div>
    </div>
  );
}

const EMPTY_FILTERS = {
  q: "",
  category: "",
  status: "",
  batchId: "",
  folderId: "",
  hasPhone: "",
  hasEmail: "",
  emailValid: "",
  capturedFrom: "",
  capturedTo: "",
};

export default function Extractor() {
  const [stats, setStats] = useState(null);
  const [folders, setFolders] = useState([]);
  const [categories, setCategories] = useState([]);
  const [leads, setLeads] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(EMPTY_FILTERS);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [statusInfo, setStatusInfo] = useState(null);
  const [extensionOnline, setExtensionOnline] = useState(null);
  const [emailFinder, setEmailFinder] = useState(null);
  const [emailValidation, setEmailValidation] = useState(null);
  const [exporting, setExporting] = useState("");
  const [downloading, setDownloading] = useState(false);

  const queryString = useCallback(
    (extra = {}, source = appliedFilters) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries({ ...source, ...extra })) {
        if (value === "" || value === null || value === undefined) continue;
        if (key === "capturedFrom" || key === "capturedTo") {
          const iso = ddmmyyyyToIso(value);
          if (iso) params.set(key, iso);
          continue;
        }
        params.set(key, value);
      }
      return params.toString();
    },
    [appliedFilters],
  );

  const loadStats = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/leads/stats");
      setStats(data);
    } catch (e) {
      setError(e?.message || "Failed to load stats");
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

  const loadCategories = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/leads/categories");
      setCategories(data?.categories || []);
    } catch {
      // The filter is a convenience; a failure here must not block the list.
      setCategories([]);
    }
  }, []);

  const loadLeads = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = queryString({ page, pageSize });
      const data = await apiGet(`/accounts/extractor/leads?${qs}`);
      setLeads(data?.results || []);
      setTotal(data?.total || 0);
    } catch (e) {
      setError(e?.message || "Failed to load leads");
      setLeads([]);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, queryString]);

  const loadEmailStatus = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/emails/status");
      setEmailFinder(data);
    } catch {
      // The finder is optional; a status failure must not block the page.
    }
  }, []);

  const loadEmailValidation = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/emails/validate/status");
      setEmailValidation(data);
    } catch {
      // Validation is optional; a status failure must not block the page.
    }
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const data = await apiGet("/accounts/extractor/status");
      setStatusInfo(data);
    } catch (e) {
      setStatusInfo({ ok: false, message: e?.message || "Backend not reachable" });
    }
  }, []);

  // The extension is a one-time setup. Once a device is polling, hide the
  // setup card; it only returns if the extension stops responding.
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const data = await apiGet("/accounts/extractor/runs?limit=1");
        if (alive) setExtensionOnline(Boolean(data?.online));
      } catch {
        if (alive) setExtensionOnline(false);
      }
    };
    void check();
    const timer = setInterval(check, 30000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    loadStats();
    loadCategories();
    loadFolders();
    const folderTimer = setInterval(loadFolders, 15000);
    return () => clearInterval(folderTimer);
  }, [loadCategories, loadFolders, loadStats]);

  useEffect(() => {
    loadLeads();
  }, [loadLeads]);

  useEffect(() => {
    if (extensionOnline === false) loadStatus();
  }, [extensionOnline, loadStatus]);

  useEffect(() => {
    loadEmailStatus();
    loadEmailValidation();
    const timer = setInterval(() => {
      loadEmailStatus();
      loadEmailValidation();
    }, 15000);
    return () => clearInterval(timer);
  }, [loadEmailStatus, loadEmailValidation]);

  useEffect(() => {
    if (!emailFinder?.running) return undefined;
    const timer = setInterval(async () => {
      try {
        const data = await apiGet("/accounts/extractor/emails/status");
        setEmailFinder(data);
        if (!data?.running) {
          const run = data?.lastRun;
          setNotice(
            run
              ? `Email finder finished: ${run.found ?? 0} found, ${run.notFound ?? 0} not found, ${run.errors ?? 0} errors.`
              : "Email finder finished.",
          );
          loadLeads();
          loadStats();
          loadCategories();
        }
      } catch {
        // Next poll retries.
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [emailFinder?.running, loadCategories, loadLeads, loadStats]);

  useEffect(() => {
    if (!emailValidation?.running) return undefined;
    const timer = setInterval(async () => {
      try {
        const data = await apiGet("/accounts/extractor/emails/validate/status");
        setEmailValidation(data);
        if (!data?.running) {
          const run = data?.lastRun;
          setNotice(
            run
              ? `Email validation finished: ${run.valid ?? 0} valid, ${run.invalid ?? 0} invalid.`
              : "Email validation finished.",
          );
          loadLeads();
          loadStats();
        }
      } catch {
        // Next poll retries.
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [emailValidation?.running, loadLeads, loadStats]);

  const applyFilter = (key, value) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setAppliedFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  // Typing should feel instant but must not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedFilters((f) => (f.q === filters.q ? f : { ...f, q: filters.q }));
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [filters.q]);

  // Same for the DD/MM/YYYY boxes: a half-typed date is not a filter.
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedFilters((f) =>
        f.capturedFrom === filters.capturedFrom && f.capturedTo === filters.capturedTo
          ? f
          : { ...f, capturedFrom: filters.capturedFrom, capturedTo: filters.capturedTo },
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [filters.capturedFrom, filters.capturedTo]);

  const clearFilter = (key) => {
    setFilters((f) => ({ ...f, [key]: "" }));
    setAppliedFilters((f) => ({ ...f, [key]: "" }));
    setPage(1);
  };

  const resetFilters = () => {
    setFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setPage(1);
  };

  /** Jump from a capture run to exactly the leads it saved. */
  const openLeadsForBatches = (batchIds) => {
    const value = (batchIds || []).filter(Boolean).slice(0, 50).join(",");
    const next = { ...EMPTY_FILTERS, batchId: value };
    setFilters(next);
    setAppliedFilters(next);
    setPage(1);
    scrollTo("extractor-leads");
  };

  const exportCsv = async (format, overrideFilters) => {
    const source = overrideFilters ?? appliedFilters;
    const scopeLabel = overrideFilters ? "all" : "filtered";
    setExporting(format);
    setError("");
    try {
      const qs = queryString({ format }, source);
      const blob = await apiGetBlob(`/accounts/extractor/leads/export?${qs}`);
      const now = new Date();
      const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
      saveBlob(blob, `ucs-extractor-leads-${format}-${scopeLabel}-${stamp}.csv`);
      setNotice(
        `Exported ${scopeLabel} ${format === "full" ? "full details" : "WhatsApp-ready"} CSV.`,
      );
    } catch (e) {
      setError(e?.message || "Export failed");
    } finally {
      setExporting("");
    }
  };

  const selectedFolder = folders.find((folder) => folder.id === appliedFilters.folderId) || null;

  const downloadFolderExcel = async () => {
    if (!selectedFolder) return;
    setExporting("folder");
    setError("");
    try {
      const blob = await apiGetBlob(`/accounts/extractor/folders/${selectedFolder.id}/export.xlsx`);
      saveBlob(blob, `extractor-${selectedFolder.name.replace(/[^\w -]+/g, "").trim() || "folder"}.xlsx`);
      setNotice(`Downloaded Excel for folder "${selectedFolder.name}".`);
    } catch (e) {
      setError(e?.message || "Could not download the folder Excel.");
    } finally {
      setExporting("");
    }
  };

  const downloadExtension = async () => {
    setDownloading(true);
    setError("");
    try {
      const token = getToken("ucs");
      const base = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/+$/, "");
      const res = await fetch(`${base}/accounts/extractor/extension.zip`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `Download failed (${res.status})`);
      }
      saveBlob(await res.blob(), "ucs-extractor-capture.zip");
      setNotice("Extension package downloaded. Unzip it and load it in Chrome.");
    } catch (e) {
      setError(e?.message || "Could not download the extension package");
    } finally {
      setDownloading(false);
    }
  };

  const startEmailFinder = async () => {
    setError("");
    setNotice("");
    try {
      const data = await apiPost("/accounts/extractor/emails/find", { limit: 25, scope: "pending" });
      if (data?.started) {
        setNotice(`Finding emails for ${data.queued} lead${data.queued === 1 ? "" : "s"} in the background…`);
      } else {
        setNotice(data?.message || "No leads are waiting for an email.");
      }
      await loadEmailStatus();
    } catch (e) {
      setError(e?.message || "Could not start the email finder.");
    }
  };

  const startEmailValidation = async () => {
    setError("");
    setNotice("");
    try {
      const data = await apiPost("/accounts/extractor/emails/validate", { limit: 500 });
      if (data?.started) {
        setNotice(`Validating ${data.queued} email${data.queued === 1 ? "" : "s"} in the background…`);
      } else {
        setNotice(data?.message || "No unchecked emails to validate.");
      }
      await loadEmailValidation();
    } catch (e) {
      setError(e?.message || "Could not start email validation.");
    }
  };

  const emailCheckLabel = (lead) => {
    if (!lead.email) return "";
    const title = EMAIL_CHECK_REASONS[lead.emailValidationReason] || lead.emailValidationReason || undefined;
    if (lead.emailValid === true) return { text: "Valid", tone: "is-valid", title };
    if (lead.emailValid === false) return { text: "Invalid", tone: "is-invalid", title };
    return { text: "Unchecked", tone: "is-pending", title };
  };

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const activeFilterCount = useMemo(
    () => Object.values(appliedFilters).filter((v) => v !== "").length,
    [appliedFilters],
  );

  const scrollTo = (id) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="extractor-page">
      <svg className="extractor-wave" viewBox="0 0 900 220" fill="none" aria-hidden="true">
        <path d="M0 138c92-45 142 18 228 5s129-73 224-59 132 70 226 48 142-51 222-18" stroke="#8b5cf6" strokeWidth="1.1" opacity=".45" />
        <path d="M0 158c92-45 142 18 228 5s129-73 224-59 132 70 226 48 142-51 222-18" stroke="#a78bfa" strokeWidth="1.1" opacity=".28" />
        <path d="M0 178c92-45 142 18 228 5s129-73 224-59 132 70 226 48 142-51 222-18" stroke="#c4b5fd" strokeWidth="1.1" opacity=".2" />
      </svg>

      <header className="extractor-head">
        <div className="extractor-head-copy">
          <h1 className="extractor-title">
            Extractor <span className="extractor-title-accent">Lead Engine</span>
          </h1>
          <p className="extractor-sub">
            Capture business listings from Chrome, review the mobile-ready leads, and send the
            right ones to WhatsApp or email.
          </p>
        </div>
      </header>

      {error && <div className="extractor-banner is-error">{error}</div>}
      {notice && !error && <div className="extractor-banner is-notice">{notice}</div>}

      <div className="extractor-kpis">
            <ExtractorKpi
              label="Total Captures"
              value={stats?.total ?? "—"}
              hint="All captured businesses"
              badge="All time"
              badgeTone="purple"
              icon={
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <ellipse cx="12" cy="5" rx="8" ry="3" />
                  <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
                  <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
                </svg>
              }
            />
            <ExtractorKpi
              label="Phones Found"
              value={stats?.withPhone ?? "—"}
              hint="Mobile numbers on file"
              badge="Mobile"
              badgeTone="green"
              icon={
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.7.6 2.5a2 2 0 0 1-.5 2.1L8 9.5a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.5c.8.3 1.6.5 2.5.6a2 2 0 0 1 1.7 2z" />
                </svg>
              }
            />
            <ExtractorKpi
              label="Emails Found"
              value={stats?.withEmail ?? "—"}
              hint={
                emailValidation?.counts
                  ? `${emailValidation.counts.valid ?? 0} valid · ${emailValidation.counts.invalid ?? 0} invalid`
                  : "Email addresses on file"
              }
              badge="Email"
              badgeTone="purple"
              icon={
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M3 7l9 6 9-6" />
                </svg>
              }
            />
            <ExtractorKpi
              label="Captured Today"
              value={stats?.capturedToday ?? "—"}
              hint="Since midnight"
              badge="Today"
              icon={
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2" />
                  <path d="M16 2v4M8 2v4M3 10h18" />
                </svg>
              }
            />
            <ExtractorKpi
              label="Last 7 Days"
              value={stats?.captured7d ?? "—"}
              hint="Rolling week"
              badge="7 days"
              icon={
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M22 7l-8.5 8.5-5-5L2 17" />
                  <path d="M16 7h6v6" />
                </svg>
              }
            />
      </div>

      <div id="new-capture" className="extractor-capture">
        <CaptureRuns onViewLeads={openLeadsForBatches} onViewAll={() => scrollTo("extractor-leads")} />
      </div>

      <div className="extractor-folder-bar" aria-label="Lead folders">
        <button
          type="button"
          className={`extractor-folder-tab${appliedFilters.folderId === "" ? " is-active" : ""}`}
          onClick={() => applyFilter("folderId", "")}
        >
          All leads
        </button>
        <button
          type="button"
          className={`extractor-folder-tab${appliedFilters.folderId === "none" ? " is-active" : ""}`}
          onClick={() => applyFilter("folderId", "none")}
        >
          Unfiled
        </button>
        {folders.map((folder) => (
          <button
            key={folder.id}
            type="button"
            className={`extractor-folder-tab${appliedFilters.folderId === folder.id ? " is-active" : ""}`}
            onClick={() => applyFilter("folderId", folder.id)}
          >
            {folder.name}
            <span className="extractor-folder-count">{folder.leadCount}</span>
          </button>
        ))}
      </div>

      <section id="extractor-leads" className="extractor-panel" aria-label="Captured leads">
            <div className="extractor-panel-head">
              <div>
                <h2 className="extractor-panel-title">Captured leads</h2>
                <p className="extractor-panel-sub">
                  {loading
                    ? "Refreshing the list…"
                    : total === 0
                      ? "No leads in this view yet."
                      : `${total.toLocaleString()} lead${total === 1 ? "" : "s"} in the current view.`}
                </p>
              </div>
              <div className="extractor-actions">
                {selectedFolder && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={downloadFolderExcel}
                    disabled={exporting !== ""}
                  >
                    {exporting === "folder" ? "Preparing Excel…" : `Download Excel · ${selectedFolder.name}`}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={startEmailFinder}
                  disabled={emailFinder?.running || loading}
                  title="Visit each lead's website and look for a public contact email"
                >
                  {emailFinder?.running
                    ? `Finding emails… ${emailFinder?.lastRun?.processed ?? 0}/${emailFinder?.lastRun?.queued ?? 0}`
                    : "Find emails"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={startEmailValidation}
                  disabled={emailValidation?.running || loading}
                  title="Check email syntax, MX record and SMTP mailbox acceptance — unverified emails are never sent"
                >
                  {emailValidation?.running
                    ? `Validating… ${emailValidation?.lastRun?.processed ?? 0}/${emailValidation?.lastRun?.queued ?? 0}`
                    : "Validate emails"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => exportCsv("whatsapp")}
                  disabled={exporting !== "" || total === 0}
                  title="WhatsApp-ready CSV for the current filters"
                >
                  {exporting === "whatsapp" ? "Preparing…" : "WhatsApp CSV"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => exportCsv("full")}
                  disabled={exporting !== "" || total === 0}
                  title="Full-detail CSV for the current filters"
                >
                  {exporting === "full" ? "Preparing…" : "Full CSV"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => { loadLeads(); loadStats(); loadCategories(); }}
                  disabled={loading}
                >
                  {loading ? "Loading…" : "Refresh"}
                </button>
              </div>
            </div>

            <div className="extractor-filters">
              <label className="extractor-field is-search">
                <span>Search</span>
                <input
                  value={filters.q}
                  onChange={(e) => setFilters((f) => ({ ...f, q: e.target.value }))}
                  placeholder="Name, phone, address, website, email…"
                />
              </label>

              <label className="extractor-field">
                <span>Category</span>
                <select
                  value={filters.category}
                  onChange={(e) => applyFilter("category", e.target.value)}
                >
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.label} ({c.count})</option>
                  ))}
                </select>
              </label>

              <label className="extractor-field">
                <span>Status</span>
                <select
                  value={filters.status}
                  onChange={(e) => applyFilter("status", e.target.value)}
                >
                  <option value="">All statuses</option>
                  {LEAD_STATUSES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} ({stats?.byStatus?.[s.id] ?? 0})
                    </option>
                  ))}
                </select>
              </label>

              <label className="extractor-check">
                <input
                  type="checkbox"
                  checked={filters.hasPhone === "true"}
                  onChange={(e) => applyFilter("hasPhone", e.target.checked ? "true" : "")}
                />
                Mobile only
              </label>

              <label className="extractor-check">
                <input
                  type="checkbox"
                  checked={filters.hasEmail === "true"}
                  onChange={(e) => applyFilter("hasEmail", e.target.checked ? "true" : "")}
                />
                Has email
              </label>

              <label className="extractor-field">
                <span>Email check</span>
                <select
                  value={filters.emailValid}
                  onChange={(e) => applyFilter("emailValid", e.target.value)}
                >
                  <option value="">Any</option>
                  <option value="valid">Valid</option>
                  <option value="invalid">Invalid</option>
                  <option value="pending">Unchecked</option>
                </select>
              </label>

              <label className="extractor-field extractor-date">
                <span>Captured from</span>
                <DatePicker
                  selected={ddmmyyyyToDate(filters.capturedFrom)}
                  onChange={(date) => setFilters((f) => ({ ...f, capturedFrom: dateToDdmmyyyy(date) }))}
                  dateFormat="dd/MM/yyyy"
                  placeholderText="DD/MM/YYYY"
                  isClearable
                  showMonthDropdown
                  showYearDropdown
                  dropdownMode="select"
                  maxDate={new Date()}
                  calendarStartDay={1}
                  wrapperClassName="extractor-date"
                  className="extractor-date-input"
                />
              </label>

              <label className="extractor-field extractor-date">
                <span>Captured to</span>
                <DatePicker
                  selected={ddmmyyyyToDate(filters.capturedTo)}
                  onChange={(date) => setFilters((f) => ({ ...f, capturedTo: dateToDdmmyyyy(date) }))}
                  dateFormat="dd/MM/yyyy"
                  placeholderText="DD/MM/YYYY"
                  isClearable
                  showMonthDropdown
                  showYearDropdown
                  dropdownMode="select"
                  maxDate={new Date()}
                  calendarStartDay={1}
                  wrapperClassName="extractor-date"
                  className="extractor-date-input"
                />
              </label>

              <div className="extractor-field is-clear">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={resetFilters}
                  disabled={activeFilterCount === 0}
                >
                  Clear filters
                </button>
              </div>
            </div>

            {activeFilterCount > 0 && (
              <div className="extractor-chips">
                {Object.entries(appliedFilters)
                  .filter(([, value]) => value !== "")
                  .map(([key, value]) => (
                    <span className="extractor-chip" key={key}>
                      {FILTER_LABELS[key] || key}:{" "}
                      {key === "hasPhone"
                        ? "yes"
                        : key === "folderId"
                          ? value === "none"
                            ? "Unfiled"
                            : folders.find((folder) => folder.id === value)?.name || value
                          : value}
                      <button type="button" onClick={() => clearFilter(key)} title="Remove this filter">
                        ×
                      </button>
                    </span>
                  ))}
              </div>
            )}

            {appliedFilters.batchId ? (
              <div className="extractor-batch-note">
                <span>Showing leads from the selected capture run.</span>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setFilters((prev) => ({ ...prev, batchId: "" }));
                    setAppliedFilters((prev) => ({ ...prev, batchId: "" }));
                    setPage(1);
                  }}
                >
                  Show all leads
                </button>
              </div>
            ) : null}

            <div className="extractor-table-wrap">
              <table className="extractor-table">
                <thead>
                  <tr>
                    <th scope="col">Business</th>
                    <th scope="col">Phone</th>
                    <th scope="col">Email</th>
                    <th scope="col">Category</th>
                    <th scope="col">Captured</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((lead) => {
                    const emailCheck = emailCheckLabel(lead);
                    return (
                    <tr key={lead.id}>
                      <td>
                        <div className="extractor-business-name">{lead.displayName}</div>
                        {lead.address && (
                          <div className="extractor-business-address" title={lead.address}>
                            {lead.address}
                          </div>
                        )}
                      </td>
                      <td className="extractor-phone">{lead.phoneE164 || lead.phoneRaw || "—"}</td>
                      <td className="extractor-email">
                        {lead.email ? (
                          <>
                            <a href={`mailto:${lead.email}`} title={lead.email}>{lead.email}</a>
                            {emailCheck && (
                              <span
                                className={`extractor-email-tag ${emailCheck.tone}`}
                                title={emailCheck.title}
                              >
                                {emailCheck.text}
                              </span>
                            )}
                          </>
                        ) : "—"}
                      </td>
                      <td>{lead.categoryLabel || lead.category || "—"}</td>
                      <td className="extractor-muted-cell">{fmtDate(lead.capturedAt)}</td>
                      <td><StatusChip status={lead.leadStatus} /></td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {leads.length === 0 && !loading && (
              <div className="extractor-empty">
                <span className="extractor-empty-icon" aria-hidden="true">
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 4h18l-7 8v6l-4 2v-8L3 4z" />
                  </svg>
                </span>
                <h3>{activeFilterCount > 0 ? "No leads match these filters" : "No leads captured yet"}</h3>
                <p>
                  {activeFilterCount > 0
                    ? "Clear a filter or widen the date range to see more of your captured businesses."
                    : "Start a capture and the businesses will appear here with their mobile number and category."}
                </p>
                {activeFilterCount > 0 ? (
                  <button type="button" className="btn btn-outline" onClick={resetFilters}>
                    Clear filters
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary" onClick={() => scrollTo("new-capture")}>
                    Start a capture
                  </button>
                )}
              </div>
            )}

            <div className="extractor-pager">
              <button
                type="button"
                className="btn btn-outline"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span className="extractor-pager-label">
                Page {page} of {pageCount}
              </span>
              <span className="extractor-pager-spacer" />
              <select
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                aria-label="Leads per page"
              >
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} per page</option>)}
              </select>
              <button
                type="button"
                className="btn btn-outline"
                disabled={page >= pageCount || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          </section>

      {extensionOnline === false ? (
        <section className="extractor-setup-section">
        <div className="extractor-setup-grid">
          <section className="extractor-setup-card">
            <span className="extractor-setup-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3v12" />
                <path d="M7 10l5 5 5-5" />
                <path d="M5 21h14" />
              </svg>
            </span>
            <h2>Connect the Chrome extension</h2>
            <p>
              This is a one-time setup. Once Chrome connects, this setup card disappears and captures
              run in the background.
            </p>

            <div className="extractor-setup-actions">
              <button type="button" className="btn btn-primary" onClick={downloadExtension} disabled={downloading}>
                {downloading ? "Preparing…" : "Download extension"}
              </button>
              <button type="button" className="btn btn-outline" onClick={loadStatus}>
                Test connection
              </button>
            </div>

            <div
              className={`extractor-setup-status ${
                statusInfo?.ok ? "is-ok" : statusInfo ? "is-error" : ""
              }`}
            >
              {statusInfo?.ok
                ? `Backend ready · ${statusInfo.leads ?? 0} leads stored`
                : statusInfo?.message || "Connection not checked yet."}
            </div>

            <ol className="extractor-steps">
              <li>Download the zip and unzip it to a folder.</li>
              <li>Open <code>chrome://extensions</code> in Chrome.</li>
              <li>Turn on <b>Developer mode</b>.</li>
              <li>Click <b>Load unpacked</b> and choose the unzipped folder.</li>
              <li>Reload the CRM once. The connection card will update when it connects.</li>
            </ol>
          </section>

          <section className="extractor-setup-card">
            <h2>What happens next</h2>
            <p>
              The extension polls the CRM every 30 seconds, opens the pages you queued, reads the
              visible business rows, and saves only mobile numbers.
            </p>
            <div className="extractor-note">
              For Google Maps, the extension opens each place page to read the phone number, website
              and address. Up to 30 searches can run in one capture. If Chrome is closed, the run
              stays queued and starts when the extension is seen again.
            </div>
            <div className="extractor-note">
              The downloaded zip contains your CRM token in <code>config.js</code>. Do not share
              the folder. If the token expires, download a fresh package.
            </div>
          </section>
        </div>
        </section>
      ) : null}
    </div>
  );
}
