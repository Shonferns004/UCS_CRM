import { useState } from 'react';
import {
  AlertCircle, AlertTriangle, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, LockKeyhole,
  ShieldCheck, UserRound,
} from 'lucide-react';
import { useAuth } from '../../auth.jsx';
import { api } from '../../api.js';
import { useToast } from '../Toast.jsx';
import Avatar from '../Avatar.jsx';
import { validatePasswordLocal } from '../../utils.js';

export default function AdminSettingsView() {
  const { user, updateSession } = useAuth();
  const { toast } = useToast();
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
    setSaving(true);
    try {
      const data = await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      updateSession({ token: data.token, user: data.user });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast('Admin password updated. Use it next time you sign in.');
    } catch (err) {
      setError(err.message || 'Could not update your password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-view settings-view">
      <div className="settings-grid">
        <section className="panel-card settings-card">
          <div className="panel-head">
            <div><h3>Admin account</h3><p>The owner login for this WaEmp workspace.</p></div>
            <span className="chip chip-green"><ShieldCheck size={13} /> Admin</span>
          </div>
          <div className="settings-profile">
            <Avatar name={user?.name || 'Admin'} seed={user?.email || 'admin'} size={64} />
            <div>
              <strong>{user?.name}</strong>
              <small>{user?.email}</small>
              <span className="settings-since">Workspace owner · full access to linking, employees and chats</span>
            </div>
          </div>
          <ul className="settings-perks">
            <li><CheckCircle2 size={16} /><span>Link or disconnect the shared WhatsApp number with a QR scan.</span></li>
            <li><CheckCircle2 size={16} /><span>Create, suspend, reset and delete employee logins.</span></li>
            <li><CheckCircle2 size={16} /><span>Open the same WhatsApp workspace your team uses.</span></li>
          </ul>
        </section>

        <section className="panel-card settings-card">
          <div className="panel-head">
            <div><h3>Change password</h3><p>{user?.isDefaultPassword ? 'You are still using the seeded default password.' : 'Keep your admin account protected.'}</p></div>
            <span className="settings-head-ico"><KeyRound size={19} /></span>
          </div>

          {user?.isDefaultPassword && (
            <div className="settings-warning"><AlertTriangle size={17} /><span>This admin account still uses the default local password. Change it before sharing this workspace or putting it online.</span></div>
          )}
          {error && <div className="form-error" role="alert"><AlertCircle size={17} /><span>{error}</span></div>}

          <form className="settings-form" onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="admin-current">Current password</label>
              <div className="input-wrap">
                <LockKeyhole size={17} />
                <input id="admin-current" type={showPasswords ? 'text' : 'password'} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" placeholder="Your current password" />
              </div>
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="admin-new">New password</label>
                <div className="input-wrap">
                  <KeyRound size={17} />
                  <input id="admin-new" type={showPasswords ? 'text' : 'password'} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" placeholder="At least 8 characters" />
                </div>
              </div>
              <div className="field">
                <label htmlFor="admin-confirm">Confirm new password</label>
                <div className="input-wrap">
                  <KeyRound size={17} />
                  <input id="admin-confirm" type={showPasswords ? 'text' : 'password'} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" placeholder="Repeat the new password" />
                </div>
              </div>
            </div>
            <div className="settings-form-foot">
              <button type="button" className="link-btn" onClick={() => setShowPasswords((v) => !v)}>
                {showPasswords ? <EyeOff size={15} /> : <Eye size={15} />} {showPasswords ? 'Hide passwords' : 'Show passwords'}
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || !currentPassword || !newPassword || !confirmPassword}>
                {saving ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
                {saving ? 'Updating…' : 'Update password'}
              </button>
            </div>
            <p className="settings-hint">Use at least 8 characters with a letter and a number. Updating your password invalidates older login tokens.</p>
          </form>
        </section>
      </div>
    </div>
  );
}
