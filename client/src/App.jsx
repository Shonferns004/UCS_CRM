import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom'
import { UcsProvider, useUcs } from './store'
import { SalaryPrivacyProvider } from './context/SalaryPrivacyContext'
import { lazy, Suspense, Component, useEffect, useLayoutEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { getSocket } from './lib/socket'
import Login from './pages/Login'
import TempPage from './pages/TempPage'
import NoticesBar from './components/NoticesBar'
import MeetingGate from './components/MeetingGate'
import { ChatUnreadProvider } from './components/chat/ChatUnreadProvider'
import SidebarHoverIntent from './components/admin-sidebar/SidebarHoverIntent'
import ChatFabHost from './components/chat/ChatFabHost'
import NoticePopupHost from './components/chat/NoticePopupHost'
import TicketPopupHost from './components/TicketPopupHost'

// Each panel is a separate download. A user only ever pays for the panel they
// are routed into instead of every panel on every login.
const SuperAdminPanel = lazy(() => import('./panels/super-admin/SuperAdminPanel'))
const HRPanel = lazy(() => import('./panels/hr/HRPanel'))
const AccountsPanel = lazy(() => import('./panels/accounts/AccountsPanel'))
const NgoAdminPanel = lazy(() => import('./panels/ngo-admin/NgoAdminPanel'))
const FROPanel = lazy(() => import('./panels/fro/FROPanel'))
const RecruiterPanel = lazy(() => import('./panels/recruiter/RecruiterPanel'))
const EventHeadPanel = lazy(() => import('./panels/event-head/EventHeadPanel'))
const ReceiptPrintPage = lazy(() => import('./panels/accounts/ReceiptPrintPage'))
const HrFormPrintPage = lazy(() => import('./panels/hr/HrFormPrintPage'))
const DocumentationPanel = lazy(() => import('./panels/documentation/DocumentationPanel'))

const DevPanel = lazy(() => import('./panels/dev-panel/DevPanel'))
const SocialPanel = lazy(() => import('./panels/social/SocialPanel'))
const SimCardPanel = lazy(() => import('./panels/sim-card/SimCardPanel'))

const ROLE_PATHS = {
  super_admin: '/sa',
  admin: '/ngo-admin',
  hr: '/hr',
  accounts: '/accounts',
  recruiter: '/recruiter',
  fro: '/fro',
  worker: '/fro',
  event_head: '/event-head',
  event_manager: '/event-head',
  'Event Manager': '/event-head',
  'Event Head': '/event-head',
  digital: '/social',
  developer: '/dev-panel',
  developers: '/dev-panel',
  tester: '/dev-panel',
  social: '/social',
}

const ROLE_PANELS = {
  super_admin: { panel: SuperAdminPanel, cls: 'panel-sa' },
  admin: { panel: NgoAdminPanel, cls: 'panel-ngo-admin' },
  hr: { panel: HRPanel, cls: 'panel-hr' },
  accounts: { panel: AccountsPanel, cls: 'panel-accounts' },
  fro: { panel: FROPanel, cls: 'panel-fro' },
  recruiter: { panel: RecruiterPanel, cls: 'panel-recruiter' },
  event_head: { panel: EventHeadPanel, cls: 'panel-event-head' },
  event_manager: { panel: EventHeadPanel, cls: 'panel-event-head' },
  'Event Manager': { panel: EventHeadPanel, cls: 'panel-event-head' },
  'Event Head': { panel: EventHeadPanel, cls: 'panel-event-head' },
  digital: { panel: SocialPanel, cls: 'panel-dev' },
  developer: { panel: DevPanel, cls: 'panel-dev' },
  developers: { panel: DevPanel, cls: 'panel-dev' },
  tester: { panel: DevPanel, cls: 'panel-dev' },
  social: { panel: SocialPanel, cls: 'panel-dev' },
}

function ProtectedRoute({ role, children }) {
  const { user } = useUcs()
  const allowedRoles = Array.isArray(role) ? role : [role]
  if (!user) return <Navigate to="/login" replace />
  if (allowedRoles.includes('*')) return children
  if (user.role === 'super_admin' && (allowedRoles.includes('super_admin') || allowedRoles.includes('*'))) return children
  if (!allowedRoles.includes(user.role) && !allowedRoles.includes(user.department)) {
    return <AccessDenied />
  }
  return children
}

function PanelFallback() {
  const [supportOpen, setSupportOpen] = useState(false)
  const rootRef = useRef(null)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    const ctx = gsap.context(() => {
      // Ambient watermark drift
      gsap.to('.ucs-ld-echo', {
        scale: 1.06,
        y: -10,
        duration: 3.5,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      })

      // Staggered wave on the U C S tiles
      gsap.utils.toArray('.ucs-ld-char').forEach((el, i) => {
        gsap.to(el, {
          y: -10,
          rotation: i === 0 ? -4 : i === 2 ? 4 : 0,
          duration: 0.7,
          delay: i * 0.14,
          repeat: -1,
          yoyo: true,
          ease: 'power2.inOut',
        })
      })

      // Pulsing eyebrow dot
      gsap.to('.ucs-ld-dot', {
        scale: 1.45,
        opacity: 0.45,
        duration: 0.8,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      })

      // Vertical word-slot roller
      const slot = root.querySelector('.ucs-ld-word-slot')
      const stepHeight = slot?.clientHeight || 36
      const wordTl = gsap.timeline({ repeat: -1 })
      for (let step = 1; step <= 4; step++) {
        wordTl.to('.ucs-ld-word-track', {
          y: -step * stepHeight,
          duration: 0.65,
          ease: 'back.out(1.4)',
        })
        wordTl.to({}, { duration: 1.1 })
      }
      wordTl.set('.ucs-ld-word-track', { y: 0 })

      // Progress bar + live counter loop
      const counter = { val: 8 }
      const barEl = root.querySelector('.ucs-ld-bar')
      const counterEl = root.querySelector('.ucs-ld-counter')
      const phaseEl = root.querySelector('.ucs-ld-phase')
      const phases = ['Initializing', 'Syncing FROs', 'Connecting Chat', 'Ready']
      const update = () => {
        const v = Math.round(counter.val)
        if (counterEl) counterEl.textContent = `${String(v).padStart(3, '0')}%`
        if (phaseEl) phaseEl.textContent = phases[v < 30 ? 0 : v < 65 ? 1 : v < 95 ? 2 : 3]
      }
      update()

      const barTl = gsap.timeline({ repeat: -1, repeatDelay: 0.6 })
      barTl.fromTo(
        barEl,
        { width: '8%' },
        { width: '100%', duration: 5.2, ease: 'power2.inOut' },
        0
      )
      barTl.fromTo(
        counter,
        { val: 8 },
        { val: 100, duration: 5.2, ease: 'power2.inOut', onUpdate: update },
        0
      )
    }, root)

    return () => ctx.revert()
  }, [])

  return (
    <div ref={rootRef} className="ucs-ld-page">
      <div className="ucs-ld-echo" aria-hidden="true">UCS</div>

      <section className="ucs-ld-stage" aria-label="Loading workspace">
        <div className="ucs-ld-eyebrow">
          <span className="ucs-ld-dot" aria-hidden="true" />
          <span>UFS Admin Panel</span>
        </div>

        <div className="ucs-ld-brand" aria-label="UCS">
          <span className="ucs-ld-char">U</span>
          <span className="ucs-ld-char is-soft">C</span>
          <span className="ucs-ld-char">S</span>
        </div>

        <div className="ucs-ld-heading-wrap">
          <h1 className="ucs-ld-heading">
            <span>Loading your</span>
            <span className="ucs-ld-word-slot" aria-hidden="true">
              <span className="ucs-ld-word-track">
                <span className="ucs-ld-word">panel...</span>
                <span className="ucs-ld-word">stations...</span>
                <span className="ucs-ld-word">telemetry...</span>
                <span className="ucs-ld-word">channels...</span>
                <span className="ucs-ld-word">panel...</span>
              </span>
            </span>
          </h1>
          <p className="ucs-ld-sub">
            Bringing live FRO metrics, tickets, and UCS Chat online.
          </p>
        </div>

        <div className="ucs-ld-progress">
          <div className="ucs-ld-track" role="progressbar" aria-label="Loading progress">
            <div className="ucs-ld-bar" />
          </div>
          <div className="ucs-ld-progress-meta">
            <span className="ucs-ld-phase">Initializing</span>
            <span className="ucs-ld-counter">008%</span>
          </div>
        </div>
      </section>

      <div className="ucs-ld-support">
        {supportOpen && (
          <div className="ucs-ld-popover" role="dialog" aria-label="Sign-in help">
            <div className="ucs-ld-popover-head">
              <span>Need help signing in?</span>
              <button
                type="button"
                className="ucs-ld-pop-close"
                onClick={() => setSupportOpen(false)}
                aria-label="Close help"
              >
                ×
              </button>
            </div>
            <p>
              If loading takes longer than 15 seconds, contact Super Admin or check
              your station network.
            </p>
          </div>
        )}
        <button
          type="button"
          className="ucs-ld-fab"
          aria-label="Open support chat"
          onClick={() => setSupportOpen((open) => !open)}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
        </button>
      </div>
    </div>
  )
}

