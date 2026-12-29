import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, AlertTriangle, Briefcase, Check, CheckCircle2, ChevronDown, Copy, Database,
  Eye, EyeOff, KeyRound, Loader2, Mail, Pencil, Phone, Plus, RefreshCw, Search, ShieldCheck,
  Trash2, UserCheck, UserPlus, UserRound, Users, UserX, X,
} from 'lucide-react';
import Avatar from '../Avatar.jsx';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { api } from '../../api.js';
import {
  copyToClipboard, formatChatTime, formatDateTime, generatePasswordClient, validatePasswordLocal,
} from '../../utils.js';

const DEFAULT_EMPLOYEE_PASSWORD = '123456';
const EMPTY_FORM = {
  name: '', email: '', phone: '', department: '', designation: '', password: '', status: 'active',
};

function employeeStatusChip(status) {
  return status === 'active'
    ? <span className="chip chip-green"><span className="status-dot on" />Active</span>
    : <span className="chip chip-red"><span className="status-dot off" />Suspended</span>;
}

export default function EmployeesView({ employees, loading, error, onChanged, onAuthFailure }) {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');

  const [formModal, setFormModal] = useState(null); // { mode: 'add' | 'edit', employee }
  const [form, setForm] = useState(EMPTY_FORM);
  const [showFormPassword, setShowFormPassword] = useState(false);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [credentials, setCredentials] = useState(null); // { title, subtitle, email, password }
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [rowBusy, setRowBusy] = useState('');
  const [rowError, setRowError] = useState('');

  // Main-database employee picker (workers table: name + login_id + department…)
  const [directory, setDirectory] = useState([]);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedWorker, setSelectedWorker] = useState(null);
  const [showInactive, setShowInactive] = useState(false);
  const pickerRef = useRef(null);

  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/[^\d]/g, '');
    return employees.filter((emp) => {
      if (statusFilter !== 'all' && emp.status !== statusFilter) return false;
      if (deptFilter !== 'all' && emp.department !== deptFilter) return false;
      if (!q) return true;
      return [emp.name, emp.email, emp.department, emp.designation, emp.phone]
        .some((v) => String(v || '').toLowerCase().includes(q))
        || (digits.length >= 3 && String(emp.phone || '').replace(/[^\d]/g, '').includes(digits));
    });
  }, [employees, search, statusFilter, deptFilter]);

  const activeCount = employees.filter((e) => e.status === 'active').length;
  const suspendedCount = employees.filter((e) => e.status === 'suspended').length;

  const loadDirectory = async () => {
    setDirectoryLoading(true);
    setDirectoryError('');
    try {
      const data = await api('/admin/directory');
      setDirectory(data.employees || []);
    } catch (err) {
      if (!onAuthFailure(err)) setDirectoryError(err.message || 'Could not load employees from the database.');
    } finally {
      setDirectoryLoading(false);
    }
  };

  const pickerOptions = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return directory.filter((w) => {
      if (!showInactive && !w.isActive) return false;
      if (!q) return true;
      return [w.name, w.loginId, w.employeeId, w.department, w.phone]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [directory, pickerQuery, showInactive]);

  const pickerValue = pickerOpen
    ? pickerQuery
    : selectedWorker
      ? `${selectedWorker.name} · ${selectedWorker.loginId}`
      : '';

  useEffect(() => {
    if (!pickerOpen) return undefined;
    const onDown = (event) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target)) setPickerOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setPickerOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  const openAdd = () => {
    setForm(EMPTY_FORM);
    setShowFormPassword(false);
    setFormError('');
    setSelectedWorker(null);
    setPickerQuery('');
    setPickerOpen(false);
    setShowInactive(false);
    setFormModal({ mode: 'add' });
    loadDirectory();
  };

  const openEdit = (employee) => {
    setForm({
      name: employee.name || '',
      email: employee.email || '',
      phone: employee.phone || '',
      department: employee.department || '',
      designation: employee.designation || '',
      password: '',
      status: employee.status || 'active',
    });
    setSelectedWorker(null);
    setShowFormPassword(false);
    setFormError('');
    setFormModal({ mode: 'edit', employee });
  };

  const closeForm = () => {
    if (saving) return;
    setFormModal(null);
    setFormError('');
    setPickerOpen(false);
  };

  const selectWorker = (worker) => {
    if (worker.alreadyAdded) return;
    setSelectedWorker(worker);
    // Selecting from the database fills the identity fields; the backend
    // creates the WaEmp login with the default password on submit.
    setForm((prev) => ({
      ...prev,
      name: worker.name,
      email: worker.loginId,
      phone: worker.phone || '',
      department: worker.department || '',
      password: '',
    }));
    setShowFormPassword(false);
    setPickerOpen(false);
    setPickerQuery('');
    setFormError('');
  };

  const clearSelectedWorker = () => {
    setSelectedWorker(null);
    setPickerQuery('');
    setPickerOpen(false);
    setFormError('');
  };

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const fillGeneratedPassword = () => {
    setForm((prev) => ({ ...prev, password: generatePasswordClient() }));
    setShowFormPassword(true);
    setFormError('');
  };

  const submitForm = async (event) => {
    event.preventDefault();
    if (saving) return;
    setFormError('');
    const isAdd = formModal?.mode === 'add';
    if (isAdd) {
      if (!selectedWorker) return setFormError('Select an employee from the database first.');
    } else {
      if (!form.name.trim()) return setFormError('Enter the employee’s full name.');
      if (!/^[^\s@]+@[^\s@]+$/.test(form.email.trim())) return setFormError('Enter a valid login ID or work email.');
      if (form.password) {
        const problem = validatePasswordLocal(form.password);
        if (problem) return setFormError(`Password: ${problem}`);
      }
    }
    setSaving(true);
    try {
      if (isAdd) {
        // Database pick only: the backend copies name/login ID/phone/department
        // from the employee record and sets the default password (123456).
        const data = await api('/admin/employees', { method: 'POST', body: { workerId: selectedWorker.id } });
        const email = data.employee.email;
        setFormModal(null);
        onChanged();
        setDirectory((prev) => prev.map((w) => (w.loginId.toLowerCase() === email.toLowerCase() ? { ...w, alreadyAdded: true } : w)));
        setCredentials({
          title: 'Employee added',
          subtitle: 'Share these sign-in details with your teammate. They can change the password later from Settings inside the workspace.',
          email,
          password: DEFAULT_EMPLOYEE_PASSWORD,
        });
        toast(`${data.employee.name} can now sign in with password ${DEFAULT_EMPLOYEE_PASSWORD}.`);
      } else {
        const target = formModal.employee;
        const payload = {
          name: form.name.trim(),
          phone: form.phone.trim(),
          department: form.department.trim(),
          designation: form.designation.trim(),
          status: form.status,
        };
        if (form.password) payload.password = form.password;
        await api(`/admin/employees/${target.id}`, { method: 'PATCH', body: payload });
        setFormModal(null);
        onChanged();
        toast(`${payload.name} was updated.`);
      }
    } catch (err) {
      if (onAuthFailure(err)) return;
      setFormError(err.message || 'Could not save the employee.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (employee) => {
    const nextStatus = employee.status === 'active' ? 'suspended' : 'active';
    setRowError('');
    setRowBusy(`status-${employee.id}`);
    try {
      await api(`/admin/employees/${employee.id}`, { method: 'PATCH', body: { status: nextStatus } });
      onChanged();
      toast(nextStatus === 'active' ? `${employee.name} can sign in again.` : `${employee.name} was suspended and signed out.`, nextStatus === 'active' ? 'success' : 'info');
    } catch (err) {
      if (!onAuthFailure(err)) setRowError(err.message || 'Could not update the employee.');
    } finally {
      setRowBusy('');
    }
  };

  const resetPassword = async (employee) => {
    setRowError('');
    setRowBusy(`reset-${employee.id}`);
    try {
      const data = await api(`/admin/employees/${employee.id}/reset-password`, { method: 'POST', body: {} });
      onChanged();
      setCredentials({
        title: 'Password reset',
        subtitle: `${employee.name} has been signed out everywhere. Share the new temporary password securely.`,
        email: employee.email,
        password: data.password,
      });
      toast(`Password reset for ${employee.name}.`);
    } catch (err) {
      if (!onAuthFailure(err)) setRowError(err.message || 'Could not reset the password.');
    } finally {
      setRowBusy('');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setRowError('');
    try {
      await api(`/admin/employees/${deleteTarget.id}`, { method: 'DELETE' });
      const name = deleteTarget.name;
      setDeleteTarget(null);
      onChanged();
      toast(`${name} was removed from the workspace.`, 'info');
    } catch (err) {
      if (!onAuthFailure(err)) {
        setDeleteTarget(null);
        setRowError(err.message || 'Could not delete the employee.');
      }
    } finally {
      setDeleting(false);
    }
  };

  const copyText = async (text, message) => {
    const ok = await copyToClipboard(text);
    toast(ok ? message : 'Copy failed. Select and copy the text manually.', ok ? 'success' : 'error');
  };

  return (
    <div className="admin-view">
      {error && <div className="form-error" role="alert"><AlertCircle size={17} /><span>{error}</span></div>}
      {rowError && <div className="form-error" role="alert"><AlertCircle size={17} /><span>{rowError}</span><button type="button" className="link-btn" style={{ marginLeft: 'auto' }} onClick={() => setRowError('')}>Dismiss</button></div>}

      <div className="emp-summary-row">
        <div className="emp-summary-card">
          <span className="emp-summary-ico ico-green"><Users size={20} /></span>
          <div><strong>{employees.length}</strong><small>Total employees</small></div>
        </div>
        <div className="emp-summary-card">
          <span className="emp-summary-ico ico-blue"><UserCheck size={20} /></span>
          <div><strong>{activeCount}</strong><small>Active logins</small></div>
        </div>
        <div className="emp-summary-card">
          <span className="emp-summary-ico ico-coral"><UserX size={20} /></span>
          <div><strong>{suspendedCount}</strong><small>Suspended</small></div>
        </div>
        <div className="emp-summary-note">
          <ShieldCheck size={18} />
          <span>Employees sign in at <strong>/login/employee</strong>. Suspending or deleting them cuts off access immediately.</span>
        </div>
      </div>

      <section className="emp-panel">
        <div className="emp-toolbar">
          <div className="emp-toolbar-title">
            <h3>Employee directory</h3>
            <p>{loading ? 'Loading team…' : `${filtered.length} of ${employees.length} shown`}</p>
          </div>
          <div className="emp-toolbar-actions">
            <div className="emp-search">
              <Search size={16} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email, role…" aria-label="Search employees" />
              {search && <button type="button" className="emp-search-clear" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
            </div>
            <select className="emp-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
            </select>
            {departments.length > 0 && (
              <select className="emp-filter" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} aria-label="Filter by department">
                <option value="all">All departments</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            )}
            <button type="button" className="btn btn-primary" onClick={openAdd}><Plus size={17} /> Add employee</button>
          </div>
        </div>

        {loading && employees.length === 0 ? (
          <div className="emp-skeletons">
            {[0, 1, 2, 3].map((i) => <div key={i} className="admin-skeleton sk-row" />)}
          </div>
        ) : employees.length === 0 ? (
          <div className="emp-empty">
            <span className="emp-empty-art"><UserPlus size={30} /></span>
            <h3>No employees yet</h3>
            <p>Add your first teammate. You choose their email and password — they can sign in right away and land in the WhatsApp workspace.</p>
            <button type="button" className="btn btn-primary" onClick={openAdd}><Plus size={17} /> Add your first employee</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="emp-empty emp-empty-sm">
            <span className="emp-empty-art"><Search size={26} /></span>
            <h3>No matching employees</h3>
            <p>Try a different name, email or filter.</p>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => { setSearch(''); setStatusFilter('all'); setDeptFilter('all'); }}>Clear filters</button>
          </div>
        ) : (
          <div className="emp-table-wrap">
            <table className="emp-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Department &amp; role</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Last sign in</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((emp) => {
                  const busyStatus = rowBusy === `status-${emp.id}`;
                  const busyReset = rowBusy === `reset-${emp.id}`;
                  return (
                    <tr key={emp.id} className={emp.status === 'suspended' ? 'is-suspended' : ''}>
                      <td data-label="Employee">
                        <div className="emp-person">
                          <Avatar name={emp.name} seed={emp.email} size={42} muted={emp.status === 'suspended'} />
                          <div>
                            <strong>{emp.name}</strong>
                            <small><Mail size={12} /> {emp.email}</small>
                          </div>
                        </div>
                      </td>
                      <td data-label="Department & role">
                        <div className="emp-role">
                          <strong>{emp.designation || 'Team member'}</strong>
                          <small><Briefcase size={12} /> {emp.department || 'General'}</small>
                        </div>
                      </td>
                      <td data-label="Phone">
                        {emp.phone ? <span className="emp-phone"><Phone size={13} /> {emp.phone}</span> : <span className="emp-muted">—</span>}
                      </td>
                      <td data-label="Status">{employeeStatusChip(emp.status)}</td>
                      <td data-label="Last sign in">
                        <div className="emp-login">
                          {emp.lastLoginAt ? <><strong>{formatChatTime(new Date(emp.lastLoginAt).getTime())}</strong><small title={formatDateTime(new Date(emp.lastLoginAt).getTime())}>{formatDateTime(new Date(emp.lastLoginAt).getTime())}</small></> : <span className="emp-muted">Never</span>}
                        </div>
                      </td>
                      <td data-label="Actions">
                        <div className="emp-actions">
                          <button type="button" className="emp-action" title="Edit employee" aria-label={`Edit ${emp.name}`} onClick={() => openEdit(emp)} disabled={Boolean(rowBusy)}><Pencil size={16} /></button>
                          <button type="button" className="emp-action" title="Reset password" aria-label={`Reset password for ${emp.name}`} onClick={() => resetPassword(emp)} disabled={Boolean(rowBusy)}>
                            {busyReset ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />}
                          </button>
                          <button type="button" className={`emp-action ${emp.status === 'active' ? 'is-warn' : 'is-good'}`} title={emp.status === 'active' ? 'Suspend access' : 'Reactivate access'} aria-label={emp.status === 'active' ? `Suspend ${emp.name}` : `Reactivate ${emp.name}`} onClick={() => toggleStatus(emp)} disabled={Boolean(rowBusy)}>
                            {busyStatus ? <Loader2 size={16} className="spin" /> : emp.status === 'active' ? <UserX size={16} /> : <UserCheck size={16} />}
                          </button>
                          <button type="button" className="emp-action is-danger" title="Delete employee" aria-label={`Delete ${emp.name}`} onClick={() => setDeleteTarget(emp)} disabled={Boolean(rowBusy)}><Trash2 size={16} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add / Edit modal */}
      <Modal
        open={Boolean(formModal)}
        onClose={closeForm}
        title={formModal?.mode === 'add' ? 'Add employee' : 'Edit employee'}
        subtitle={formModal?.mode === 'add'
          ? 'Pick an employee from the database. Their login is created instantly with the default password 123456.'
          : `Update ${formModal?.employee?.name || 'employee'}'s details and access.`}
        size="md"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={closeForm} disabled={saving}>Cancel</button>
            <button
              type="submit"
              form="employee-form"
              className="btn btn-primary"
              disabled={saving || (formModal?.mode === 'add' && !selectedWorker)}
            >
              {saving ? <Loader2 size={16} className="spin" /> : formModal?.mode === 'add' ? <UserPlus size={16} /> : <Check size={16} />}
              {saving ? 'Saving…' : formModal?.mode === 'add' ? 'Add employee' : 'Save changes'}
            </button>
          </>
        )}
      >
        <form id="employee-form" className="emp-form" onSubmit={submitForm} noValidate>
          {formError && <div className="form-error" role="alert"><AlertCircle size={17} /><span>{formError}</span></div>}

          {formModal?.mode === 'add' && (
            <>
              <div className="emp-picker" ref={pickerRef}>
                <div className="emp-picker-head">
                  <label htmlFor="emp-picker-input"><Database size={15} /> Pick from employee database</label>
                  <label className="emp-picker-toggle">
                    <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                    Show inactive
                  </label>
                </div>
                <div className={`emp-picker-field ${pickerOpen ? 'is-open' : ''} ${selectedWorker ? 'has-selection' : ''}`}>
                  <Search size={17} aria-hidden="true" />
                  <input
                    id="emp-picker-input"
                    value={pickerValue}
                    onFocus={() => { setPickerOpen(true); if (selectedWorker) setPickerQuery(''); }}
                    onChange={(e) => { setPickerQuery(e.target.value); setPickerOpen(true); }}
                    placeholder="Search name, login ID, employee ID or department…"
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={pickerOpen}
                    aria-controls="emp-picker-list"
                    data-autofocus
                  />
                  {selectedWorker ? (
                    <button type="button" className="emp-picker-clear" onClick={clearSelectedWorker} aria-label="Clear database employee selection"><X size={16} /></button>
                  ) : (
                    <ChevronDown size={17} className={`emp-picker-caret ${pickerOpen ? 'is-open' : ''}`} aria-hidden="true" />
                  )}
                </div>

                {pickerOpen && (
                  <div className="emp-picker-menu" id="emp-picker-list" role="listbox" aria-label="Employees from the database">
                    {directoryLoading ? (
                      <div className="emp-picker-state"><Loader2 size={17} className="spin" /><span>Loading employees from the database…</span></div>
                    ) : directoryError ? (
                      <div className="emp-picker-state is-error">
                        <AlertCircle size={17} />
                        <span>{directoryError}</span>
                        <button type="button" className="link-btn" onClick={loadDirectory}><RefreshCw size={13} /> Retry</button>
                      </div>
                    ) : pickerOptions.length === 0 ? (
                      <div className="emp-picker-state">
                        <UserRound size={19} />
                        <span>{directory.length === 0 ? 'No employees found in the database.' : 'No employees match your search. Try a name, login ID or employee ID.'}</span>
                      </div>
                    ) : (
                      <>
                        {pickerOptions.slice(0, 80).map((worker) => (
                          <button
                            key={worker.id}
                            type="button"
                            role="option"
                            aria-selected={selectedWorker?.id === worker.id}
                            className={`emp-picker-option ${selectedWorker?.id === worker.id ? 'is-selected' : ''}`}
                            disabled={worker.alreadyAdded}
                            onClick={() => selectWorker(worker)}
                          >
                            <Avatar name={worker.name} seed={worker.loginId} size={36} muted={!worker.isActive} />
                            <span className="emp-picker-copy">
                              <strong>{worker.name}</strong>
                              <small>
                                <code>{worker.loginId}</code>
                                {worker.employeeId ? ` · ${worker.employeeId}` : ''}
                                {worker.department ? ` · ${worker.department}` : ''}
                              </small>
                            </span>
                            {worker.alreadyAdded ? (
                              <span className="emp-picker-badge is-added"><Check size={12} /> Added</span>
                            ) : !worker.isActive ? (
                              <span className="emp-picker-badge is-inactive">Inactive</span>
                            ) : (
                              <span className="emp-picker-pick">Select</span>
                            )}
                          </button>
                        ))}
                        {pickerOptions.length > 80 && (
                          <div className="emp-picker-more">Showing 80 of {pickerOptions.length} matches — keep typing to narrow the list.</div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {selectedWorker ? (
                <div className="emp-picked-card">
                  <div className="emp-picked-main">
                    <Avatar name={selectedWorker.name} seed={selectedWorker.loginId} size={46} />
                    <div>
                      <strong>{selectedWorker.name}</strong>
                      <small><code>{selectedWorker.loginId}</code></small>
                      <span>
                        {[selectedWorker.employeeId, selectedWorker.department, selectedWorker.phone].filter(Boolean).join(' · ') || 'Employee record selected'}
                      </span>
                    </div>
                    <CheckCircle2 size={20} className="emp-picked-check" aria-hidden="true" />
                  </div>
                  <div className="emp-picked-password">
                    <KeyRound size={15} />
                    <span>WaEmp login password</span>
                    <code>{DEFAULT_EMPLOYEE_PASSWORD}</code>
                    <small>Default password — employee can change it in Settings later.</small>
                  </div>
                </div>
              ) : (
                <p className="emp-picker-hint">No details to type — just search, select the employee and press Add employee. Test workers are hidden; already-added employees are marked Added.</p>
              )}
            </>
          )}

          {formModal?.mode === 'edit' && (
            <>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="emp-name">Full name</label>
                  <input id="emp-name" value={form.name} onChange={(e) => setField('name', e.target.value)} placeholder="e.g. Priya Sharma" autoComplete="off" required maxLength={80} />
                </div>
                <div className="field">
                  <label htmlFor="emp-email">Login ID / work email</label>
                  <input id="emp-email" type="text" inputMode="email" value={form.email} onChange={(e) => setField('email', e.target.value)} placeholder="name@company.com" autoComplete="off" required disabled />
                  <small>This login ID is used to sign in and cannot be changed here.</small>
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="emp-dept">Department</label>
                  <input id="emp-dept" value={form.department} onChange={(e) => setField('department', e.target.value)} placeholder="e.g. Customer support" autoComplete="off" maxLength={60} />
                </div>
                <div className="field">
                  <label htmlFor="emp-designation">Designation</label>
                  <input id="emp-designation" value={form.designation} onChange={(e) => setField('designation', e.target.value)} placeholder="e.g. Support executive" autoComplete="off" maxLength={60} />
                </div>
              </div>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="emp-phone">Phone number <span className="optional">optional</span></label>
                  <input id="emp-phone" value={form.phone} onChange={(e) => setField('phone', e.target.value)} placeholder="+91 98765 43210" autoComplete="off" maxLength={24} />
                </div>
                <div className="field">
                  <label htmlFor="emp-status">Workspace access</label>
                  <select id="emp-status" value={form.status} onChange={(e) => setField('status', e.target.value)}>
                    <option value="active">Active — can sign in</option>
                    <option value="suspended">Suspended — blocked</option>
                  </select>
                </div>
              </div>

              <div className="emp-password-block">
                <div className="emp-password-head">
                  <label htmlFor="emp-password">Set a new password</label>
                  <button type="button" className="link-btn" onClick={fillGeneratedPassword}><RefreshCw size={13} /> Generate strong password</button>
                </div>
                <div className="input-wrap">
                  <KeyRound size={17} />
                  <input
                    id="emp-password"
                    type={showFormPassword ? 'text' : 'password'}
                    value={form.password}
                    onChange={(e) => setField('password', e.target.value)}
                    placeholder="Leave blank to keep the current password"
                    autoComplete="new-password"
                  />
                  <button type="button" className="icon-btn input-action" onClick={() => setShowFormPassword((v) => !v)} aria-label={showFormPassword ? 'Hide password' : 'Show password'}>
                    {showFormPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
                <small>Changing the password signs this employee out of every session immediately.</small>
              </div>
            </>
          )}
        </form>
      </Modal>

      {/* Credentials modal */}
      <Modal
        open={Boolean(credentials)}
        onClose={() => setCredentials(null)}
        title={credentials?.title || 'Sign-in details'}
        subtitle={credentials?.subtitle}
        size="sm"
        footer={(
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                const text = `Login ID: ${credentials?.email}\nPassword: ${credentials?.password}`;
                copyText(text, 'Login ID and password copied.');
              }}
            >
              <Copy size={15} /> Copy both
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setCredentials(null)}>Done</button>
          </>
        )}
      >
        <div className="cred-box">
          <div className="cred-row">
            <div><small>Sign-in login ID / email</small><code>{credentials?.email}</code></div>
            <button type="button" className="icon-btn" onClick={() => copyText(credentials?.email || '', 'Login ID copied.')} aria-label="Copy login ID"><Copy size={16} /></button>
          </div>
          <div className="cred-row cred-row-password">
            <div><small>Password</small><code>{credentials?.password}</code></div>
            <button type="button" className="icon-btn" onClick={() => copyText(credentials?.password || '', 'Password copied.')} aria-label="Copy password"><Copy size={16} /></button>
          </div>
        </div>
        <div className="form-hint" style={{ marginTop: 14 }}>
          <strong>Where to sign in:</strong> send your teammate to <code>/login/employee</code>. They don’t need to scan any QR — the workspace is already linked by you.
        </div>
      </Modal>

      {/* Delete confirm */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        title="Delete employee?"
        subtitle="This permanently removes their login from the workspace database."
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-outline" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={deleting}>
              {deleting ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />}
              {deleting ? 'Deleting…' : 'Delete employee'}
            </button>
          </>
        )}
      >
        <div className="confirm-copy">
          {deleteTarget && (
            <div className="confirm-person">
              <Avatar name={deleteTarget.name} seed={deleteTarget.email} size={42} />
              <div><strong>{deleteTarget.name}</strong><small>{deleteTarget.email}</small></div>
            </div>
          )}
          <div className="confirm-warning"><AlertTriangle size={18} /><span>{deleteTarget?.name} will be signed out immediately and will not be able to sign in again. This cannot be undone.</span></div>
        </div>
      </Modal>
    </div>
  );
}
