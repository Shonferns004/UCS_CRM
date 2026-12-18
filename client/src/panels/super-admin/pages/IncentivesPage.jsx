import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Trophy, BarChart3, LineChart, Plus } from 'lucide-react'
import './superAdminIncentives.css'

const TABS = [
  { to: 'sir', label: 'NGO wise Incentive', Icon: Trophy },
  { to: 'lead', label: 'Lead Incentive', Icon: BarChart3 },
  { to: 'setup', label: 'Incentive Daily Chart', Icon: LineChart },
]

// Merged "Incentives" page: NGO wise Incentive + Lead Incentive + the Daily
// AKI slab editor as tabs. Each tab keeps its own page, data logic and
// realtime behavior untouched.
export default function IncentivesPage() {
  const location = useLocation()
  const navigate = useNavigate()

  const openCreate = () => {
    if (!location.pathname.endsWith('/sir')) navigate('/sa/incentives/sir')
    setTimeout(() => window.dispatchEvent(new CustomEvent('sa:create-incentive')), 60)
  }

  return (
    <div className="sa-page inc-page">
      <header className="inc-head">
        <div className="inc-head-copy">
          <div className="inc-eyebrow-row">
            <span className="inc-eyebrow">Super Admin · Rewards &amp; Races</span>
            <span className="inc-eyebrow-dot">·</span>
            <span className="inc-eyebrow-soft">BSCT · MANN · AFLF</span>
          </div>
          <h1>Incentives</h1>
          <p>Launch live NGO collection races, manage FRO lead tiers, and configure daily Aaj Ka Incentive slabs.</p>
        </div>
        <button type="button" className="inc-btn is-primary" onClick={openCreate}>
          <Plus size={16} />
          <span>Create New</span>
        </button>
      </header>

      <nav className="inc-tabs" role="tablist" aria-label="Incentive modes">
        {TABS.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) => `inc-tab${isActive ? ' is-active' : ''}`}
          >
            <Icon size={15} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="inc-outlet">
        <Outlet />
      </div>
    </div>
  )
}
