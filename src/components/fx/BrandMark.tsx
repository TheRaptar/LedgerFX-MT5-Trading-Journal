import React from 'react';

/** Purple stone brand mark. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <img
      src="/ledgerfx-logo.svg"
      width={size}
      height={size}
      alt="LedgerFX"
      className="shrink-0 object-contain"
      draggable={false}
    />
  );
}
