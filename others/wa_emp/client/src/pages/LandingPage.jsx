import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, BarChart3, Check, CheckCheck, ChevronDown, CircleCheck, Clock,
  Database, Eye, FileText, Image as ImageIcon, KeyRound, LayoutDashboard, LockKeyhole, Menu,
  MessageCircle, Mic, MoreVertical, Paperclip, Pencil, Phone, Plus, QrCode, Radio, RefreshCw,
  Reply, Search, Send, Settings, ShieldCheck, Smartphone, Smile, Sparkles, Star, Trash2,
  UserCheck, UserPlus, UserX, Users, UsersRound, Video, Wifi, X, Zap,
} from 'lucide-react';
import { Logo, LogoMark } from '../components/Logo.jsx';
import Avatar from '../components/Avatar.jsx';

const marqueeItems = [
  'Shared team inbox', 'QR device linking', 'Employee database', 'Live message sync',
  'Photos, video & voice notes', 'Documents', 'Group chats', 'Replies & reactions',
  'Delivery receipts', 'Typing presence', 'Admin console', 'Session revocation',
];

const steps = [
  {
    n: '01', icon: KeyRound, title: 'Admin signs in',
    copy: 'Open the admin console with the workspace owner account. Only admins can link WhatsApp or manage the team.',
    meta: 'Role-protected access',
  },
  {
    n: '02', icon: QrCode, title: 'Scan the WhatsApp QR',
    copy: 'Baileys opens a real linked-device session. Scan the code from WhatsApp → Linked devices and the session is saved for reconnects.',
    meta: 'Auto-refreshing QR · session persisted',
  },
  {
    n: '03', icon: UserPlus, title: 'Add employees from the database',
    copy: 'Pick employees straight from the main employee database — name, login ID, phone and department fill in automatically. Or add someone manually.',
    meta: 'Stored in the main CRM Postgres database',
  },
  {
    n: '04', icon: MessageCircle, title: 'Team opens a full WhatsApp screen',
    copy: 'Every active employee signs in to a familiar WhatsApp-style workspace — the same shared chats, contacts, groups and media, in real time.',
    meta: 'One inbox · every teammate',
  },
];

const faqs = [
  {
    q: 'Do employees need the WhatsApp phone to use the workspace?',
    a: 'No. Once the admin links the number, employees sign in with the email and password created for them and work from the shared inbox. The linked phone should stay reachable periodically — WhatsApp can ask the linked device to re-authenticate if the phone is offline for too long.',
  },
  {
    q: 'Is WaEmp an official WhatsApp or Meta product?',
    a: 'No. WaEmp is an independent, self-hosted workspace built on the open-source Baileys library. It is not affiliated with, endorsed by, or sponsored by WhatsApp or Meta. Use it responsibly and in line with WhatsApp’s terms for your account.',
  },
  {
    q: 'What can employees do from the WhatsApp screen?',
    a: 'Employees can browse chats, search, start a new chat with a phone number, send text, photos, videos, audio, voice notes and documents, reply to messages, react, star messages, delete messages (for themselves or for everyone when WhatsApp allows it), clear chats, and see groups, status updates, channels and call events as they sync from the linked account.',
  },
  {
    q: 'Can employees scan the QR or change the linked number?',
    a: 'No. The QR payload is only ever sent to authenticated admin clients. Employees never receive it. Linking, disconnecting and re-linking WhatsApp all happen from the admin console.',
  },
  {
    q: 'What happens when an employee leaves the team?',
    a: 'Suspend or delete them in the Employees tab. Their login token is invalidated, active sessions and sockets are cut off immediately, and they can no longer open the workspace.',
  },
  {
    q: 'Where are the chats and files stored?',
    a: 'Inside the main UCS CRM backend. Employees, chats, contacts, reactions and call events live in the CRM’s Postgres database in tables prefixed wa_emp_; WhatsApp credentials and on-demand media downloads stay in the server’s others/wa_emp/data folder. Nothing is sent to a third-party WaEmp cloud.',
  },
  {
    q: 'Can the workspace make voice or video calls?',
    a: 'Calls are visible as events (missed, declined, answered) in the Calls view, but starting voice or video calls from the web workspace is not supported. Use the phone for calls. The same applies to posting new status updates.',
  },
];

