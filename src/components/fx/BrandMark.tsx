import React from 'react';

/** Purple stone brand mark. */
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <img
      src="/currencyfied-logo.png"
      width={size}
      height={size}
      alt="CurrencyFied"
      className="shrink-0 object-contain"
      draggable={false}
    />
  );
}
