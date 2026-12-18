import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'
import { useUcs } from '../store'
import './loginNew.css'

const WORDS = ['CRM Portal', 'UFS Admin', 'Live FROs', 'UCS Chat', 'CRM Portal']

export default function Login({ onLogin }) {
  const { login } = useUcs()
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const rootRef = useRef(null)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    const ctx = gsap.context(() => {
      gsap.to('.ucs-login-echo', {
        scale: 1.05,
        y: -10,
        duration: 4,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      })

      gsap.utils.toArray('.ucs-login-char').forEach((el, i) => {
        gsap.to(el, {
          y: -6,
          rotation: i === 0 ? -4 : i === 2 ? 4 : 0,
          duration: 0.8,
          delay: i * 0.14,
          repeat: -1,
          yoyo: true,
          ease: 'power2.inOut',
        })
      })

      gsap.to('.ucs-login-live-dot', {
        scale: 1.4,
        opacity: 0.5,
        duration: 0.9,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      })

      const slot = root.querySelector('.ucs-login-word-slot')
      const stepHeight = slot?.clientHeight || 32
      const wordTl = gsap.timeline({ repeat: -1 })
      for (let step = 1; step <= WORDS.length - 1; step++) {
        wordTl.to('.ucs-login-word-track', {
          y: -step * stepHeight,
          duration: 0.65,
          ease: 'back.out(1.4)',
        })
        wordTl.to({}, { duration: 1.25 })
      }
      wordTl.set('.ucs-login-word-track', { y: 0 })
    }, root)

    return () => ctx.revert()
  }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setErr('')
    setBusy(true)
    try {
      const data = await login(email, pass)
      onLogin?.(data.user || data)
    } catch (e) {
      setErr(e.message || 'Sign in failed. Please check your credentials.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={rootRef} className="ucs-login">
      <div className="ucs-login-shell">
        <div className="ucs-login-echo" aria-hidden="true">UCS</div>

        {/* Minimal top bar */}
        <header className="ucs-login-topbar">
          <div className="ucs-login-topbar-brand">
            <span className="ucs-login-topbar-dot" aria-hidden="true" />
            <span>UFS · CRM Portal</span>
          </div>
          <div className="ucs-login-status-pill">
            <span className="ucs-login-live-dot" aria-hidden="true" />
            <span>All stations online</span>
          </div>
        </header>

        {/* Centered hero + sign-in card */}
        <main className="ucs-login-main">
          <div className="ucs-login-hero">
            <div className="ucs-login-brand-tiles" aria-label="UCS">
              <span className="ucs-login-char is-primary">U</span>
              <span className="ucs-login-char is-soft">C</span>
              <span className="ucs-login-char is-primary">S</span>
            </div>

            <div className="ucs-login-heading-wrap">
              <h1 className="ucs-login-heading">
                <span>Sign in to</span>
                <span className="ucs-login-word-slot" aria-hidden="true">
                  <span className="ucs-login-word-track">
                    {WORDS.map((w, i) => (
                      <span key={`${w}-${i}`} className="ucs-login-word">{w}</span>
                    ))}
                  </span>
                </span>
              </h1>
              <p className="ucs-login-sub">
                Enter your Login ID and password to open your workspace.
              </p>
            </div>
          </div>

          <section className="ucs-login-card" aria-label="Sign in form">
            {err && (
              <div className="ucs-login-banner is-error" role="alert">
                <span className="material-symbols-outlined" aria-hidden="true">error</span>
                <span>{err}</span>
              </div>
            )}

            <form className="ucs-login-form" onSubmit={handleSubmit}>
              <div className="ucs-login-field">
                <label htmlFor="ucsLoginId">Email / Login ID</label>
                <div className="ucs-login-input-wrap">
                  <span className="material-symbols-outlined ucs-login-input-ico" aria-hidden="true">person</span>
                  <input
                    id="ucsLoginId"
                    type="text"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Enter your email or Login ID"
                    autoComplete="username"
                    required
                  />
                </div>
              </div>

              <div className="ucs-login-field">
                <label htmlFor="ucsLoginPassword">Password</label>
                <div className="ucs-login-input-wrap">
                  <span className="material-symbols-outlined ucs-login-input-ico" aria-hidden="true">lock</span>
                  <input
                    id="ucsLoginPassword"
                    type={showPass ? 'text' : 'password'}
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="ucs-login-eye"
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    title={showPass ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPass((v) => !v)}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      {showPass ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>

              <button type="submit" className="ucs-login-submit" disabled={busy}>
                <span>{busy ? 'Signing in...' : 'Sign In'}</span>
                <span className="material-symbols-outlined" aria-hidden="true">
                  {busy ? 'progress_activity' : 'arrow_forward'}
                </span>
              </button>
            </form>
          </section>
        </main>

        {/* Minimal footer */}
        <footer className="ucs-login-footer">
          <span className="ucs-login-footer-ver">UCS CRM · v2.4</span>
          <span className="ucs-login-footer-help">Need access? Contact Super Admin</span>
        </footer>
      </div>
    </div>
  )
}