function FakeQr() {
  const size = 21;
  const cells = [];
  const isFinder = (x, y) => {
    const inBox = (ox, oy) => x >= ox && x < ox + 7 && y >= oy && y < oy + 7;
    return inBox(0, 0) || inBox(size - 7, 0) || inBox(0, size - 7);
  };
  const finderOn = (x, y) => {
    const local = (ox, oy) => {
      const lx = x - ox;
      const ly = y - oy;
      return lx === 0 || ly === 0 || lx === 6 || ly === 6 || (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4);
    };
    if (x < 7 && y < 7) return local(0, 0);
    if (x >= size - 7 && y < 7) return local(size - 7, 0);
    if (x < 7 && y >= size - 7) return local(0, size - 7);
    return false;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const finder = isFinder(x, y);
      const on = finder ? finderOn(x, y) : ((x * 7 + y * 11 + (x * y) % 5 + ((x + y) % 3)) % 4 === 0);
      if (on) cells.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" rx="0.18" />);
    }
  }
  return <svg viewBox={`0 0 ${size} ${size}`} className="fake-qr" aria-hidden="true"><g fill="currentColor">{cells}</g></svg>;
}

function useReveal() {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll('[data-reveal]'));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('is-visible'));
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);
}

function LandingHeader() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const close = () => setOpen(false);
  return (
    <header className={`landing-nav ${scrolled ? 'is-scrolled' : ''}`}>
      <div className="container nav-inner">
        <Link to="/" className="nav-brand" aria-label="WaEmp home"><Logo /></Link>
        <nav className={`nav-links ${open ? 'is-open' : ''}`} aria-label="Primary">
          <a href="#how-it-works" onClick={close}>How it works</a>
          <a href="#features" onClick={close}>Features</a>
          <a href="#admin" onClick={close}>Admin console</a>
          <a href="#security" onClick={close}>Security</a>
          <a href="#faq" onClick={close}>FAQ</a>
          <div className="nav-mobile-actions">
            <Link to="/login/employee" className="btn btn-ghost" onClick={close}>Employee sign in</Link>
            <Link to="/login/admin" className="btn btn-primary" onClick={close}>Admin sign in <ArrowRight size={16} /></Link>
          </div>
        </nav>
        <div className="nav-actions">
          <Link to="/login/employee" className="nav-signin">Employee sign in</Link>
          <Link to="/login/admin" className="btn btn-primary btn-sm">Admin sign in <ArrowRight size={15} /></Link>
        </div>
        <button type="button" className="nav-burger" onClick={() => setOpen((v) => !v)} aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open}>
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>
    </header>
  );
}

