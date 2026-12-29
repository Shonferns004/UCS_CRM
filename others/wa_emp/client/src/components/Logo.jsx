export function LogoMark({ size = 36, className = '' }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="17" fill="#0b3d2e" />
      <path d="M16 20.5A5.5 5.5 0 0 1 21.5 15h21a5.5 5.5 0 0 1 5.5 5.5v16a5.5 5.5 0 0 1-5.5 5.5H32l-9.5 7v-7h-1A5.5 5.5 0 0 1 16 36.5v-16Z" fill="#c8f169" />
      <path d="M24.5 26.5c0 6 4.5 9.5 9.5 9.5 1.8 0 3.4-.4 4.8-1.2l-2.2-2.6c-.8.4-1.6.6-2.6.6-2.9 0-5.2-2.1-5.2-5.3 0-.5 0-1 .2-1.4l2.6 1 .7-2.9-3.2-.8c-.5.9-.6 2-.6 3.1Z" fill="#0b3d2e" />
      <circle cx="42" cy="45" r="9" fill="#ff7a59" stroke="#0b3d2e" strokeWidth="3" />
      <path d="m38.5 45 2.4 2.4 4.6-4.8" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ light = false, compact = false }) {
  return (
    <span className={`brand ${light ? 'brand-light' : ''} ${compact ? 'brand-compact' : ''}`}>
      <LogoMark size={compact ? 32 : 36} />
      <span className="brand-word">Wa<span>Emp</span></span>
    </span>
  );
}