function PanelWrapper({ roleKey }) {
  const location = useLocation()
  const hostRef = useRef(null)
  const mapping = ROLE_PANELS[roleKey]

  // A short, power-out entrance on every route change. The panel chunks are
  // lazy, so a MutationObserver starts the first entrance when the main shell
  // finally appears instead of animating the fallback card.
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host || !mapping) return undefined

    let observer = null
    let ctx = null
    let played = false

    const play = () => {
      if (played) return true
      const el = host.querySelector('.sim-main, .main, main')
      if (!el) return false
      played = true
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true
      ctx = gsap.context(() => {
        // clearProps is essential: a non-none transform on `.main` turns it
        // into the containing block for position:fixed descendants, which
        // pushes panel modals (centered in the full page height) off-screen.
        gsap.fromTo(el,
          { autoAlpha: 0, y: 10 },
          { autoAlpha: 1, y: 0, duration: 0.45, ease: 'power3.out', overwrite: 'auto', clearProps: 'transform' },
        )
      }, el)
      return true
    }

    if (!play()) {
      observer = new MutationObserver(() => {
        if (play()) observer?.disconnect()
      })
      observer.observe(host, { childList: true, subtree: true })
    }

    return () => {
      observer?.disconnect()
      ctx?.revert()
    }
  }, [location.pathname, mapping])

  if (!mapping) return <AccessDenied />
  const Panel = mapping.panel
  // Derived rather than stored on ROLE_PANELS so a changed base path can never
  // leave the circle pointing at a route that no longer exists.
  const base = ROLE_PATHS[roleKey]
  const chatPath = base ? `${base}/chat` : null
  const onChatRoute = !!chatPath && location.pathname === chatPath
  // FROs reach chat from the rail; the floating launcher just covered
  // dashboard content on small screens.
  const showChatFab = !!chatPath && mapping.cls !== 'panel-fro'
  return (
    <ChatUnreadProvider>
      <div ref={hostRef} className={onChatRoute ? `${mapping.cls} is-chat-route` : mapping.cls}>
        <Suspense fallback={<PanelFallback />}>
          <Panel />
        </Suspense>
        <NoticesBar />
        {showChatFab && <ChatFabHost chatPath={chatPath} />}
        {/* Notices reach people wherever they are in the panel, not only on the
            chat route, so this one is mounted unconditionally. */}
        <NoticePopupHost />
        {/* A ticket raised for this panel pops up once per person, wherever
            they are in the panel. Server keeps the seen set (ticket_popup_seen),
            so a reload or a second device never re-shows it. */}
        <TicketPopupHost />
        <SidebarHoverIntent />
      </div>
    </ChatUnreadProvider>
  )
}