function HeroMockup() {
  return (
    <div className="hero-stage" data-reveal="right">
      <div className="hero-blob blob-a" aria-hidden="true" />
      <div className="hero-blob blob-b" aria-hidden="true" />
      <div className="hero-window">
        <div className="hw-bar">
          <div className="hw-dots" aria-hidden="true"><i /><i /><i /></div>
          <div className="hw-url"><LockKeyhole size={11} /> waemp.local/app</div>
          <div className="hw-live"><span className="live-dot" /> Linked</div>
        </div>
        <div className="hw-body">
          <div className="hw-rail" aria-hidden="true">
            <div className="hw-rail-logo"><LogoMark size={26} /></div>
            <span className="hw-rail-icon is-active"><MessageCircle size={17} /></span>
            <span className="hw-rail-icon"><Phone size={16} /></span>
            <span className="hw-rail-icon"><Radio size={16} /></span>
            <span className="hw-rail-icon"><UsersRound size={16} /></span>
            <span className="hw-rail-spacer" />
            <span className="hw-rail-icon"><Settings size={16} /></span>
            <span className="hw-rail-avatar">A</span>
          </div>
          <div className="hw-list">
            <div className="hw-list-head">
              <strong>Chats</strong>
              <span><Plus size={15} /><MoreVertical size={15} /></span>
            </div>
            <div className="hw-search"><Search size={12} /> <span>Search chats</span></div>
            <div className="hw-chat is-active">
              <span className="hw-avatar av-a">DT</span>
              <div className="hw-chat-copy">
                <div><strong>Design Team</strong><time>10:42</time></div>
                <p><CheckCheck size={12} /> Asset pack sent for review</p>
              </div>
            </div>
            <div className="hw-chat">
              <span className="hw-avatar av-b">AM</span>
              <div className="hw-chat-copy">
                <div><strong>Aarav Mehta</strong><time>10:31</time></div>
                <p>Can we ship the revised quote today?</p>
              </div>
              <span className="hw-unread">2</span>
            </div>
            <div className="hw-chat">
              <span className="hw-avatar av-c">PS</span>
              <div className="hw-chat-copy">
                <div><strong>Priya Sharma</strong><time>09:58</time></div>
                <p><Mic size={11} /> Voice message</p>
              </div>
            </div>
            <div className="hw-chat">
              <span className="hw-avatar av-d">OD</span>
              <div className="hw-chat-copy">
                <div><strong>Orders &amp; Dispatch</strong><time>Yesterday</time></div>
                <p>Invoice #4821 shared</p>
              </div>
            </div>
            <div className="hw-chat hw-chat-dim">
              <span className="hw-avatar av-e">RK</span>
              <div className="hw-chat-copy">
                <div><strong>Rhea Kapoor</strong><time>Mon</time></div>
                <p>Thanks, got it!</p>
              </div>
            </div>
          </div>
          <div className="hw-chatpane">
            <div className="hw-chatpane-head">
              <span className="hw-avatar av-a">DT</span>
              <div><strong>Design Team</strong><small>You, Aarav, Priya + 3</small></div>
              <span className="hw-head-icons"><Search size={14} /><Phone size={14} /><MoreVertical size={14} /></span>
            </div>
            <div className="hw-thread">
              <div className="hw-day">TODAY</div>
              <div className="hw-msg in">
                <span className="hw-sender">Aarav</span>
                <p>Final launch creative is ready — sending the pack now.</p>
                <time>10:38</time>
              </div>
              <div className="hw-msg out">
                <p>Perfect. Uploading the revised captions too.</p>
                <time>10:40 <CheckCheck size={12} /></time>
              </div>
              <div className="hw-msg out hw-msg-media">
                <div className="hw-photo">
                  <span className="hw-photo-sun" />
                  <span className="hw-photo-hill h1" />
                  <span className="hw-photo-hill h2" />
                  <span className="hw-photo-label"><ImageIcon size={11} /> launch-banner.png</span>
                </div>
                <p>Option B for the header</p>
                <time>10:41 <CheckCheck size={12} /></time>
              </div>
              <div className="hw-msg in hw-msg-typing">
                <span className="typing-dots"><i /><i /><i /></span> Priya is typing…
              </div>
            </div>
            <div className="hw-composer">
              <Smile size={15} /><span>Type a message</span><span className="hw-comp-right"><Paperclip size={15} /><Mic size={15} /></span>
            </div>
          </div>
        </div>
      </div>

      <div className="float-card card-linked">
        <span className="float-icon float-icon-green"><CircleCheck size={18} /></span>
        <div>
          <strong>WhatsApp linked</strong>
          <small>+91 ••••• 48210 · Baileys session active</small>
        </div>
      </div>
      <div className="float-card card-added">
        <span className="float-avatar">PS</span>
        <div>
          <strong>Priya added to the workspace</strong>
          <small>priya@waemp.local · Support desk</small>
        </div>
        <span className="float-check"><Check size={13} /></span>
      </div>
    </div>
  );
}

