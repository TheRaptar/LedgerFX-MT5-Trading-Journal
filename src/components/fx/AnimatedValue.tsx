import React, { useEffect, useRef, useState } from 'react';
import { animate } from 'motion/react';
import { useLite } from './useLite.ts';
import { DUR, EASE_OUT } from './motionTokens.ts';

const NUM_RE = /-?\d[\d,]*(?:\.\d+)?/;

function format(n: number, decimals: number, grouped: boolean): string {
  return n.toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
}

/**
 * Counts the first number inside an already-formatted string (e.g. "+£1,204.50", "62.5%", "1.84", "+0.42R")
 * up to its current value. The displayed text always ends exactly equal to the real formatted value, and
 * strings it cannot parse safely are shown untouched, so it never changes what a figure says.
 */
export function AnimatedValue({ text, className }: { text: string; className?: string }) {
  const lite = useLite();
  const [shown, setShown] = useState(text);
  const fromRef = useRef<number | null>(null);

  useEffect(() => {
    const m = NUM_RE.exec(text);
    if (!m || lite) {
      setShown(text);
      return;
    }
    const raw = m[0];
    const target = Number(raw.replace(/,/g, ''));
    const decimals = raw.includes('.') ? raw.split('.')[1].length : 0;
    const grouped = raw.includes(',');
    // Only animate when our formatter reproduces the original token exactly.
    if (!Number.isFinite(target) || format(target, decimals, grouped) !== raw.replace(/^-/, '').replace(/^/, raw.startsWith('-') ? '-' : '')) {
      setShown(text);
      return;
    }
    const from = fromRef.current ?? 0;
    fromRef.current = target;
    if (from === target) {
      setShown(text);
      return;
    }
    const idx = m.index;
    const controls = animate(from, target, {
      duration: DUR.count,
      ease: EASE_OUT,
      onUpdate: (v) => setShown(text.slice(0, idx) + format(v, decimals, grouped) + text.slice(idx + raw.length)),
      onComplete: () => setShown(text),
    });
    return () => controls.stop();
  }, [text, lite]);

  // Screen readers get the final value once; the counting digits are hidden from them.
  return (
    <span className={className}>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
