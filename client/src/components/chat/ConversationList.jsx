import { useState } from 'react'
import { Avatar } from '../ui'
import { formatListTime } from './chatTime'
import { HashIcon, SearchIcon, LockIcon, MegaphoneIcon } from './chatIcons'

/**
 * Conversation rail — restyled to the UFS Admin mockup while keeping the same
 * real data: groups first, direct messages below, search across titles and
 * previews, and unread counts from the server.
 */
export default function ConversationList({
  conversations,
  activeId,
  onSelect,
  filter,
  onFilter,
  loading,
  error,
  onRetry,
  canDm,
  loadingNode,
}) {
  const [typeFilter, setTypeFilter] = useState('all')

  const groups = conversations
    .filter((c) => c.kind === 'group')
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')))
  const dms = conversations.filter((c) => c.kind === 'direct')
  const term = filter.trim().toLowerCase()

  const matches = (c) =>
    !term ||
    (c.title || '').toLowerCase().includes(term) ||
    (c.last_message?.body || '').toLowerCase().includes(term)

  const shownGroups = (typeFilter === 'direct' ? [] : groups.filter(matches))
  const shownDms = (typeFilter === 'channel' ? [] : dms.filter(matches))

  const counts = {
    all: conversations.length,
    channel: groups.length,
    direct: dms.length,
  }

  return (
    <>
      <div className="chat-rail-head">
        <div className="chat-field chat-rail-search">
          <span className="chat-field-icon">
            <SearchIcon size={16} />
          </span>
          <input
            type="search"
            value={filter}
            onChange={(e) => onFilter(e.target.value)}
            placeholder="Search conversations..."
            aria-label="Search conversations"
          />
        </div>

        <div className="chat-rail-filters" role="tablist" aria-label="Conversation filter">
          {[
            { key: 'all', label: 'All' },
            { key: 'channel', label: 'Channels' },
            { key: 'direct', label: 'Direct' },
          ].map((f) => {
            const active = typeFilter === f.key
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`chat-rail-filter${active ? ' is-active' : ''}`}
                onClick={() => setTypeFilter(f.key)}
              >
                {f.label} ({counts[f.key] || 0})
              </button>
            )
          })}
        </div>

        {!canDm && (
          <div className="chat-readonly chat-rail-readonly">
            <span className="chat-readonly-icon">
              <LockIcon size={14} />
            </span>
            <span>Read-only — you can follow the rooms below</span>
          </div>
        )}
      </div>

      {loading ? (
        loadingNode
      ) : error ? (
        <div className="chat-state" role="alert" style={{ height: 'auto', padding: '32px 20px' }}>
          <p className="chat-state-title">Could not load conversations</p>
          <p className="chat-state-sub">{error}</p>
          <button type="button" className="chat-btn" onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : (
        <div className="chat-list">
          {shownGroups.length > 0 && (
            <div className="chat-list-label">Channels</div>
          )}
          {shownGroups.map((c) => (
            <ConvoRow key={c.id} conversation={c} active={activeId === c.id} onSelect={onSelect} />
          ))}

          {shownDms.length > 0 && (
            <div className="chat-list-label">Direct Messages</div>
          )}
          {shownDms.map((c) => (
            <ConvoRow key={c.id} conversation={c} active={activeId === c.id} onSelect={onSelect} />
          ))}

          {conversations.length === 0 && (
            <div className="chat-state" style={{ height: 'auto', padding: '32px 20px' }}>
              <p className="chat-state-title">No conversations yet</p>
              <p className="chat-state-sub">
                {canDm
                  ? 'Start a direct message to open a private conversation.'
                  : 'You will see community updates here.'}
              </p>
            </div>
          )}

          {conversations.length > 0 && !shownGroups.length && !shownDms.length && (
            <div className="chat-state" style={{ height: 'auto', padding: '28px 20px' }}>
              <p className="chat-state-sub">
                {term
                  ? `No conversations match "${filter.trim()}".`
                  : `No ${typeFilter === 'channel' ? 'channels' : 'direct messages'} yet.`}
              </p>
            </div>
          )}
        </div>
      )}
    </>
  )
}

function ConvoRow({ conversation, active, onSelect }) {
  const last = conversation.last_message
  const isGroup = conversation.kind === 'group'
  const unread = conversation.unread_count || 0
  const adminsOnly = isGroup && conversation.post_policy === 'admins_only'
  const isAnnounce = isGroup && conversation.notices_enabled !== false && adminsOnly

  return (
    <button
      type="button"
      className="chat-convo chat-rail-item"
      aria-current={active ? 'true' : 'false'}
      onClick={() => onSelect(conversation)}
    >
      <span className="chat-convo-avatar">
        {isGroup ? (
          <span className={`chat-convo-tile${active ? ' is-active' : ''}`}>
            {isAnnounce ? <MegaphoneIcon size={20} /> : <HashIcon size={20} />}
          </span>
        ) : (
          <span className="chat-convo-tile is-direct">
            <Avatar name={conversation.title} size={40} />
          </span>
        )}
      </span>

      <span className="chat-convo-body">
        <span className="chat-convo-top">
          <span className="chat-convo-name-row">
            <span className="chat-convo-name">
              {conversation.title || (isGroup ? 'Group' : 'Conversation')}
            </span>
            {adminsOnly && (
              <span className="chat-convo-tag" title="Only admins can post in this group">
                <LockIcon size={10} />
                Admins
              </span>
            )}
          </span>
          {last && <span className="chat-convo-time">{formatListTime(last.created_at)}</span>}
        </span>

        <span className="chat-convo-preview">
          {last ? (
            <>
              {!isGroup && <strong>{last.sender_name}: </strong>}
              {last.body || (last.deleted ? 'This message was deleted' : 'Attachment')}
            </>
          ) : (
            'No messages yet'
          )}
        </span>

        <span className="chat-convo-sub">
          <span>{isGroup ? `${conversation.member_count || 0} members` : 'Direct message'}</span>
          {unread > 0 && (
            <span className="chat-convo-unread" aria-label={`${unread} unread`}>
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </span>
      </span>

      <span className="chat-sr">
        {isGroup
          ? `${conversation.title || 'Group'}${adminsOnly ? ', admins only' : ''}`
          : `Direct message with ${conversation.title}`}
        {unread > 0 ? `, ${unread} unread` : ''}
      </span>
    </button>
  )
}
