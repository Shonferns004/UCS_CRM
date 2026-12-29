import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, ArrowRight, Loader2, MessageCircle, Phone, Search, UserRound } from 'lucide-react';
import Modal from '../Modal.jsx';
import Avatar from '../Avatar.jsx';
import { api } from '../../api.js';
import { jidUser } from '../../utils.js';

function contactDigits(contact) {
  const phone = String(contact.phone || '').replace(/[^\d]/g, '');
  if (phone.length >= 7) return phone;
  if (String(contact.jid || '').endsWith('@s.whatsapp.net')) {
    const user = jidUser(contact.jid).replace(/[^\d]/g, '');
    if (user.length >= 7) return user;
  }
  return '';
}

export default function NewChatModal({ open, onClose, onStarted, chats = [] }) {
  const [contacts, setContacts] = useState([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [contactsError, setContactsError] = useState('');
  const [search, setSearch] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setError('');
    setStarting('');
    setPhone('');
    setSearch('');
    setLoadingContacts(true);
    setContactsError('');
    api('/contacts')
      .then((data) => { if (!cancelled) setContacts(data.contacts || []); })
      .catch((err) => { if (!cancelled) setContactsError(err.message || 'Could not load contacts.'); })
      .finally(() => { if (!cancelled) setLoadingContacts(false); });
    return () => { cancelled = true; };
  }, [open]);

  const chatByJid = useMemo(() => new Map(chats.map((c) => [c.jid, c])), [chats]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) => (
      String(c.name || '').toLowerCase().includes(q)
      || String(c.phone || '').includes(q.replace(/[^\d]/g, '') || '___')
      || String(c.jid || '').toLowerCase().includes(q)
    ));
  }, [contacts, search]);

  const openExisting = (chat) => {
    onStarted?.(chat);
    onClose?.();
  };

  const startWithPhone = async (rawPhone) => {
    const digits = String(rawPhone || '').replace(/[^\d]/g, '');
    setError('');
    if (digits.length < 7 || digits.length > 15) {
      setError('Enter the full phone number with country code, e.g. 919876543210.');
      return;
    }
    setStarting(digits);
    try {
      const data = await api('/chats/start', { method: 'POST', body: { phone: digits } });
      onStarted?.(data.chat);
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not start that chat.');
    } finally {
      setStarting('');
    }
  };

  const submitPhone = (event) => {
    event.preventDefault();
    if (!starting) startWithPhone(phone);
  };

  return (
    <Modal
      open={open}
      onClose={() => { if (!starting) onClose?.(); }}
      title="New chat"
      subtitle="Pick someone from your contacts or start a conversation with a phone number."
      size="md"
    >
      <div className="newchat">
        <form className="newchat-phone" onSubmit={submitPhone}>
          <label htmlFor="newchat-phone-input">Start with a phone number</label>
          <div className="newchat-phone-row">
            <div className="input-wrap">
              <Phone size={17} />
              <input
                id="newchat-phone-input"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 919876543210"
                inputMode="tel"
                autoComplete="off"
                disabled={Boolean(starting)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={!phone.trim() || Boolean(starting)}>
              {starting && starting === phone.replace(/[^\d]/g, '') ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />}
              Start chat
            </button>
          </div>
          <small>Include the country code. WhatsApp will be asked whether this number exists before the chat opens.</small>
        </form>

        {error && <div className="form-error" role="alert"><AlertCircle size={17} /><span>{error}</span></div>}

        <div className="newchat-divider"><span>or choose a contact</span></div>

        <div className="newchat-search">
          <Search size={17} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search contacts" aria-label="Search contacts" />
        </div>

        <div className="newchat-list">
          {loadingContacts ? (
            <div className="newchat-state"><Loader2 size={20} className="spin" /><span>Loading contacts…</span></div>
          ) : contactsError ? (
            <div className="newchat-state is-error"><AlertCircle size={20} /><span>{contactsError}</span></div>
          ) : filtered.length === 0 ? (
            <div className="newchat-state">
              <UserRound size={22} />
              <span>{contacts.length === 0 ? 'No synced contacts yet. You can still start a chat using a phone number above.' : 'No contacts match that search.'}</span>
            </div>
          ) : (
            filtered.map((contact) => {
              const digits = contactDigits(contact);
              const existing = chatByJid.get(contact.jid) || (digits ? chats.find((c) => jidUser(c.jid).replace(/[^\d]/g, '') === digits) : null);
              const canStart = Boolean(existing || digits);
              const busy = starting === digits && Boolean(digits);
              return (
                <button
                  key={contact.jid}
                  type="button"
                  className="newchat-contact"
                  disabled={!canStart || Boolean(starting)}
                  onClick={() => (existing ? openExisting(existing) : startWithPhone(digits))}
                >
                  <Avatar name={contact.name} seed={contact.jid} size={42} />
                  <span className="newchat-contact-copy">
                    <strong>{contact.name}</strong>
                    <small>{contact.phone ? `+${contact.phone.replace(/[^\d]/g, '')}` : contact.about || 'WhatsApp contact'}</small>
                  </span>
                  {busy ? <Loader2 size={17} className="spin" /> : existing ? <span className="newchat-open"><MessageCircle size={14} /> Open</span> : digits ? <ArrowRight size={17} /> : <span className="newchat-nophone">No number</span>}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
