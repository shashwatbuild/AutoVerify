/** Flat vector illustrations for the "Before you start" cards. SVG, so they stay sharp on every screen. */
const S = { width: "100%", height: "100%", viewBox: "0 0 64 64", "aria-hidden": true } as const;

export function PolicyArt() { return <svg {...S}>
  <rect x="14" y="8" width="36" height="48" rx="5" fill="#fff" stroke="#e0a63a" strokeWidth="2.4" />
  <rect x="21" y="17" width="22" height="4" rx="2" fill="#f3c46b" /><rect x="21" y="26" width="22" height="3" rx="1.5" fill="#e7d3a6" /><rect x="21" y="32" width="16" height="3" rx="1.5" fill="#e7d3a6" />
  <circle cx="40" cy="46" r="7" fill="#f6b73c" /><path d="M36.5 46l2.6 2.6 4.4-5" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>; }

export function ChassisArt() { return <svg {...S}>
  <rect x="6" y="19" width="52" height="26" rx="5" fill="#fff" stroke="#3a63f0" strokeWidth="2.4" />
  <path d="M6 28h52" stroke="#c9d6fb" strokeWidth="2" />
  <text x="32" y="40" textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fontSize="11" fontWeight="700" fill="#2a4fd6" letterSpacing="1">MA3 ER…</text>
  <circle cx="49" cy="47" r="9" fill="#fff" stroke="#3a63f0" strokeWidth="2.4" /><path d="M55.5 53.5l5 5" stroke="#3a63f0" strokeWidth="3" strokeLinecap="round" /></svg>; }

export function SunArt() { return <svg {...S}>
  <circle cx="32" cy="30" r="11" fill="#ffc933" />
  <g stroke="#ffb400" strokeWidth="3" strokeLinecap="round">{[0, 45, 90, 135, 180, 225, 270, 315].map(a => <line key={a} x1="32" y1="9" x2="32" y2="14" transform={`rotate(${a} 32 30)`} />)}</g>
  <path d="M8 56c4-6 10-9 16-9h16c6 0 12 3 16 9z" fill="#dfe6ee" /><rect x="14" y="44" width="36" height="6" rx="3" fill="#aab6c5" /></svg>; }

export function GlassArt() { return <svg {...S}>
  <path d="M8 46l8-24c1-3 4-5 7-5h18c3 0 6 2 7 5l8 24z" fill="#cfeeed" stroke="#1d9a95" strokeWidth="2.4" strokeLinejoin="round" />
  <path d="M22 44l9-22M32 44l9-22" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" opacity=".8" />
  <rect x="6" y="46" width="52" height="8" rx="4" fill="#1d9a95" />
  <path d="M47 8l1.6 4 4 1.6-4 1.6L47 19l-1.6-3.8-4-1.6 4-1.6z" fill="#ffc933" /><path d="M54 22l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z" fill="#ffc933" /></svg>; }

export function PrivacyArt() { return <svg {...S}>
  <path d="M32 6l20 7v16c0 14-8 24-20 29C20 53 12 43 12 29V13z" fill="#e3f5e8" stroke="#1f9d55" strokeWidth="2.4" strokeLinejoin="round" />
  <rect x="23" y="29" width="18" height="14" rx="3" fill="#1f9d55" /><path d="M26.5 29v-4a5.5 5.5 0 0111 0v4" fill="none" stroke="#1f9d55" strokeWidth="3" strokeLinecap="round" />
  <circle cx="32" cy="36" r="2.2" fill="#fff" /></svg>; }