function AdminConsoleMock() {
  const rows = [
    { name: 'Priya Sharma', email: 'priya@waemp.local', dept: 'Support desk', status: 'Active', seed: 'p' },
    { name: 'Rohan Mehta', email: 'rohan@waemp.local', dept: 'Sales', status: 'Active', seed: 'r' },
    { name: 'Aisha Khan', email: 'aisha@waemp.local', dept: 'Operations', status: 'Active', seed: 'a' },
    { name: 'Vikram Rao', email: 'vikram@waemp.local', dept: 'Logistics', status: 'Suspended', seed: 'v' },
  ];
  return (
    <div className="console-window" data-reveal="right">
      <div className="console-top">
        <div><span className="console-dot" /><strong>Admin console</strong><small>Employees</small></div>
        <span className="chip chip-green"><Plus size={13} /> Add employee</span>
      </div>
      <div className="console-stats">
        <div><span>Team members</span><strong>04</strong><small><UserCheck size={12} /> 3 active</small></div>
        <div><span>WhatsApp</span><strong className="green">Linked</strong><small><Wifi size={12} /> +91 ••••• 48210</small></div>
        <div><span>Chats synced</span><strong>128</strong><small><RefreshCw size={12} /> live</small></div>
      </div>
      <div className="console-table">
        <div className="console-row console-row-head"><span>Employee</span><span>Department</span><span>Status</span><span /></div>
        {rows.map((row) => (
          <div className="console-row" key={row.email}>
            <span className="console-person"><Avatar name={row.name} seed={row.seed} size={32} /><span><strong>{row.name}</strong><small>{row.email}</small></span></span>
            <span>{row.dept}</span>
            <span><i className={`status-dot ${row.status === 'Active' ? 'on' : 'off'}`} />{row.status}</span>
            <span className="console-actions"><Pencil size={14} /><KeyRound size={14} /><Trash2 size={14} /></span>
          </div>
        ))}
      </div>
      <div className="console-foot"><LockKeyhole size={13} /> Suspended and deleted employees lose access immediately</div>
    </div>
  );
}

function Faq() {
  return (
    <div className="faq-list">
      {faqs.map((item, index) => (
        <details className="faq-item" key={item.q} open={index === 0}>
          <summary>
            <span>{item.q}</span>
            <span className="faq-icon" aria-hidden="true"><Plus size={18} /></span>
          </summary>
          <div className="faq-answer"><p>{item.a}</p></div>
        </details>
      ))}
    </div>
  );
}

