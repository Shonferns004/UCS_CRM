import { useState } from 'react'
import BulkEmail from '../../accounts/pages/BulkEmail'
import WhatsAppBulk from '../../accounts/pages/WhatsAppBulk'
import CampaignsDeliveryPanel from './CampaignsDeliveryPanel'
import './socialBulk.css'

export default function SocialBulk() {
  const [tab, setTab] = useState('email')
  return (
    <div className="social-bulk">
      <div className="sb-tabs" role="tablist" aria-label="Bulk tools">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'email'}
          className={`sb-tab${tab === 'email' ? ' is-active' : ''}`}
          onClick={() => setTab('email')}
        >
          Bulk Email
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'wa'}
          className={`sb-tab${tab === 'wa' ? ' is-active' : ''}`}
          onClick={() => setTab('wa')}
        >
          Bulk Send (WhatsApp)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'campaigns'}
          className={`sb-tab${tab === 'campaigns' ? ' is-active' : ''}`}
          onClick={() => setTab('campaigns')}
        >
          Campaigns &amp; Delivery
        </button>
      </div>
      <div className="sb-body">
        {tab === 'email' && <BulkEmail />}
        {tab === 'wa' && <WhatsAppBulk />}
        {tab === 'campaigns' && <CampaignsDeliveryPanel />}
      </div>
    </div>
  )
}
