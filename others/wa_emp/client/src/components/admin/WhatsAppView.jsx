import { useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowRight, Check, CircleCheck, Loader2, MessageCircle, Pencil, Plus, QrCode,
  RefreshCw, ShieldCheck, Smartphone, Trash2, Unplug, Users, Wifi,
} from 'lucide-react';
import Modal from '../Modal.jsx';
import { useToast } from '../Toast.jsx';
import { api, setActiveAccountId } from '../../api.js';
import { formatDateTime } from '../../utils.js';

const BUSY = new Set(['connecting', 'reconnecting', 'qr']);

function pillFor(status) {
  switch (status) {
    case 'connected': return { cls: 'chip-green', label: 'Connected' };
    case 'qr': return { cls: 'chip-amber', label: 'QR ready to scan' };
    case 'connecting': return { cls: 'chip-blue', label: 'Connecting…' };
    case 'reconnecting': return { cls: 'chip-amber', label: 'Reconnecting…' };
    case 'logged_out': return { cls: 'chip-gray', label: 'Not linked' };
    case 'error': return { cls: 'chip-red', label: 'Connection error' };
    default: return { cls: 'chip-gray', label: 'Not linked' };
  }
}

function accountSubtitle(account) {
  if (account.status === 'connected' && account.me) {
    return `${account.me.name || 'WhatsApp'}${account.me.phone ? ` · +${account.me.phone}` : ''}`;
  }
  if (account.status === 'qr') return 'Scan the QR to link this number';
  if (account.status === 'connecting') return 'Opening the WhatsApp session…';
  if (account.status === 'reconnecting') return 'Reconnecting automatically…';
  if (account.status === 'error') return account.error || 'Connection needs attention';
  if (account.status === 'logged_out') return 'Session ended — generate a new QR to reconnect';
  return 'Not linked yet';
}

function upsertBy(list, item, oldId = item.id) {
  const index = list.findIndex((a) => a.id === oldId);
  if (index === -1) return [...list, item];
  const next = [...list];
  next[index] = { ...next[index], ...item };
  return next;
}