export default function LandingPage() {
  useReveal();
  return (
    <div className="landing">
      <LandingHeader />
      <main>
        {/* ------------------------------ Hero ------------------------------ */}
        <section className="hero">
          <div className="hero-grid-bg" aria-hidden="true" />
          <div className="container hero-inner">
            <div className="hero-copy" data-reveal>
              <span className="eyebrow"><span className="eyebrow-dot" /> WhatsApp workspace <span className="eyebrow-sep" /> powered by Baileys</span>
              <h1>One WhatsApp.<br /><em>Your whole team.</em></h1>
              <p className="hero-lead">
                WaEmp turns one linked WhatsApp number into a shared workspace. The admin scans a QR, adds employees from the database, and every teammate signs in to a full WhatsApp-style screen — same chats, same media, live.
              </p>
              <div className="hero-cta">
                <Link to="/login/admin" className="btn btn-primary btn-lg">Admin sign in <ArrowRight size={18} /></Link>
                <Link to="/login/employee" className="btn btn-outline btn-lg">Employee sign in</Link>
              </div>
              <ul className="hero-proof">
                <li><QrCode size={16} /> Scan once, reconnect automatically</li>
                <li><Users size={16} /> Employee logins from your own database</li>
                <li><ShieldCheck size={16} /> No browser extension needed</li>
              </ul>
            </div>
            <HeroMockup />
          </div>
        </section>

        {/* ----------------------------- Marquee ---------------------------- */}
        <div className="marquee" aria-label="Workspace capabilities">
          <div className="marquee-track">
            {[0, 1].map((copy) => (
              <div className="marquee-group" key={copy} aria-hidden={copy === 1}>
                {marqueeItems.map((item) => (
                  <span className="marquee-item" key={`${copy}-${item}`}><Sparkles size={14} /> {item}</span>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* --------------------------- How it works -------------------------- */}
        <section className="section how" id="how-it-works">
          <div className="container">
            <div className="section-head" data-reveal>
              <span className="kicker"><span>01</span> How it works</span>
              <h2>From an unlinked phone to a <em>team inbox</em> in four steps.</h2>
              <p>The admin sets everything up. Employees just sign in — and land in a WhatsApp screen that already feels familiar.</p>
            </div>
            <div className="steps-grid">
              {steps.map((step, index) => {
                const Icon = step.icon;
                return (
                  <article className="step-card" key={step.n} data-reveal style={{ '--delay': `${index * 80}ms` }}>
                    <div className="step-top">
                      <span className="step-num">{step.n}</span>
                      <span className="step-icon"><Icon size={22} /></span>
                    </div>
                    <h3>{step.title}</h3>
                    <p>{step.copy}</p>
                    <span className="step-meta"><Check size={14} /> {step.meta}</span>
                    {index < steps.length - 1 && <span className="step-connector" aria-hidden="true"><ArrowRight size={16} /></span>}
                  </article>
                );
              })}
            </div>
            <div className="flow-strip" data-reveal>
              <div className="flow-node"><span className="flow-ico"><KeyRound size={17} /></span><div><small>Step 1</small><strong>Admin login</strong></div></div>
              <ArrowRight size={18} className="flow-arrow" />
              <div className="flow-node"><span className="flow-ico"><QrCode size={17} /></span><div><small>Step 2</small><strong>Scan QR</strong></div></div>
              <ArrowRight size={18} className="flow-arrow" />
              <div className="flow-node"><span className="flow-ico"><Database size={17} /></span><div><small>Step 3</small><strong>Add employees</strong></div></div>
              <ArrowRight size={18} className="flow-arrow" />
              <div className="flow-node flow-node-accent"><span className="flow-ico"><MessageCircle size={17} /></span><div><small>Step 4</small><strong>Team logs in</strong></div></div>
            </div>
          </div>
        </section>

        {/* ----------------------------- Features ---------------------------- */}
        <section className="section features" id="features">
          <div className="container">
            <div className="section-head" data-reveal>
              <span className="kicker"><span>02</span> Everything in one place</span>
              <h2>All the WhatsApp things your team touches, <em>in one window.</em></h2>
              <p>A serious set of workspace features behind a UI your team already knows how to use. No second app to learn.</p>
            </div>

            <div className="bento">
              <article className="feature-card f-shared" data-reveal>
                <div className="f-copy">
                  <span className="f-icon"><MessageCircle size={20} /></span>
                  <h3>A shared inbox, not a shared password</h3>
                  <p>Every employee gets their own login to the same linked WhatsApp number. Chats, unread counts and replies stay in sync for whoever is on shift.</p>
                  <ul className="f-list">
                    <li><Check size={15} /> Search chats by name or message</li>
                    <li><Check size={15} /> Filter by unread or groups</li>
                    <li><Check size={15} /> Mark chats read for the workspace</li>
                  </ul>
                </div>
                <div className="f-visual f-visual-inbox" aria-hidden="true">
                  <div className="mini-inbox">
                    <div className="mini-inbox-head"><strong>Chats</strong><span><Plus size={14} /><MoreVertical size={14} /></span></div>
                    <div className="mini-search"><Search size={12} /> Search chats</div>
                    <div className="mini-chips"><span className="on">All</span><span>Unread</span><span>Groups</span></div>
                    {[
                      ['AM', 'Aarav Mehta', '10:31', 'Can we ship the revised quote today?', '2', 'av-b'],
                      ['DT', 'Design Team', '10:42', 'Asset pack sent for review', '', 'av-a'],
                      ['PS', 'Priya Sharma', '09:58', 'Voice message', '1', 'av-c'],
                      ['OD', 'Orders & Dispatch', 'Yesterday', 'Invoice #4821 shared', '', 'av-d'],
                    ].map(([ini, name, time, preview, unread, av]) => (
                      <div className={`mini-chat ${name === 'Design Team' ? 'active' : ''}`} key={name}>
                        <span className={`hw-avatar ${av}`}>{ini}</span>
                        <div><div><strong>{name}</strong><time>{time}</time></div><p>{preview}</p></div>
                        {unread && <span className="hw-unread">{unread}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              </article>

              <article className="feature-card f-qr" data-reveal style={{ '--delay': '80ms' }}>
                <span className="f-icon"><QrCode size={20} /></span>
                <h3>Pair once with a QR code</h3>
                <p>Baileys creates a genuine linked-device session. The QR refreshes on its own until you scan it, and the session survives server restarts.</p>
                <div className="f-qr-visual" aria-hidden="true">
                  <div className="qr-card">
                    <FakeQr />
                    <span className="qr-corner c1" /><span className="qr-corner c2" /><span className="qr-corner c3" /><span className="qr-corner c4" />
                  </div>
                  <div className="qr-status">
                    <span className="qr-pulse" />
                    <div><strong>Waiting for scan</strong><small>QR refreshes automatically</small></div>
                  </div>
                </div>
              </article>

              <article className="feature-card f-access" data-reveal>
                <span className="f-icon f-icon-coral"><Users size={20} /></span>
                <h3>Employee access from your database</h3>
                <p>Search your main employee database by name, login ID or employee ID. Pick someone and their details fill in — reuse their existing employee password or set a new one.</p>
                <div className="f-access-visual" aria-hidden="true">
                  <div className="avatar-stack">
                    <Avatar name="Priya Sharma" seed="p" size={40} />
                    <Avatar name="Rohan Mehta" seed="r" size={40} />
                    <Avatar name="Aisha Khan" seed="a" size={40} />
                    <span className="avatar-more">+9</span>
                  </div>
                  <div className="role-toggle"><span className="role-chip active"><ShieldCheck size={13} /> Admin</span><span className="role-chip"><Users size={13} /> Employee</span></div>
                </div>
              </article>

              <article className="feature-card f-realtime" data-reveal style={{ '--delay': '80ms' }}>
                <span className="f-icon f-icon-blue"><Zap size={20} /></span>
                <h3>Real-time sync across the team</h3>
                <p>New messages, replies, reactions, receipts and edits to chats appear instantly over Socket.IO — even when the whole team is in the same conversation.</p>
                <div className="f-realtime-visual" aria-hidden="true">
                  <div className="rt-bubble in">Sending the tracking link now.</div>
                  <div className="rt-bubble out">Received <CheckCheck size={14} /></div>
                  <div className="rt-typing"><span className="typing-dots"><i /><i /><i /></span> Someone is typing…</div>
                </div>
              </article>

              <article className="feature-card f-media" data-reveal style={{ '--delay': '160ms' }}>
                <span className="f-icon f-icon-violet"><ImageIcon size={20} /></span>
                <h3>Rich media, front and centre</h3>
                <p>Photos and videos with lightbox previews, documents with download, custom voice-note playback and file attachments up to 24 MB.</p>
                <div className="f-media-visual" aria-hidden="true">
                  <span className="media-chip"><ImageIcon size={16} /> Photo</span>
                  <span className="media-chip"><Video size={16} /> Video</span>
                  <span className="media-chip"><Mic size={16} /> Voice note</span>
                  <span className="media-chip"><FileText size={16} /> Document</span>
                </div>
              </article>

              <article className="feature-card f-groups" data-reveal>
                <span className="f-icon"><UsersRound size={20} /></span>
                <h3>Groups, contacts &amp; communities views</h3>
                <p>Group chats show participant names and admin badges. Contacts power a searchable new-chat picker and typing indicators.</p>
                <div className="f-groups-visual" aria-hidden="true">
                  <div className="grp-row"><span className="grp-ico"><UsersRound size={16} /></span><div><strong>Design Team</strong><small>6 participants · 2 admins</small></div><span className="grp-tag">Group</span></div>
                  <div className="grp-row"><span className="grp-ico grp-ico-alt"><UsersRound size={16} /></span><div><strong>Orders &amp; Dispatch</strong><small>12 participants · 1 admin</small></div><span className="grp-tag">Group</span></div>
                </div>
              </article>

              <article className="feature-card f-controls" data-reveal style={{ '--delay': '80ms' }}>
                <span className="f-icon f-icon-coral"><Reply size={20} /></span>
                <h3>Replies, reactions &amp; receipts</h3>
                <p>Quote any message, react with emoji, star important ones, and see sent, delivered, read and played ticks update as they happen.</p>
                <div className="f-controls-visual" aria-hidden="true">
                  <div className="reply-demo">
                    <span className="reply-bar" />
                    <div><strong>Priya Sharma</strong><small>Invoice #4821 shared</small></div>
                  </div>
                  <div className="react-demo"><span>❤️</span><span>👍 2</span><span>😂</span><span className="react-add"><Smile size={13} /></span></div>
                  <div className="ticks-demo"><span>Sent <Check size={13} /></span><span>Delivered <CheckCheck size={13} /></span><span className="read">Read <CheckCheck size={13} /></span></div>
                </div>
              </article>

              <article className="feature-card f-admin" data-reveal style={{ '--delay': '160ms' }}>
                <span className="f-icon f-icon-blue"><LayoutDashboard size={20} /></span>
                <h3>Admin console built in</h3>
                <p>See connection health, sync progress and team counts at a glance, then jump into the workspace as admin whenever you need to help.</p>
                <div className="f-admin-visual" aria-hidden="true">
                  <div className="spark-card"><small>Messages synced</small><strong>1,284</strong><span className="spark-bars"><i /><i /><i /><i /><i /><i /><i /></span></div>
                  <div className="spark-card"><small>Team online</small><strong>4 / 5</strong><span className="spark-people"><Avatar name="P" seed="p" size={24} /><Avatar name="R" seed="r" size={24} /><Avatar name="A" seed="a" size={24} /><span>+1</span></span></div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* ---------------------------- Admin band --------------------------- */}
        <section className="section admin-band" id="admin">
          <div className="container admin-band-inner">
            <div className="admin-band-copy" data-reveal>
              <span className="kicker kicker-light"><span>03</span> Admin console</span>
              <h2>Run the workspace from <em>one calm screen.</em></h2>
              <p className="lead">Before any employee can log in, the admin decides who gets in and which WhatsApp number they share. The console keeps all of it in view.</p>
              <ul className="admin-points">
                <li><span><QrCode size={18} /></span><div><strong>Connect &amp; monitor WhatsApp</strong><small>Live status, QR pairing, sync progress and a safe disconnect with confirmation.</small></div></li>
                <li><span><UserPlus size={18} /></span><div><strong>Add employees from the database in seconds</strong><small>Pull name, login ID, phone and department from your employee records — then reuse their existing password or generate a new one.</small></div></li>
                <li><span><KeyRound size={18} /></span><div><strong>Reset or revoke access</strong><small>One-click password reset, suspend, reactivate or delete — old sessions stop working immediately.</small></div></li>
                <li><span><LayoutDashboard size={18} /></span><div><strong>Open the workspace as admin</strong><small>Jump straight into the same chat screen your team uses, with a shortcut back to the console.</small></div></li>
              </ul>
              <Link to="/login/admin" className="btn btn-lime btn-lg">Open admin console <ArrowUpRight size={18} /></Link>
            </div>
            <AdminConsoleMock />
          </div>
        </section>

        {/* ------------------------------ Security --------------------------- */}
        <section className="section security" id="security">
          <div className="container">
            <div className="security-head" data-reveal>
              <span className="kicker"><span>04</span> Security by design</span>
              <h2>Built for a shared number, <em>not shared logins.</em></h2>
              <p>Everyone gets their own account, every token is revocable, and the WhatsApp session never leaves the admin&apos;s control.</p>
            </div>
            <div className="security-grid">
              {[
                { icon: QrCode, title: 'QR stays admin-only', copy: 'The live QR payload and session controls are only sent to authenticated admin sockets. Employees waiting on a link never see the code.' },
                { icon: LockKeyhole, title: 'Hashed passwords & revocable sessions', copy: 'Passwords are hashed with bcrypt. Every JWT is checked against the live user record and a token version, so password resets cut old sessions off.' },
                { icon: UserX, title: 'Instant offboarding', copy: 'Suspending or deleting an employee invalidates their token and disconnects their live socket straight away — no waiting for expiry.' },
                { icon: Database, title: 'Your server, your data', copy: 'WaEmp’s tables live in the main UCS CRM Postgres database; Baileys auth files and downloaded media stay on the server in others/wa_emp/data. Nothing goes to a WaEmp cloud.' },
              ].map((item, index) => {
                const Icon = item.icon;
                return (
                  <article className="security-card" key={item.title} data-reveal style={{ '--delay': `${index * 70}ms` }}>
                    <span className="sec-icon"><Icon size={22} /></span>
                    <h3>{item.title}</h3>
                    <p>{item.copy}</p>
                  </article>
                );
              })}
            </div>
            <p className="security-note" data-reveal><ShieldCheck size={16} /> Independent project built on Baileys. Not affiliated with WhatsApp or Meta. Review WhatsApp&apos;s terms before using automation on your number.</p>
          </div>
        </section>

        {/* -------------------------------- FAQ ------------------------------ */}
        <section className="section faq" id="faq">
          <div className="container faq-inner">
            <div className="faq-intro" data-reveal>
              <span className="kicker"><span>05</span> Straight answers</span>
              <h2>Questions, <em>answered plainly.</em></h2>
              <p>What WaEmp does, what it deliberately does not do, and where your data sits.</p>
              <div className="faq-card">
                <LogoMark size={34} />
                <div><strong>Still deciding?</strong><small>Sign in as admin with the local setup account and try the whole flow on your machine.</small></div>
                <Link to="/login/admin" className="btn btn-primary btn-sm">Admin sign in <ArrowRight size={15} /></Link>
              </div>
            </div>
            <div data-reveal="right"><Faq /></div>
          </div>
        </section>

        {/* -------------------------------- CTA ------------------------------ */}
        <section className="cta-section">
          <div className="container">
            <div className="cta-band" data-reveal>
              <div className="cta-shape cta-shape-a" aria-hidden="true" />
              <div className="cta-shape cta-shape-b" aria-hidden="true" />
              <span className="eyebrow eyebrow-on-dark"><span className="eyebrow-dot" /> Ready when your team is</span>
              <h2>Put your whole team on <em>one WhatsApp.</em></h2>
              <p>Sign in as admin, scan the QR, add your first employee. It takes less time than explaining a shared password.</p>
              <div className="hero-cta">
                <Link to="/login/admin" className="btn btn-lime btn-lg">Start as admin <ArrowRight size={18} /></Link>
                <Link to="/login/employee" className="btn btn-ghost-light btn-lg">I&apos;m an employee</Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="container footer-inner">
          <div className="footer-brand">
            <Logo />
            <p>One WhatsApp number. A whole team working from a familiar inbox.</p>
          </div>
          <div className="footer-cols">
            <div><strong>Product</strong><a href="#how-it-works">How it works</a><a href="#features">Features</a><a href="#admin">Admin console</a><a href="#security">Security</a></div>
            <div><strong>Access</strong><Link to="/login/admin">Admin sign in</Link><Link to="/login/employee">Employee sign in</Link><a href="#faq">FAQ</a></div>
            <div><strong>Built with</strong><span>Baileys 7</span><span>Main backend · Node.js &amp; PostgreSQL</span><span>React &amp; Socket.IO</span></div>
          </div>
        </div>
        <div className="container footer-bottom">
          <span>© {new Date().getFullYear()} WaEmp Workspace. Self-hosted on your server.</span>
          <span>Independent project — not affiliated with WhatsApp or Meta.</span>
        </div>
      </footer>
    </div>
  );
}