function AccessDenied() {
  return (
    <div className="login-page">
      <div className="login-card" style={{ textAlign: 'center' }}>
        <div className="login-logo">!</div>
        <h2>Access Denied</h2>
        <p style={{ color: 'var(--ink-soft)', fontSize: '13px', margin: '12px 0 20px' }}>
          Your account does not have access to this portal.
        </p>
        <button className="btn btn-primary" onClick={() => {
          localStorage.removeItem('ucs_token')
          localStorage.removeItem('ucs_user')
          window.location.href = '/login'
        }}>
          Sign Out
        </button>
      </div>
    </div>
  )
}

function panelPathFor(user) {
  if (!user) return null
  // The backend collapses both 'digital' and any 'develop*' department to the
  // role 'digital', so only the department string tells the two teams apart.
  // Digital (Duars Digital) is reviewed/rostered under Social Media, so it opens
  // the Social panel; developers keep the Developer panel.
  const dept = String(user.department || '').toLowerCase().trim()
  if (dept.includes('develop')) return ROLE_PATHS.developers
  if (dept.includes('digital')) return ROLE_PATHS.digital
  // Role wins over department: a department string does not always name the
  // panel. An accounts worker is department 'Admin' but role 'accounts', and
  // ROLE_PATHS['admin'] points at /ngo-admin — so department-first sent them to
  // a panel whose route only admits role 'admin', ending in AccessDenied right
  // after a successful login. The token's role is the authoritative panel key.
  const role = String(user.role || '').toLowerCase().trim()
  return ROLE_PATHS[role] || ROLE_PATHS[dept] || null
}

function RootRedirect() {
  const { user } = useUcs()
  if (!user) return <Navigate to="/login" replace />
  const path = panelPathFor(user)
  if (path) return <Navigate to={path} replace />
  return <AccessDenied />
}

function LoginWrapper() {
  const { user } = useUcs()
  const navigate = useNavigate()
  if (user) {
    const path = panelPathFor(user)
    if (path) return <Navigate to={path} replace />
  }
  return <Login onLogin={(loggedInUser) => {
    // Same resolver the route guards use, so the landing panel can never be a
    // different one than panelPathFor() would pick (role-first, department only
    // for the digital/develop split).
    const path = panelPathFor(loggedInUser)
    if (path) navigate(path, { replace: true })
  }} />
}

