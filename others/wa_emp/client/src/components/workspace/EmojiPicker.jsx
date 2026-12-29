import { useEffect, useRef, useState } from 'react';
import { EMOJI_GROUPS } from './constants.js';

export default function EmojiPicker({ onPick, onClose, className = '' }) {
  const [activeTab, setActiveTab] = useState(EMOJI_GROUPS[0].id);
  const rootRef = useRef(null);
  const group = EMOJI_GROUPS.find((g) => g.id === activeTab) || EMOJI_GROUPS[0];

  useEffect(() => {
    const handleDown = (event) => {
      if (rootRef.current && rootRef.current.contains(event.target)) return;
      if (event.target.closest?.('[data-emoji-toggle]')) return;
      onClose?.();
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('mousedown', handleDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose]);

  return (
    <div ref={rootRef} className={`emoji-picker ${className}`} role="dialog" aria-label="Choose an emoji">
      <div className="emoji-tabs" role="tablist">
        {EMOJI_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={g.id === activeTab}
            className={g.id === activeTab ? 'is-active' : ''}
            onClick={() => setActiveTab(g.id)}
            title={g.label}
          >
            {g.icon}
          </button>
        ))}
        <span className="emoji-tab-label">{group.label}</span>
      </div>
      <div className="emoji-grid">
        {group.emojis.map((emoji) => (
          <button key={emoji} type="button" className="emoji-cell" onClick={() => onPick(emoji)} aria-label={`Insert ${emoji}`}>
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
