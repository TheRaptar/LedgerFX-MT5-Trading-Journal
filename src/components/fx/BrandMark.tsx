import React from 'react';

/** LedgerFX mark: a ledger page cut by a rising candle, in the cobalt→aqua light. Pure SVG, no assets. */
export function BrandMark({ size = 32 }: { size?: number }) {
  const id = React.useId();
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="LedgerFX" className="shrink-0 drop-shadow-[0_6px_14px_rgba(53,86,240,0.45)]">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4a6efb" />
          <stop offset="1" stopColor="#19bfdc" />
        </linearGradient>
        <linearGradient id={`${id}-s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="44" height="44" rx="13" fill={`url(#${id}-g)`} />
      <rect x="2" y="2" width="44" height="22" rx="13" fill={`url(#${id}-s)`} opacity="0.5" />
      <path d="M14 14v20h9" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="27" y="22" width="7" height="12" rx="2" fill="#fff" />
      <rect x="29.5" y="15" width="2" height="26" rx="1" fill="#fff" opacity="0.85" />
    </svg>
  );
}
