import { colorFor, initials } from '../utils.js';

export default function Avatar({ name = '', seed = '', size = 40, className = '', square = false, muted = false }) {
  const bg = colorFor(seed || name);
  return (
    <span
      className={`avatar ${square ? 'avatar-square' : ''} ${muted ? 'avatar-muted' : ''} ${className}`}
      style={{ width: size, height: size, background: bg, fontSize: Math.max(11, Math.round(size * 0.36)) }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}