export default function WhatsAppView({ accounts, onAccountsChange, navigateToWorkspace }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');
  const [loading, setLoading] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [addError, setAddError] = useState('');

  const [renameTarget, setRenameTarget] = useState(null);
  const [renameLabel, setRenameLabel] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState('');

  const [confirm, setConfirm] = useState(null); // { type: 'logout' | 'remove', account }

  const loadAccounts = async ({ silent = false } = {}) => {
    if (!accounts?.length && !silent) setLoading(true);
    try {
      const data = await api('/admin/whatsapp/accounts');
      onAccountsChange(data.accounts || []);
    } catch (err) {
      if (!silent) setActionError(err.message || 'Could not load WhatsApp accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadAccounts({ silent: true }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const replaceAccount = (account, oldId = account.id) => {
    onAccountsChange((prev) => upsertBy(prev, account, oldId));
  };

  const openAdd = () => {
    setNewLabel(`WhatsApp ${accounts.length + 1}`);
    setAddError('');
    setAddOpen(true);
  };

  const createAccount = async (event) => {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setAddError('');
    try {
      const data = await api('/admin/whatsapp/accounts', { method: 'POST', body: { label: newLabel.trim() } });
      if (data.account) onAccountsChange((prev) => upsertBy(prev, data.account));
      setAddOpen(false);
      setNewLabel('');
      toast(`${data.account?.label || 'WhatsApp account'} added. ${data.account?.qrDataUrl ? 'Scan the QR to link it.' : 'Preparing QR…'}`);
    } catch (err) {
      setAddError(err.message || 'Could not add a WhatsApp account.');
    } finally {
      setCreating(false);
    }
  };

  const connect = async (account, force = false) => {
    setActionError('');
    setBusy(`${force ? 'refresh' : 'connect'}:${account.id}`);
    try {
      const data = await api(`/admin/whatsapp/accounts/${encodeURIComponent(account.id)}/connect`, { method: 'POST', body: { force } });
      if (data.account) replaceAccount(data.account);
      if (force) toast('A fresh QR code is on its way.', 'info');
    } catch (err) {
      setActionError(err.message || 'Could not start this WhatsApp connection.');
    } finally {
      setBusy('');
    }
  };

  const logoutAccount = async (account) => {
    setActionError('');
    setBusy(`logout:${account.id}`);
    try {
      const data = await api(`/admin/whatsapp/accounts/${encodeURIComponent(account.id)}/logout`, { method: 'POST', body: {} });
      if (data.account) replaceAccount(data.account);
      setConfirm(null);
      toast(`${account.label} disconnected. Its synced chats were removed.`, 'info');
    } catch (err) {
      setActionError(err.message || 'Could not disconnect this account.');
      setConfirm(null);
    } finally {
      setBusy('');
    }
  };

  const removeAccount = async (account) => {
    setActionError('');
    setBusy(`remove:${account.id}`);
    try {
      await api(`/admin/whatsapp/accounts/${encodeURIComponent(account.id)}`, { method: 'DELETE' });
      onAccountsChange((prev) => prev.filter((a) => a.id !== account.id));
      setConfirm(null);
      toast(`${account.label} was removed.`, 'info');
    } catch (err) {
      setActionError(err.message || 'Could not remove this account.');
      setConfirm(null);
    } finally {
      setBusy('');
    }
  };

  const openRename = (account) => {
    setRenameTarget(account);
    setRenameLabel(account.label);
    setRenameError('');
  };

  const saveRename = async (event) => {
    event.preventDefault();
    if (renaming || !renameTarget) return;
    if (!renameLabel.trim()) { setRenameError('Enter a name for this account.'); return; }
    setRenaming(true);
    setRenameError('');
    try {
      const data = await api(`/admin/whatsapp/accounts/${encodeURIComponent(renameTarget.id)}`, { method: 'PATCH', body: { label: renameLabel.trim() } });
      if (data.account) replaceAccount(data.account);
      setRenameTarget(null);
      toast('Account renamed.');
    } catch (err) {
      setRenameError(err.message || 'Could not rename this account.');
    } finally {
      setRenaming(false);
    }
  };

  const openWorkspace = (account) => {
    setActiveAccountId(account.id);
    navigateToWorkspace?.();
  };

  const openCount = accounts.filter((a) => BUSY.has(a.status)).length;
  const connectedCount = accounts.filter((a) => a.status === 'connected').length;

  return (
    <div className="admin-view wa-view">
      {actionError && <div className="form-error" role="alert"><AlertTriangle size={17} /><span>{actionError}</span></div>}

      <div className="wa-page-head">
        <div>
          <span className="admin-eyebrow">Shared numbers</span>
          <h2>WhatsApp accounts</h2>
          <p>Link one or more WhatsApp numbers. Each account has its own QR and chats; employees can switch between linked accounts inside the workspace.</p>
        </div>
        <div className="wa-page-actions">
          {accounts.length > 0 && (
            <span className="wa-account-count">
              <span className={`status-dot ${connectedCount ? 'on' : openCount ? 'wait' : 'off'}`} />
              {connectedCount} of {accounts.length} linked
            </span>
          )}
          <button type="button" className="btn btn-primary" onClick={openAdd}>
            <Plus size={17} /> Add WhatsApp account
          </button>
        </div>
      </div>

      {accounts.length === 0 && !loading ? (
        <section className="wa-empty-state">
          <div className="wa-empty-art" aria-hidden="true">
            <span className="wa-empty-ring" /><span className="wa-empty-ring ring-two" />
            <QrCode size={40} />
          </div>
          <h3>Link your first WhatsApp number</h3>
          <p>Add an account, give it a name like “Sales” or “Support”, then scan the QR from WhatsApp → Linked devices. You can link more numbers later and switch between them in the workspace.</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={openAdd}><Plus size={18} /> Add WhatsApp account</button>
          <span className="wa-empty-note"><ShieldCheck size={14} /> QR codes are only ever shown to admin accounts.</span>
        </section>
      ) : (
        <div className="wa-account-list">
          {accounts.map((account) => {
            const pill = pillFor(account.status);
            const isBusy = busy.endsWith(`:${account.id}`);
            const connected = account.status === 'connected';
            const qr = account.status === 'qr';
            const working = account.status === 'connecting' || account.status === 'reconnecting';
            return (
              <article className={`wa-acct-card state-${account.status}`} key={account.id}>
                <header className="wa-acct-head">
                  <div className="wa-acct-title">
                    <span className="wa-acct-avatar"><MessageCircle size={20} /></span>
                    <div>
                      <h3>{account.label}</h3>
                      <p>{accountSubtitle(account)}</p>
                    </div>
                  </div>
                  <div className="wa-acct-tools">
                    <span className={`chip ${pill.cls}`}><span className="chip-dot" /> {pill.label}</span>
                    <button type="button" className="icon-btn" onClick={() => openRename(account)} aria-label={`Rename ${account.label}`} title="Rename account"><Pencil size={16} /></button>
                    <button type="button" className="icon-btn wa-acct-remove" onClick={() => setConfirm({ type: 'remove', account })} aria-label={`Remove ${account.label}`} title="Remove account"><Trash2 size={16} /></button>
                  </div>
                </header>

                <div className="wa-acct-body">
                  {qr && (
                    <div className="wa-acct-qr-layout">
                      <div className="wa-acct-qr-copy">
                        <h4>Scan to link <em>{account.label}</em></h4>
                        <ol className="wa-acct-steps">
                          <li><span>1</span> Open WhatsApp on the phone for this number</li>
                          <li><span>2</span> Go to <strong>Linked devices → Link a device</strong></li>
                          <li><span>3</span> Point the camera at this QR code</li>
                        </ol>
                        <div className="wa-connect-actions">
                          <button type="button" className="btn btn-outline" onClick={() => connect(account, true)} disabled={busy === `refresh:${account.id}`}>
                            <RefreshCw size={15} className={busy === `refresh:${account.id}` ? 'spin' : ''} /> Refresh QR
                          </button>
                          <button type="button" className="btn btn-ghost" onClick={() => setConfirm({ type: 'logout', account })} disabled={isBusy}>Cancel linking</button>
                        </div>
                      </div>
                      <div className="wa-qr-panel wa-acct-qr">
                        <div className="wa-qr-frame">
                          <span className="wa-qr-corner c1" /><span className="wa-qr-corner c2" /><span className="wa-qr-corner c3" /><span className="wa-qr-corner c4" />
                          {account.qrDataUrl
                            ? <img src={account.qrDataUrl} alt={`WhatsApp linking QR for ${account.label}`} width="300" height="300" />
                            : <div className="wa-qr-loading"><Loader2 size={22} className="spin" /> Preparing QR…</div>}
                        </div>
                        <div className="wa-qr-foot"><span className="qr-pulse" /><div><strong>Waiting for your scan</strong><small>QR refreshes automatically</small></div></div>
                      </div>
                    </div>
                  )}

                  {connected && (
                    <div className="wa-acct-connected">
                      <div className="wa-acct-identity">
                        <span className="wa-identity-avatar"><Check size={19} /></span>
                        <div>
                          <strong>{account.me?.name || 'WhatsApp account'}</strong>
                          <small>{account.me?.phone ? `+${account.me.phone}` : account.me?.id}{account.connectedAt ? ` · linked ${formatDateTime(new Date(account.connectedAt).getTime())}` : ''}</small>
                        </div>
                        <span className="wa-identity-badge"><Wifi size={14} /> Live</span>
                      </div>
                      {account.syncing && (
                        <div className="wa-sync">
                          <div className="wa-sync-head">
                            <span className="wa-sync-live"><Loader2 size={15} className="spin" /> Syncing history in the background…</span>
                            <span className="wa-sync-counts">{account.sync?.chats || 0} chats · {account.sync?.messages || 0} messages · {account.sync?.contacts || 0} contacts</span>
                          </div>
                          <div className="wa-sync-track"><span className={typeof account.sync?.progress === 'number' ? '' : 'is-indeterminate'} style={{ width: `${typeof account.sync?.progress === 'number' ? Math.max(4, Math.min(100, account.sync.progress)) : 38}%` }} /></div>
                          <p>Chats and live messages are already available in the workspace while older history loads.</p>
                        </div>
                      )}
                      <div className="wa-acct-actions">
                        <button type="button" className="btn btn-primary" onClick={() => openWorkspace(account)}><MessageCircle size={16} /> Open workspace <ArrowRight size={15} /></button>
                        <button type="button" className="btn btn-danger-soft" onClick={() => setConfirm({ type: 'logout', account })} disabled={isBusy}><Unplug size={15} /> Disconnect</button>
                      </div>
                    </div>
                  )}

                  {working && (
                    <div className="wa-acct-working">
                      <span className="wa-busy-rings small"><span /><span /><span /><QrCode size={26} /></span>
                      <div>
                        <strong>{account.status === 'reconnecting' ? 'Reconnecting this account…' : 'Opening a secure WhatsApp session…'}</strong>
                        <p>{account.error || 'Generating the QR code. This usually takes a few seconds.'}</p>
                      </div>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => connect(account, true)} disabled={busy === `connect:${account.id}`}>
                        <RefreshCw size={15} className={busy === `connect:${account.id}` ? 'spin' : ''} /> Restart
                      </button>
                    </div>
                  )}

                  {!qr && !connected && !working && (
                    <div className="wa-acct-idle">
                      <span className="wa-acct-idle-ico"><Smartphone size={26} /></span>
                      <div>
                        <strong>{account.status === 'error' ? 'Connection needs another try' : account.status === 'logged_out' ? 'This account is not linked' : 'Link this account with a QR scan'}</strong>
                        <p>{account.error || (account.status === 'logged_out' ? 'The session ended or was logged out from the phone. Generate a fresh QR to link it again.' : 'Generate a QR code and scan it from WhatsApp → Linked devices on the phone for this number.')}</p>
                      </div>
                      <button type="button" className="btn btn-primary" onClick={() => connect(account)} disabled={busy === `connect:${account.id}`}>
                        {busy === `connect:${account.id}` ? <Loader2 size={16} className="spin" /> : <QrCode size={16} />}
                        {busy === `connect:${account.id}` ? 'Generating QR…' : 'Generate QR code'}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
          <button type="button" className="wa-add-another" onClick={openAdd}>
            <span><Plus size={18} /></span>
            <div><strong>Add another WhatsApp account</strong><small>Link a second or third number and let the team switch between them.</small></div>
          </button>
        </div>
      )}

      {/* Add account modal */}
      <Modal
        open={addOpen}
        onClose={() => { if (!creating) setAddOpen(false); }}
        title="Add WhatsApp account"
        subtitle="Give this number a short name so your team can recognise it in the workspace."
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setAddOpen(false)} disabled={creating}>Cancel</button>
            <button type="submit" form="wa-add-account-form" className="btn btn-primary" disabled={creating || !newLabel.trim()}>
              {creating ? <Loader2 size={16} className="spin" /> : <QrCode size={16} />} {creating ? 'Preparing QR…' : 'Add & generate QR'}
            </button>
          </>
        )}
      >
        <form id="wa-add-account-form" className="wa-mini-form" onSubmit={createAccount}>
          {addError && <div className="form-error" role="alert"><AlertTriangle size={16} /><span>{addError}</span></div>}
          <div className="field">
            <label htmlFor="wa-new-label">Account name</label>
            <input id="wa-new-label" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="e.g. Sales, Support, Orders" maxLength={60} autoFocus data-autofocus />
            <small>Shown to admins and employees when choosing which WhatsApp number to work from.</small>
          </div>
          <div className="form-hint"><strong>Next:</strong> a QR code appears on the new account card. Scan it from the phone that owns this WhatsApp number.</div>
        </form>
      </Modal>

      {/* Rename modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => { if (!renaming) setRenameTarget(null); }}
        title="Rename account"
        subtitle={renameTarget ? `Choose a short name for ${renameTarget.label}.` : ''}
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRenameTarget(null)} disabled={renaming}>Cancel</button>
            <button type="submit" form="wa-rename-form" className="btn btn-primary" disabled={renaming || !renameLabel.trim()}>
              {renaming ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Save name
            </button>
          </>
        )}
      >
        <form id="wa-rename-form" className="wa-mini-form" onSubmit={saveRename}>
          {renameError && <div className="form-error" role="alert"><AlertTriangle size={16} /><span>{renameError}</span></div>}
          <div className="field">
            <label htmlFor="wa-rename-label">Account name</label>
            <input id="wa-rename-label" value={renameLabel} onChange={(e) => setRenameLabel(e.target.value)} maxLength={60} data-autofocus />
          </div>
        </form>
      </Modal>

      {/* Disconnect / remove confirm */}
      <Modal
        open={Boolean(confirm)}
        onClose={() => { if (!busy.startsWith('logout:') && !busy.startsWith('remove:')) setConfirm(null); }}
        title={confirm?.type === 'remove' ? `Remove ${confirm?.account?.label}?` : (confirm?.account?.status === 'qr' ? 'Stop linking this account?' : `Disconnect ${confirm?.account?.label}?`)}
        subtitle={confirm?.type === 'remove'
          ? 'This removes the account and all of its workspace chats, contacts, calls and saved session.'
          : confirm?.account?.status === 'qr'
            ? 'Closes this QR session without linking the account.'
            : 'Unlinks the WhatsApp device and clears synced chats for this account.'}
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-outline" onClick={() => setConfirm(null)} disabled={busy.startsWith('logout:') || busy.startsWith('remove:')}>Keep account</button>
            {confirm?.type === 'remove' ? (
              <button type="button" className="btn btn-danger" onClick={() => removeAccount(confirm.account)} disabled={busy.startsWith('remove:')}>
                {busy.startsWith('remove:') ? <Loader2 size={16} className="spin" /> : <Trash2 size={16} />} {busy.startsWith('remove:') ? 'Removing…' : 'Remove account'}
              </button>
            ) : (
              <button type="button" className="btn btn-danger" onClick={() => logoutAccount(confirm.account)} disabled={busy.startsWith('logout:')}>
                {busy.startsWith('logout:') ? <Loader2 size={16} className="spin" /> : <Unplug size={16} />}
                {busy.startsWith('logout:') ? 'Working…' : confirm?.account?.status === 'qr' ? 'Stop linking' : 'Disconnect account'}
              </button>
            )}
          </>
        )}
      >
        <div className="confirm-copy">
          {confirm?.account && (
            <div className="confirm-person">
              <span className="wa-acct-avatar small"><MessageCircle size={17} /></span>
              <div><strong>{confirm.account.label}</strong><small>{confirm.account.me?.phone ? `+${confirm.account.me.phone}` : accountSubtitle(confirm.account)}</small></div>
            </div>
          )}
          {confirm?.type === 'remove' ? (
            <div className="confirm-warning"><AlertTriangle size={18} /><span>The account is disconnected immediately. {confirm?.account?.status === 'connected' ? 'The linked device is logged out of WhatsApp. ' : ''}All chats and media synced for this account are deleted from WaEmp. This cannot be undone.</span></div>
          ) : (
            <ul className="confirm-list">
              <li><Check size={15} /> Local chats, messages, contacts, calls and downloaded media for this account are cleared.</li>
              <li><Check size={15} /> Its saved WhatsApp session files are deleted from the server.</li>
              <li><Check size={15} /> Other linked accounts and employee logins are not affected.</li>
            </ul>
          )}
        </div>
      </Modal>
    </div>
  );
}
