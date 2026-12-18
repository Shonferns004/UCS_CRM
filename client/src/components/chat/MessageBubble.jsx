import { useState, useRef, useEffect } from 'react'
import { Avatar } from '../ui'
import { roleLabel } from './chatIdentity'
import { formatTime, fullStamp } from './chatTime'
import { EditIcon, TrashIcon, CheckIcon, AlertIcon, RetryIcon, MegaphoneIcon } from './chatIcons'
import MessageAttachment from './AttachmentPreview'

/**
 * Screen 07 — one message.
 *
 * Own vs other alignment, sender identity in the group room, soft-delete
 * tombstone, and the edit/delete affordances. Capabilities are computed from the
 * resolved identity here, but the server is what enforces them: a hidden control
 * is a courtesy, not a guard.
 */
export default function MessageBubble({
  message,
  me,
  isGroup,
  showAvatar,
  showSender,
  highlighted,
  onEdit,
  onRetry,
  onDelete,
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const areaRef = useRef(null)

  const own = message.sender_uid === me.uid
  const deleted = !!message.deleted_at
  const pending = !!message.pending
  const failed = !!message.failed
  const sent = !pending && !failed
  // A notice renders as a poster-style card instead of a plain bubble. It keeps
  // the same row, actions and foot as any other message, so edit/delete/pending
  // all still behave — only the content inside the bubble changes.
  const isNotice = !!message.is_notice && !deleted

  // Editing is always sender-only, even for a moderator.
  const canEdit = own && sent && !deleted
  // Chat admins get a delete affordance on every message they can see; everyone
  // else only on their own. The server enforces the same rule.
  const canModerateHere = me.canModerate
  const canDelete = sent && !deleted && (own || canModerateHere)
  const moderating = !own && canModerateHere

  useEffect(() => {
    if (!editing) return
    setDraft(message.body || '')
    const t = setTimeout(() => {
      const el = areaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }, 0)
    return () => clearTimeout(t)
  }, [editing, message.body])

  if (failed) {
    return (
      <div className="chat-row" data-own={own ? 'true' : 'false'} data-first="true">
        <div className="chat-row-avatar">
          {showAvatar ? <Avatar name={message.sender_name} size={36} /> : null}
        </div>
        <div className="chat-row-main">
          <div className="chat-row-meta">
            <span className="chat-row-sender">{own ? 'You' : message.sender_name}</span>
            <span className="chat-row-role">{roleLabel(message.sender_role)}</span>
          </div>
          <div className="chat-bubble" data-status="failed" role="alert">
            {message.attachment && <MessageAttachment attachment={message.attachment} />}
            {message.body && <p className="chat-bubble-text">{message.body}</p>}
            <div className="chat-bubble-foot">
              <AlertIcon size={13} />
              <span>Not sent</span>
              <button
                type="button"
                className="chat-bubble-action"
                style={{ position: 'static', opacity: 1, width: 22, height: 22 }}
                onClick={() => onRetry?.(message)}
                aria-label="Retry sending this message"
                title="Retry"
              >
                <RetryIcon size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="chat-row"
      data-own={own ? 'true' : 'false'}
      data-first={showSender ? 'true' : 'false'}
      data-notice={isNotice ? 'true' : undefined}
    >
      <div className="chat-row-avatar">
        {/* Rendered only on the first of a run; the wrapper keeps height stable. */}
        {showAvatar ? <Avatar name={message.sender_name} size={36} /> : null}
      </div>

      <div className="chat-row-main">
        {showSender && !deleted && (
          <div className="chat-row-meta">
            <span className="chat-row-sender">{own ? 'You' : message.sender_name}</span>
            <span className="chat-row-role">{roleLabel(message.sender_role)}</span>
            <time dateTime={message.created_at} title={fullStamp(message.created_at)}>
              {pending ? 'sending…' : formatTime(message.created_at)}
            </time>
          </div>
        )}

        <div
          className="chat-bubble"
          data-deleted={deleted ? 'true' : undefined}
          data-status={pending ? 'pending' : undefined}
          data-highlight={highlighted ? 'true' : undefined}
          data-notice={isNotice ? 'true' : undefined}
        >
        {(canEdit || canDelete) && !editing && !confirming && (
          <div className="chat-bubble-actions">
            {canEdit && (
              <button
                type="button"
                className="chat-bubble-action"
                onClick={() => setEditing(true)}
                aria-label="Edit this message"
                title="Edit"
              >
                <EditIcon size={14} />
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="chat-bubble-action"
                data-danger="true"
                onClick={() => setConfirming(true)}
                aria-label="Delete this message"
                title="Delete"
              >
                <TrashIcon size={14} />
              </button>
            )}
          </div>
        )}

        {deleted ? (
          <span className="chat-tombstone">This message was deleted</span>
        ) : editing ? (
          <div className="chat-inline-editor">
            <textarea
              ref={areaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  commitEdit()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditing(false)
                }
              }}
              aria-label="Edit message"
              maxLength={4000}
            />
            <div className="chat-inline-editor-actions">
              <button
                type="button"
                className="chat-btn chat-btn-ghost"
                onClick={() => setEditing(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="chat-btn chat-btn-primary"
                onClick={commitEdit}
                disabled={busy || !draft.trim()}
              >
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        ) : confirming ? (
          <ConfirmDelete
            senderName={message.sender_name}
            moderating={moderating}
            busy={busy}
            onCancel={() => setConfirming(false)}
            onConfirm={commitDelete}
          />
        ) : isNotice ? (
          <NoticeCard message={message} />
        ) : (
          <>
            {message.attachment && !message.body && (
              <MessageAttachment attachment={message.attachment} />
            )}
            {message.body && <p className="chat-bubble-text">{message.body}</p>}
            {message.attachment && message.body && (
              <div style={{ marginTop: 6 }}>
                <MessageAttachment attachment={message.attachment} />
              </div>
            )}
          </>
        )}

        {!editing && !confirming && !deleted && (
          <div className="chat-bubble-foot">
            {message.edited_at && <span className="chat-bubble-edited">edited</span>}
            {!showSender && (
              <time dateTime={message.created_at} title={fullStamp(message.created_at)}>
                {pending ? 'sending…' : formatTime(message.created_at)}
              </time>
            )}
            {own && sent && <CheckIcon size={12} />}
          </div>
        )}
        </div>
      </div>
    </div>
  )

  async function commitEdit() {
    const next = draft.trim()
    if (!next || next === (message.body || '').trim()) {
      setEditing(false)
      return
    }
    setBusy(true)
    try {
      await onEdit?.(message, { body: next })
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  async function commitDelete() {
    setBusy(true)
    try {
      await onDelete?.(message)
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }
}

/**
 * A moderator deleting someone else's message gets different copy: the author
 * sees the message vanish with no notice, so the moderator is confirming on
 * their behalf. Edit never takes this path — only the author can edit.
 */
function ConfirmDelete({ senderName, moderating, busy, onCancel, onConfirm }) {
  return (
    <div className="chat-inline-editor">
      <p className="chat-bubble-text" style={{ color: 'var(--chat-danger)', fontWeight: 650 }}>
        {moderating
          ? `Delete this message posted by ${senderName}? This cannot be undone from their view.`
          : 'Delete this message? This cannot be undone.'}
      </p>
      <div className="chat-inline-editor-actions">
        <button type="button" className="chat-btn chat-btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="chat-btn chat-btn-danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </div>
  )
}

/**
 * Notice content inside a bubble: an optional headline, the body and the
 * poster images, tagged so it reads as an announcement rather than a chat
 * line. The time foot and hover actions stay outside this component, in
 * MessageBubble.
 *
 * `gallery` is the server's array; a single image arrives as the flat
 * `attachment` with an equivalent one-entry gallery, and an optimistic
 * (still-sending) notice carries its own local gallery, so all three shapes
 * render through the same grid.
 */
function NoticeCard({ message }) {
  const gallery =
    Array.isArray(message.gallery) && message.gallery.length
      ? message.gallery
      : message.attachment
        ? [message.attachment]
        : []
  return (
    <div className="chat-notice-card">
      <div className="chat-notice-badge">
        <MegaphoneIcon size={13} />
        <span>Notice</span>
      </div>
      {message.notice_title && <h4 className="chat-notice-title">{message.notice_title}</h4>}
      {message.body && <p className="chat-notice-body">{message.body}</p>}
      {gallery.length > 0 && (
        <div className="chat-notice-gallery" data-count={Math.min(gallery.length, 4)}>
          {gallery.map((img, i) => (
            <a
              key={img.url || i}
              className="chat-notice-gallery-item"
              href={img.url}
              target="_blank"
              rel="noreferrer"
              title={img.name || 'Open image'}
            >
              <img
                src={img.url}
                alt={img.name || `${message.notice_title || 'Notice'} image ${i + 1}`}
                loading="lazy"
              />
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
