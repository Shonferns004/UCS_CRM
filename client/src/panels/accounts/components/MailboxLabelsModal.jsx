import { useEffect, useState } from 'react'

export default function MailboxLabelsModal({ open, labels = [], busy = false, onCreate, onRename, onDelete, onClose }) {
  const [newName, setNewName] = useState('')
  const [edits, setEdits] = useState({})

  useEffect(() => {
    if (!open) {
      setNewName('')
      setEdits({})
    }
  }, [open])

  if (!open) return null

  const create = async () => {
    const name = newName.trim()
    if (!name || busy) return
    await onCreate?.(name)
    setNewName('')
  }

  const rename = async (label) => {
    const next = String(edits[label.id] ?? label.name ?? '').trim()
    if (!next || next === label.name || busy) return
    await onRename?.(label.id, next)
    setEdits((prev) => {
      const copy = { ...prev }
      delete copy[label.id]
      return copy
    })
  }

  return (
    <div className="mail-labels-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="mail-labels-modal" role="dialog" aria-label="Manage labels">
        <div className="mail-labels-head">
          <div>
            <h3>Manage labels</h3>
            <p>Create, rename or remove labels for this mailbox.</p>
          </div>
          <button type="button" className="mail-labels-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="mail-labels-create">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') create() }}
            placeholder="New label name"
            aria-label="New label name"
          />
          <button type="button" onClick={create} disabled={busy || !newName.trim()}>Create new label</button>
        </div>
        <div className="mail-labels-list">
          {labels.length === 0 && <div className="mail-labels-empty">No labels yet.</div>}
          {labels.map((label) => (
            <div className="mail-labels-row" key={label.id}>
              <input
                type="text"
                value={edits[label.id] ?? label.name}
                onChange={(e) => setEdits((prev) => ({ ...prev, [label.id]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter') rename(label) }}
                aria-label={`Label name ${label.name}`}
              />
              <span className="mail-labels-count">{Number(label.total || 0).toLocaleString('en-IN')}</span>
              <button type="button" onClick={() => rename(label)} disabled={busy || String(edits[label.id] ?? label.name).trim() === label.name}>Rename</button>
              <button type="button" className="is-danger" onClick={() => onDelete?.(label)} disabled={busy}>Delete</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
