import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, ArrowRight, Check, CheckCheck, Eye, EyeOff, KeyRound, LockKeyhole,
  Mail, QrCode, ShieldCheck, Sparkles, Users,
} from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { api } from '../api.js';
import { Logo } from '../components/Logo.jsx';
import Avatar from '../components/Avatar.jsx';

export default function LoginPage() {
  const params = useParams();
  const mode = params.mode === 'admin' ? 'admin' : 'employee';
  const navigate = useNavigate();
  const location = useLocation();
  const { login, logout } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [info, setInfo] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api('/auth/info').then((data) => { if (!cancelled) setInfo(data); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setError('');
    setPassword('');
    setShowPassword(false);
  }, [mode]);

  const defaultAdmin = info?.defaultAdmin;
  const showDemo = mode === 'admin' && defaultAdmin?.email && defaultAdmin?.password;

  const fillDemo = () => {
    setEmail(defaultAdmin.email);
    setPassword(defaultAdmin.password);
    setError('');
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      if (mode === 'admin' && user.role !== 'admin') {
        logout();
        setError('That is an employee account. Use the Employee sign in tab above.');
        return;
      }
      const fallback = user.role === 'admin' ? '/admin' : '/app';
      const from = location.state?.from;
      const canUseFrom = from && (from.startsWith('/admin') ? user.role === 'admin' : from.startsWith('/app'));
      navigate(canUseFrom ? from : fallback, { replace: true });
    } catch (err) {
      setError(err.message || 'Sign in failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <div className="auth-aside-grid" aria-hidden="true" />
        <div className="auth-aside-top">
          <Link to="/" aria-label="WaEmp home"><Logo light /></Link>
          <Link to="/" className="auth-back"><ArrowLeft size={15} /> Back to site</Link>
        </div>
        <div className="auth-aside-copy">
          <span className="eyebrow eyebrow-on-dark"><span className="eyebrow-dot" /> {mode === 'admin' ? 'Admin console access' : 'Employee workspace access'}</span>
          <h1>Your WhatsApp,<br /><em>ready for the team.</em></h1>
          <p>{mode === 'admin'
            ? 'Sign in to link the WhatsApp number, build your employee list and keep an eye on the shared inbox.'
            : 'Sign in with the login ID and password your workspace admin set up. Your shared WhatsApp chats are waiting inside.'}</p>
        </div>

        <div className="aa-art" aria-hidden="true">
          <div className="aa-chat">
            <div className="aa-chat-head">
              <Avatar name="Design Team" seed="design-team" size={34} />
              <div><strong>Design Team</strong><small>Shared workspace</small></div>
              <span className="aa-live"><span className="live-dot" /> live</span>
            </div>
            <div className="aa-msg in">Final launch creative is ready — sending the pack now.</div>
            <div className="aa-msg out">Perfect. Uploading the revised captions too. <CheckCheck size={13} /></div>
            <div className="aa-typing"><span className="typing-dots"><i /><i /><i /></span> Priya is typing…</div>
          </div>
          <div className="aa-float aa-float-a">
            <span className="aa-float-ico"><QrCode size={18} /></span>
            <div><strong>Admin scanned</strong><small>WhatsApp connected</small></div>
            <span className="aa-check"><Check size={13} /></span>
          </div>
          <div className="aa-float aa-float-b">
            <span className="aa-float-ico aa-float-ico-coral"><Users size={18} /></span>
            <div><strong>Team added</strong><small>4 active employees</small></div>
          </div>
        </div>

        <ul className="auth-aside-points">
          <li><QrCode size={16} /> QR linking powered by Baileys</li>
          <li><Users size={16} /> One shared inbox for every employee</li>
          <li><ShieldCheck size={16} /> Admin-controlled access, revocable instantly</li>
        </ul>
      </aside>

      <main className="auth-main">
        <div className="auth-mobile-top">
          <Link to="/" aria-label="WaEmp home"><Logo /></Link>
          <Link to="/" className="auth-back auth-back-dark"><ArrowLeft size={15} /> Home</Link>
        </div>

        <div className="auth-card">
          <div className="auth-tabs" role="tablist" aria-label="Sign in as">
            <Link to="/login/admin" role="tab" aria-selected={mode === 'admin'} className={mode === 'admin' ? 'is-active' : ''}>
              <ShieldCheck size={15} /> Admin
            </Link>
            <Link to="/login/employee" role="tab" aria-selected={mode === 'employee'} className={mode === 'employee' ? 'is-active' : ''}>
              <Users size={15} /> Employee
            </Link>
          </div>

          <div className="auth-heading">
            <span className="auth-mini-kicker">{mode === 'admin' ? <ShieldCheck size={15} /> : <Sparkles size={15} />} {mode === 'admin' ? 'Workspace owner' : 'Team member'}</span>
            <h2>{mode === 'admin' ? 'Admin sign in' : 'Employee sign in'}</h2>
            <p>{mode === 'admin'
              ? 'Link WhatsApp, add employees and manage who can open the shared inbox.'
              : 'Use your employee login ID (or work email) and password. If your admin picked you from the employee database, your existing employee password works too.'}</p>
          </div>

          {error && (
            <div className="form-error" role="alert"><AlertCircle size={17} /><span>{error}</span></div>
          )}

          <form className="auth-form" onSubmit={onSubmit} noValidate>
            <div className="field">
              <label htmlFor="login-email">Login ID / work email</label>
              <div className="input-wrap">
                <Mail size={17} />
                <input
                  id="login-email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  placeholder={mode === 'admin' ? 'admin@waemp.local' : 'name@company.com or employee login ID'}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div className="input-wrap">
                <LockKeyhole size={17} />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button
                  type="button"
                  className="icon-btn input-action"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            <button type="submit" className="btn btn-primary btn-lg btn-block auth-submit" disabled={submitting || !email || !password}>
              {submitting ? 'Signing in…' : mode === 'admin' ? 'Open admin console' : 'Open WhatsApp workspace'}
              {!submitting && <ArrowRight size={17} />}
            </button>
          </form>

          {showDemo && (
            <div className="auth-demo">
              <div className="auth-demo-top">
                <span><KeyRound size={15} /> Local demo admin</span>
                <button type="button" className="link-btn" onClick={fillDemo}>Fill credentials</button>
              </div>
              <div className="auth-demo-grid">
                <div><small>Email</small><code>{defaultAdmin.email}</code></div>
                <div><small>Password</small><code>{defaultAdmin.password}</code></div>
              </div>
              <p>These are the seeded local credentials. Change the password after your first sign in.</p>
            </div>
          )}

          {mode === 'employee' && (
            <p className="auth-foot-note">
              Don&apos;t have a login yet? Ask your workspace admin to add you from the Employees tab.
            </p>
          )}
          {mode === 'admin' && !showDemo && (
            <p className="auth-foot-note">
              No hint shown because the default admin password is no longer active. Use your configured admin credentials.
            </p>
          )}

          <div className="auth-switch">
            {mode === 'admin'
              ? <span>Not an admin? <Link to="/login/employee">Sign in as employee</Link></span>
              : <span>Workspace owner? <Link to="/login/admin">Open admin sign in</Link></span>}
          </div>
        </div>
      </main>
    </div>
  );
}