class ErrorBoundary extends Component {
  state = { hasError: false, error: null }
  static getDerivedStateFromError(error) { return { hasError: true, error } }
  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info && info.componentStack)
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 40, textAlign: 'center', fontFamily: 'sans-serif' }}>
          <h2>Something went wrong</h2>
          <p style={{ color: '#666', marginBottom: 16 }}>{this.state.error?.message}</p>
          <pre style={{ textAlign: 'left', overflow: 'auto', maxHeight: 260, background: '#f6f7fb', border: '1px solid #e3e6ef', borderRadius: 8, padding: 10, margin: '0 auto 16px', fontSize: 12, color: '#333' }}>
            {this.state.error?.stack}
          </pre>
          <button onClick={() => { this.setState({ hasError: false, error: null }); window.location.reload() }}
            style={{ padding: '8px 20px', cursor: 'pointer' }}>
            Reload Page
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

export default function App() {
  useEffect(() => { getSocket() }, [])
  return (
    <ErrorBoundary>
    <UcsProvider>
    <SalaryPrivacyProvider>
      <MeetingGate />
      <Routes>
        <Route path="/login" element={<LoginWrapper />} />
        <Route path="/receipt-print" element={<Suspense fallback={null}><ReceiptPrintPage /></Suspense>} />
        <Route path="/hr-form-print" element={<Suspense fallback={null}><HrFormPrintPage /></Suspense>} />
        <Route path="/hr-form-view/:submissionId" element={<Suspense fallback={null}><HrFormPrintPage /></Suspense>} />
        <Route path="/" element={<RootRedirect />} />

        <Route path="/sa/*" element={
          <ProtectedRoute role="super_admin">
            <PanelWrapper roleKey="super_admin" />
          </ProtectedRoute>
        } />
        <Route path="/hr/*" element={
          <ProtectedRoute role={['hr', 'HR', 'super_admin']}>
            <PanelWrapper roleKey="hr" />
          </ProtectedRoute>
        } />
        <Route path="/ngo-admin/*" element={
          <ProtectedRoute role={['admin', 'super_admin']}>
            <PanelWrapper roleKey="admin" />
          </ProtectedRoute>
        } />
        <Route path="/fro/*" element={
          <ProtectedRoute role={['fro', 'worker', 'FRO', 'super_admin']}>
            <PanelWrapper roleKey="fro" />
          </ProtectedRoute>
        } />
        <Route path="/accounts/*" element={
          <ProtectedRoute role={['accounts', 'admin', 'super_admin']}>
            <PanelWrapper roleKey="accounts" />
          </ProtectedRoute>
        } />
        <Route path="/recruiter/*" element={
          // super_admin is here because the super-admin panel renders this panel
          // in an iframe at /recruiter; without it that frame renders AccessDenied.
          <ProtectedRoute role={['recruiter', 'HR-Recruiter', 'super_admin']}>
            <PanelWrapper roleKey="recruiter" />
          </ProtectedRoute>
        } />
        <Route path="/event-head/*" element={
          <ProtectedRoute role={['event_head', 'Event Head', 'Event Manager']}>
            <PanelWrapper roleKey="event_head" />
          </ProtectedRoute>
        } />
        <Route path="/dev-panel/*" element={
          <ProtectedRoute role={['developers', 'developer', 'digital', 'tester', 'Developer', 'Developers', 'Digital', 'Tester', 'super_admin']}>
            <PanelWrapper roleKey="developers" />
          </ProtectedRoute>
        } />

        <Route path="/social/*" element={
          <ProtectedRoute role={['social', 'digital', 'Social', 'Social Media', 'Digital', 'super_admin']}>
            <PanelWrapper roleKey="social" />
          </ProtectedRoute>
        } />

        <Route path="/wa/*" element={
          <ProtectedRoute role={['*']}>
            <Suspense fallback={<PanelFallback />}>
            </Suspense>
          </ProtectedRoute>
        } />

        <Route path="/docs/*" element={
          <ProtectedRoute role={['*']}>
            <Suspense fallback={<PanelFallback />}>
              <DocumentationPanel />
            </Suspense>
          </ProtectedRoute>
        } />

        <Route path="/sim/*" element={
          <ProtectedRoute role={['super_admin', 'admin', 'hr', 'accounts']}>
            <Suspense fallback={<PanelFallback />}>
              <SimCardPanel />
            </Suspense>
          </ProtectedRoute>
        } />

        <Route path="/temp" element={<TempPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SalaryPrivacyProvider>
    </UcsProvider>
    </ErrorBoundary>
  )
}
