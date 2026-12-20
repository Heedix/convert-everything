import type { ReactNode } from 'react'
import brandIcon from '../../build/icon.svg'

const paths = {
  add: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  arrow: <><path d="M4 12h15m-6-6 6 6-6 6" /></>,
  back: <path d="m14 6-6 6 6 6" />,
  chevron: <path d="m7 10 5 5 5-5" />,
  folder: <path d="M3 8V5a1 1 0 0 1 1-1h6l2.5 3H20a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z" />,
  open: <><path d="M13 5h6v6m-1-5-8 8" /><path d="M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4" /></>,
  options: <><path d="M4 7h9m4 0h3M4 17h3m4 0h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  queue: <><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M4 13h16M4 18h12" /></>,
  photo: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="m4 17 5-5 4 4 3-3 5 5" /><circle cx="15.5" cy="8.5" r="1" /></>,
  file: <><path d="M5 4a1 1 0 0 1 1-1h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1zM14 3v5h5m-10 5h6m-6 4h4"/></>,
  audio: <><path d="M4 10v4m4-7v10m4-14v18m4-15v12m4-8v4" /></>,
  video: <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="m10 8 6 4-6 4z" /></>,
  lock: <><rect x="6" y="10" width="12" height="10" rx="2" /><path d="M9 10V7a3 3 0 0 1 6 0v3m-3 4v2" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12 4.5 4.5L19 7" />,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6m0 3v.1" /></>,
  retry: <><path d="M4 11a8 8 0 1 1 2 6M4 5v6h6" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  swap: <><path d="M4 8h14m-4-4 4 4-4 4m6 4H6m4-4-4 4 4 4" /></>,
  compress: <path d="M3 9h6V3m12 6h-6V3M3 15h6v6m12-6h-6v6"/>,
  merge: <><rect x="3" y="3" width="12" height="13" rx="2"/><path d="M9 16v3a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-4"/></>,
  cut: <><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="m8 8 12 12M8 16 20 4"/></>,
} satisfies Record<string, ReactNode>

export function Icon({ name, size = 18, className = '' }: { name: keyof typeof paths; size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>{paths[name]}</svg>
}

export function BrandMark() {
  return <img className="brand-mark" src={brandIcon} width="34" height="34" alt="" />
}

// Image, audio, and video file cards. All artwork ships with the app.
export function FormatArt() {
  return <svg className="format-art" viewBox="0 0 340 242" fill="none" aria-hidden="true">
    <defs>
      <filter id="soft-shadow" x="-40%" y="-30%" width="185%" height="185%">
        <feDropShadow dx="0" dy="6" stdDeviation="5" floodColor="#494077" floodOpacity=".15"/>
      </filter>
      <clipPath id="landscape"><rect x="11" y="12" width="108" height="91" rx="4.5"/></clipPath>
    </defs>
    <g fill="#9484D2"><circle cx="28" cy="141" r="2.2"/><circle cx="296" cy="162" r="2"/></g>
    <g stroke="#9D8BD2" strokeWidth="1.8" strokeLinecap="round">
      <path d="M64 45v8m-4-4h8m221 16v11m-5.5-5.5h11M241 211v7m-3.5-3.5h7"/>
    </g>
    <g transform="translate(54 54) rotate(-17 56 68)" filter="url(#soft-shadow)">
      <rect x=".7" y=".7" width="112" height="134" rx="8" fill="#F3F4D8" stroke="#B1B28D" strokeWidth="1.4"/>
      <rect x="10" y="11" width="94" height="83" rx="4" fill="#D7E59D"/>
      <path d="M18 50v6m8-14v22m8-35v47m8-34v20m8-40v60m8-43v27m8-36v43m8-32v22m8-15v8m8-12v16m8-12v8" stroke="#6C8656" strokeWidth="4" strokeLinecap="round"/>
      <text x="12" y="119" fill="#535A36" fontFamily="Segoe UI, sans-serif" fontSize="13" fontWeight="700" letterSpacing=".8">WAV</text>
    </g>
    <g transform="translate(164 58) rotate(17 55 65)" filter="url(#soft-shadow)">
      <rect x=".7" y=".7" width="115" height="135" rx="8" fill="#F4F0FD" stroke="#A998CD" strokeWidth="1.4"/>
      <rect x="11" y="11" width="94" height="84" rx="4" fill="#D2C3E9"/>
      <path d="M20 21h74M20 84h74" stroke="#8E79B7" strokeWidth="6" strokeDasharray="7 5"/>
      <path d="m66 34 24 18-24 17z" fill="#8773B4"/>
      <text x="64" y="119" fill="#594882" fontFamily="Segoe UI, sans-serif" fontSize="13" fontWeight="700" letterSpacing=".8">MP4</text>
    </g>
    <g transform="translate(104 35) rotate(-5 65 77)" filter="url(#soft-shadow)">
      <rect x=".8" y=".8" width="129" height="151" rx="9" fill="#FDFCF7" stroke="#8F81BC" strokeWidth="1.6"/>
      <g clipPath="url(#landscape)">
        <path d="M11 12h108v91H11z" fill="#CAC5F3"/>
        <circle cx="84" cy="38" r="13" fill="#EFFFAD"/>
        <path d="m-1 100 38-42 29 24 23-21 44 39v14H-1z" fill="#7376AE"/>
        <path d="m-4 92 32-21 24 21 31-36 46 34v23H-4z" fill="#425745"/>
        <path d="m-1 105 40-18 24 10 37-18 25 8v27H-1z" fill="#ACC987"/>
      </g>
      <text x="13" y="133" fill="#393457" fontFamily="Segoe UI, sans-serif" fontSize="17" fontWeight="700" letterSpacing=".6">PNG</text>
      <path d="M97 125h14m-8 5h8" stroke="#ACABAE" strokeLinecap="round" strokeWidth="2"/>
    </g>
    <g transform="translate(218 164) rotate(7)">
      <rect x=".8" y=".8" width="40" height="40" rx="12" fill="#D8EF96" stroke="#586641" strokeWidth="1.5"/>
      <path d="M10 15h19l-5-5m6 16H11l5 5" stroke="#374532" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
  </svg>
}
