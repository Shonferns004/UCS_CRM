import { useState, useEffect } from 'react'
import { Search, Trash2, Plus, ChevronLeft, ChevronRight, X, Building2 } from 'lucide-react'
import { api } from '../api/auth'
import { deptLabel } from '../../../lib/labels'
import './workersNew.css'

const PAGE_SIZES = [10, 20, 50, 100]

// Salaries on this page are always shown in full. The 4-digit access-code lock
// that masks them elsewhere in the app is deliberately not applied here.
const fmtSalary = (amount) => `₹${parseFloat(amount).toLocaleString('en-IN')}`

const initialsOf = (name) => String(name || '?')
  .trim()
  .split(/\s+/)
  .filter(Boolean)
  .slice(0, 2)
  .map((part) => part[0])
  .join('')
  .toUpperCase() || '?'

const pageNumbers = (current, total) => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const out = new Set([1, total, current, current - 1, current + 1])
  if (current <= 3) [2, 3, 4].forEach((n) => out.add(n))
  if (current >= total - 2) [total - 1, total - 2, total - 3].forEach((n) => out.add(n))
  const sorted = [...out].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b)
  const list = []
  let prev = 0
  for (const n of sorted) {
    if (prev && n - prev > 1) list.push('…')
    list.push(n)
    prev = n
  }
  return list
}

