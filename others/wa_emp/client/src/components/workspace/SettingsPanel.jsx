import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, LogOut,
  ShieldCheck, Smartphone, UserRound,
} from 'lucide-react';
import { useAuth } from '../../auth.jsx';
import { api } from '../../api.js';
import { useToast } from '../Toast.jsx';
import Avatar from '../Avatar.jsx';
import { validatePasswordLocal } from '../../utils.js';

function waStatusText(wa) {
  if (!wa) return 'Checking…';
  if (wa.status === 'connected') return wa.me?.phone ? `Linked to +${wa.me.phone}` : 'Linked to WhatsApp';
  if (wa.status === 'connecting' || wa.status === 'reconnecting' || wa.status === 'qr') return 'Admin is linking WhatsApp…';
  return 'Not linked — waiting for admin';
}

export default function SettingsPanel({ wa, onLogout }) {
  const { user, updateSession } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError('');
    if (!currentPassword) return setError('Enter your current password.');
    const problem = validatePasswordLocal(newPassword);
    if (problem) return setError(`New password: ${problem}`);
    if (newPassword !== confirmPassword) return setError('The new passwords do not match.');
    if (newPassword === currentPassword) return setError('Choose a new password that is different from your current one.');
    setSaving(true);
    try {
      const data = await api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } });
      updateSession({ token: data.token, user: data.user });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast('Password updated. Use your new password next time you sign in.');
    } catch (err) {
      setError(err.message || 'Could not update your password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="side-panel settings-panel" aria-label="Settings">
      <header className="side-head">
        <h1>Settings</h1>
      </header>
      <div className="panel-body settings-panel-body">
        <div className="ws-profile-card">
          <Avatar name={user?.name || 'User'} seed={user?.email || 'user'} size={64} />
          <div className="ws-profile-copy">
            <strong>{user?.name}</strong>
            <small>{user?.email}</small>
            <span className="ws-role-chip"><ShieldCheck size={12} /> {user?.role === 'admin' ? 'Workspace admin' : 'Employee access'}</span>
          </div>
        </div>

        {(user?.department || user?.designation || user?.phone) && (
          <div className="ws-info-card">
            {user?.designation && <div><small>Role</small><strong>{user.designation}</strong></div>}
            {user?.department && <div><small>Department</small><strong>{user.department}</strong></div>}
            {user?.phone && <div><small>Phone</small><strong>{user.phone}</strong></div>}
          </div>
        )}

        <div className={`ws-conn-card ${wa?.status === 'connected' ? 'is-on' : ''}`}>
          <span className="ws-conn-ico">{wa?.status === 'connected' ? <CheckCircle2 size={18} /> : <Smartphone size={18} />}</span>
          <div>
            <strong>Shared WhatsApp</strong>
            <small>{waStatusText(wa)}</small>
          </div>
        </div>

        <div className="ws-settings-section">
          <div className="ws-settings-title"><KeyRound size={16} /> Change your password</div>
          {user?.isDefaultPassword && (
            <div className="ws-warning"><AlertCircle size={15} /><span>You’re still using the seeded default password. Change it to keep your account secure.</span></div>
          )}
          {error && <div className="form-error" role="alert" style={{ marginBottom: 10 }}><AlertCircle size={16} /><span>{error}</span></div>}
          <form className="ws-password-form" onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="ws-cur-pw">Current password</label>
              <div className="input-wrap">
                <LockKeyhole size={16} />
                <input id="ws-cur-pw" type={showPasswords ? 'text' : 'password'} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" placeholder="Current password" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="ws-new-pw">New password</label>
              <div className="input-wrap">
                <KeyRound size={16} />
                <input id="ws-new-pw" type={showPasswords ? 'text' : 'password'} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" placeholder="At least 8 characters, letter + number" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="ws-confirm-pw">Confirm new password</label>
              <div className="input-wrap">
                <KeyRound size={16} />
                <input id="ws-confirm-pw" type={showPasswords ? 'text' : 'password'} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" placeholder="Repeat the new password" />
              </div>
            </div>
            <div className="ws-password-foot">
              <button type="button" className="link-btn ws-show-pw" onClick={() => setShowPasswords((v) => !v)}>
                {showPasswords ? <EyeOff size={15} /> : <Eye size={15} />} {showPasswords ? 'Hide' : 'Show'}
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={saving || !currentPassword || !newPassword || !confirmPassword}>
                {saving ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />}
                {saving ? 'Updating…' : 'Update password'}
              </button>
            </div>
          </form>
        </div>

        <div className="ws-settings-actions">
          {user?.role === 'admin' && (
            <button type="button" className="btn btn-outline btn-block" onClick={() => navigate('/admin')}><UserRound size={16} /> Open admin console</button>
          )}
          <button type="button" className="btn btn-danger-soft btn-block" onClick={onLogout}><LogOut size={16} /> Sign out of the workspace</button>
        </div>
        <p className="ws-settings-note">WaEmp runs inside the main UCS CRM backend, sharing its Postgres database and server. Your login is separate from the CRM.</p>
      </div>
    </section>
  );
}
