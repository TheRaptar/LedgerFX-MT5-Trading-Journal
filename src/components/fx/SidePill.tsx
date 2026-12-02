import React from 'react';

/** BUY / SELL badge used in every table so direction reads the same everywhere. */
export function SidePill({ side }: { side: 'BUY' | 'SELL' }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-wide ring-1 ${
        side === 'BUY'
          ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25'
          : 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/25'
      }`}
    >
      {side}
    </span>
  );
}