export default function Workers({ onViewWorker }) {
  const [workers, setWorkers] = useState([])
  const [ngos, setNgos] = useState([])
  const [filterNgo, setFilterNgo] = useState('')
  const [filterDept, setFilterDept] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)

  const [causes, setCauses] = useState([])
  const [ngoForm, setNgoForm] = useState({ name: '', code: '', address: '', registration_no: '' })
  const [showNgoForm, setShowNgoForm] = useState(false)
  const [causeForm, setCauseForm] = useState({ ngo_id: '', name: '', description: '' })
  const [showCauseForm, setShowCauseForm] = useState(false)

  const load = () => {
    api('/workers').then(setWorkers).catch(e => setErr(e.message)).finally(() => setLoading(false))
    api('/ngos').then(setNgos).catch((err) => { console.error('Error:', err.message); })
    api('/causes').then(setCauses).catch((err) => { console.error('Error:', err.message); })
  }
  useEffect(load, [])

  const openNewNgo = () => { setNgoForm({ name: '', code: '', address: '', registration_no: '' }); setShowNgoForm(true) }
  const saveNgo = async () => {
    setErr('')
    try {
      await api('/ngos', { method: 'POST', body: JSON.stringify(ngoForm) })
      setShowNgoForm(false); load()
    } catch (e) { setErr(e.message) }
  }
  const openNewCause = () => { setCauseForm({ ngo_id: '', name: '', description: '' }); setShowCauseForm(true) }
  const saveCause = async () => {
    setErr('')
    try {
      await api('/causes', { method: 'POST', body: JSON.stringify(causeForm) })
      setShowCauseForm(false); load()
    } catch (e) { setErr(e.message) }
  }

  const remove = async (id) => {
    if (!confirm('Delete this worker?')) return
    try { await api(`/workers/${id}`, { method: 'DELETE' }); load() }
    catch (e) { setErr(e.message) }
  }

  const HIDE_DEPTS = ['hr-recruitment', 'hr recruitment', 'hr_recruitment', 'hrrecruitment']
  const depts = [...new Set(workers.map(w => w.department).filter(Boolean))]
    .filter(d => !HIDE_DEPTS.includes(d.toLowerCase().trim()))

  const filtered = workers.filter(w => {
    if (filterNgo && String(w.ngo_id) !== filterNgo) return false
    if (filterDept && w.department !== filterDept) return false
    if (search) {
      const s = search.toLowerCase()
      if (!(w.name || '').toLowerCase().includes(s) && !(w.login_id || '').toLowerCase().includes(s)) return false
    }
    return true
  })

  useEffect(() => { setPage(1) }, [filterNgo, filterDept, search, pageSize])

  const totalPages = Math.ceil(filtered.length / pageSize) || 1
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize)
  const startIdx = filtered.length ? (page - 1) * pageSize + 1 : 0
  const endIdx = Math.min(page * pageSize, filtered.length)
  const pages = pageNumbers(page, totalPages)

  const nameKeyDown = (e, id) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onViewWorker(id) }
  }

  return (
    <div className="sa-vol-page">
      <header className="sa-vol-head">
        <div className="sa-vol-head-copy">
          <div className="sa-vol-eyebrow-row">
            <span className="sa-vol-eyebrow">Super Admin · Directory</span>
            <span className="sa-vol-eyebrow-dot">·</span>
            <span className="sa-vol-count">
              {loading ? <span className="sa-vol-sk" style={{ width: 48, height: 10 }} /> : `${workers.length} total`}
            </span>
          </div>
          <h1>Volunteers</h1>
          <p>Manage FRO roster, NGO assignments, monthly salaries, and attendance records.</p>
        </div>
        <div className="sa-vol-head-actions">
          <button type="button" className="sa-vol-btn" onClick={openNewNgo}>
            <Plus size={15} />
            <span>Add NGO</span>
          </button>
          <button type="button" className="sa-vol-btn is-primary" onClick={openNewCause}>
            <Plus size={15} />
            <span>Add Cause</span>
          </button>
        </div>
      </header>

      {err && <div className="sa-vol-error">{err}</div>}

      <section className="sa-vol-filters" aria-label="Volunteer filters">
        <div className="sa-vol-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search name / login_id..."
            aria-label="Search volunteers"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          />
        </div>
        <select
          className="sa-vol-select"
          value={filterNgo}
          aria-label="Filter by NGO"
          onChange={(e) => { setFilterNgo(e.target.value); setPage(1) }}
        >
          <option value="">All NGOs</option>
          {ngos.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
        <select
          className="sa-vol-select"
          value={filterDept}
          aria-label="Filter by Department"
          onChange={(e) => { setFilterDept(e.target.value); setPage(1) }}
        >
          <option value="">All Departments</option>
          {depts.map(d => <option key={d} value={d}>{deptLabel(d)}</option>)}
        </select>
      </section>

      <section className="sa-vol-card" aria-label="Volunteers table">
        <div className="sa-vol-table-scroll">
          <table className="sa-vol-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Login ID</th>
                <th>Department</th>
                <th>NGO</th>
                <th>Salary</th>
                <th>Status</th>
                <th className="is-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 8 }).map((_, i) => (
                <tr key={`sk-${i}`} className="is-skeleton" aria-hidden="true">
                  <td>
                    <div className="sa-vol-name-cell">
                      <span className="sa-vol-sk is-round" style={{ width: 32, height: 32 }} />
                      <span className="sa-vol-sk" style={{ width: i % 2 ? 96 : 120, height: 12 }} />
                    </div>
                  </td>
                  <td><span className="sa-vol-sk" style={{ width: 130, height: 11 }} /></td>
                  <td><span className="sa-vol-sk" style={{ width: 40, height: 11 }} /></td>
                  <td><span className="sa-vol-sk" style={{ width: 44, height: 11 }} /></td>
                  <td><span className="sa-vol-sk" style={{ width: 58, height: 12 }} /></td>
                  <td><span className="sa-vol-sk is-round" style={{ width: 68, height: 22 }} /></td>
                  <td className="is-right"><span className="sa-vol-sk" style={{ width: 68, height: 28 }} /></td>
                </tr>
              ))}
              {!loading && paginated.map(w => {
                const ngo = ngos.find(n => n.id === w.ngo_id)
                const active = w.is_active !== false
                return (
                  <tr key={w.id} className="sa-vol-row" onClick={() => onViewWorker(w.id)}>
                    <td>
                      <div className="sa-vol-name-cell">
                        <span className="sa-vol-avatar" aria-hidden="true">{initialsOf(w.name)}</span>
                        <a
                          className="sa-vol-name"
                          role="button"
                          tabIndex={0}
                          onClick={(e) => { e.stopPropagation(); onViewWorker(w.id) }}
                          onKeyDown={(e) => nameKeyDown(e, w.id)}
                        >
                          {w.name || '—'}
                        </a>
                      </div>
                    </td>
                    <td><span className="sa-vol-login">{w.login_id || '—'}</span></td>
                    <td>
                      {deptLabel(w.department) || '—'}
                      {w.is_digital_head && (
                        <span style={{ marginLeft: 6, display: 'inline-block', padding: '1px 7px', borderRadius: 999, background: '#ede9fe', color: '#5b21b6', fontSize: 10.5, fontWeight: 700, verticalAlign: 'middle' }}>Digital Head</span>
                      )}
                      {w.is_test && (
                        <span style={{ marginLeft: 6, display: 'inline-block', padding: '1px 7px', borderRadius: 999, background: '#f3f4f6', color: '#4b5563', fontSize: 10.5, fontWeight: 700, verticalAlign: 'middle' }}>Test</span>
                      )}
                    </td>
                    <td>{ngo?.name || '—'}</td>
                    <td className="sa-vol-salary">{w.salary ? fmtSalary(w.salary) : '—'}</td>
                    <td>
                      <span className={`sa-vol-status ${active ? 'is-active' : 'is-inactive'}`}>
                        <span className="sa-vol-status-dot" aria-hidden="true" />
                        <span>{active ? 'Active' : 'Inactive'}</span>
                      </span>
                    </td>
                    <td className="is-right">
                      <button
                        type="button"
                        className="sa-vol-del"
                        onClick={(e) => { e.stopPropagation(); remove(w.id) }}
                      >
                        <Trash2 size={14} />
                        <span>Delete</span>
                      </button>
                    </td>
                  </tr>
                )
              })}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="sa-vol-empty">No volunteers found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {!loading && (
          <div className="sa-vol-foot">
            <div className="sa-vol-foot-left">
              <span className="sa-vol-showing">
                Showing <strong>{startIdx}–{endIdx}</strong> of <strong>{filtered.length}</strong> volunteers
              </span>
              <select
                aria-label="Rows per page"
                className="sa-vol-pagesize"
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }}
              >
                {PAGE_SIZES.map(s => <option key={s} value={s}>{s} / page</option>)}
              </select>
            </div>

            <nav className="sa-vol-pager" aria-label="Pagination">
              <button
                type="button"
                className="sa-vol-pagebtn is-nav"
                disabled={page === 1}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} />
                <span>Prev</span>
              </button>
              {pages.map((p, i) => (
                p === '…' ? (
                  <span key={`gap-${i}`} className="sa-vol-ellipsis">…</span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    aria-current={p === page ? 'page' : undefined}
                    className={`sa-vol-pagebtn is-num${p === page ? ' is-current' : ''}`}
                    onClick={() => setPage(p)}
                  >
                    {p}
                  </button>
                )
              ))}
              <button
                type="button"
                className="sa-vol-pagebtn is-nav is-next"
                disabled={page === totalPages}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </nav>
          </div>
        )}
      </section>

      {showNgoForm && (
        <div className="sa-vol-modal-overlay" onClick={() => setShowNgoForm(false)}>
          <div className="sa-vol-modal" role="dialog" aria-modal="true" aria-label="Add NGO" onClick={(e) => e.stopPropagation()}>
            <div className="sa-vol-modal-head">
              <div>
                <span className="sa-vol-modal-kicker">Directory</span>
                <h2>Add NGO</h2>
              </div>
              <button type="button" className="sa-vol-modal-close" onClick={() => setShowNgoForm(false)} aria-label="Close modal">
                <X size={17} />
              </button>
            </div>
            <div className="sa-vol-modal-body">
              <div className="sa-vol-modal-section-label">Existing NGOs</div>
              <div className="sa-vol-entity-list">
                {ngos.length === 0 ? (
                  <div className="sa-vol-entity-empty">No NGOs yet</div>
                ) : ngos.map(n => (
                  <div key={n.id} className="sa-vol-entity-row">
                    <span className="sa-vol-entity-ico"><Building2 size={15} /></span>
                    <div className="sa-vol-entity-copy">
                      <strong>{n.name}</strong>
                      <span>
                        {n.code ? <em>{n.code}</em> : null}
                        {n.registration_no ? ` · ${n.registration_no}` : ''}
                      </span>
                    </div>
                    <span className={`sa-vol-entity-pill${n.is_active !== false ? ' is-active' : ''}`}>
                      {n.is_active !== false ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="sa-vol-modal-section-label">Add new NGO</div>
              <div className="sa-vol-form-grid">
                <label className="sa-vol-field">
                  <span>Name</span>
                  <input value={ngoForm.name} onChange={e => setNgoForm({ ...ngoForm, name: e.target.value })} placeholder="e.g. BSCT" />
                </label>
                <label className="sa-vol-field">
                  <span>Code</span>
                  <input value={ngoForm.code} onChange={e => setNgoForm({ ...ngoForm, code: e.target.value })} placeholder="e.g. BSCT" />
                </label>
              </div>
              <label className="sa-vol-field">
                <span>Registration No.</span>
                <input value={ngoForm.registration_no} onChange={e => setNgoForm({ ...ngoForm, registration_no: e.target.value })} />
              </label>
              <label className="sa-vol-field">
                <span>Address</span>
                <textarea rows={2} value={ngoForm.address} onChange={e => setNgoForm({ ...ngoForm, address: e.target.value })} />
              </label>
            </div>
            <div className="sa-vol-modal-foot">
              <button type="button" className="sa-vol-btn" onClick={() => setShowNgoForm(false)}>Cancel</button>
              <button type="button" className="sa-vol-btn is-primary" onClick={saveNgo}>Save</button>
            </div>
          </div>
        </div>
      )}

      {showCauseForm && (
        <div className="sa-vol-modal-overlay" onClick={() => setShowCauseForm(false)}>
          <div className="sa-vol-modal" role="dialog" aria-modal="true" aria-label="Add Cause" onClick={(e) => e.stopPropagation()}>
            <div className="sa-vol-modal-head">
              <div>
                <span className="sa-vol-modal-kicker">Directory</span>
                <h2>Add Cause</h2>
              </div>
              <button type="button" className="sa-vol-modal-close" onClick={() => setShowCauseForm(false)} aria-label="Close modal">
                <X size={17} />
              </button>
            </div>
            <div className="sa-vol-modal-body">
              <div className="sa-vol-modal-section-label">Existing Causes</div>
              <div className="sa-vol-entity-list">
                {causes.length === 0 ? (
                  <div className="sa-vol-entity-empty">No causes yet</div>
                ) : causes.map(c => (
                  <div key={c.id} className="sa-vol-entity-row">
                    <span className="sa-vol-entity-ico is-cause">{c.name?.charAt(0)?.toUpperCase() || 'C'}</span>
                    <div className="sa-vol-entity-copy">
                      <strong>{c.name}</strong>
                      <span>{ngos.find(n => n.id === c.ngo_id)?.name || '—'}</span>
                    </div>
                    <span className={`sa-vol-entity-pill${c.is_active !== false ? ' is-active' : ''}`}>
                      {c.is_active !== false ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="sa-vol-modal-section-label">Add new cause</div>
              <label className="sa-vol-field">
                <span>NGO</span>
                <select value={causeForm.ngo_id} onChange={e => setCauseForm({ ...causeForm, ngo_id: e.target.value })}>
                  <option value="">— Select NGO —</option>
                  {ngos.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
              <label className="sa-vol-field">
                <span>Cause Name</span>
                <input value={causeForm.name} onChange={e => setCauseForm({ ...causeForm, name: e.target.value })} />
              </label>
              <label className="sa-vol-field">
                <span>Description</span>
                <textarea rows={2} value={causeForm.description} onChange={e => setCauseForm({ ...causeForm, description: e.target.value })} />
              </label>
            </div>
            <div className="sa-vol-modal-foot">
              <button type="button" className="sa-vol-btn" onClick={() => setShowCauseForm(false)}>Cancel</button>
              <button type="button" className="sa-vol-btn is-primary" onClick={saveCause}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
