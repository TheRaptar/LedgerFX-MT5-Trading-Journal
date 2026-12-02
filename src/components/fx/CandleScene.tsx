import React from 'react';
import { Cuboid, type CuboidColors } from './Cuboid.tsx';
import { useLite } from './useLite.ts';

const UP: CuboidColors = { top: '#7ff0e0', front: '#19bfdc', right: '#1389a8' };
const DOWN: CuboidColors = { top: '#c7b8ff', front: '#6f5bf0', right: '#4a39b8' };

// Decorative only: a fixed candlestick pattern (no figures, nothing here represents real data).
const CANDLES: Array<{ body: number; wickUp: number; wickDown: number; up: boolean; lift: number }> = [
  { body: 34, wickUp: 18, wickDown: 12, up: false, lift: 0 },
  { body: 52, wickUp: 14, wickDown: 20, up: true, lift: 10 },
  { body: 28, wickUp: 22, wickDown: 10, up: false, lift: 6 },
  { body: 70, wickUp: 16, wickDown: 14, up: true, lift: 22 },
  { body: 46, wickUp: 20, wickDown: 18, up: true, lift: 40 },
  { body: 36, wickUp: 12, wickDown: 22, up: false, lift: 52 },
  { body: 84, wickUp: 24, wickDown: 12, up: true, lift: 50 },
  { body: 58, wickUp: 18, wickDown: 16, up: true, lift: 84 },
];

/** Decorative 3D candlestick pillar scene for the sign-in screen. Static flat fallback when lite. */
export function CandleScene({ className = '' }: { className?: string }) {
  const lite = useLite();
  if (lite) {
    return (
      <div className={`flex items-end justify-center gap-3 h-40 ${className}`} aria-hidden="true">
        {CANDLES.map((c, i) => (
          <div key={i} className="flex flex-col items-center">
            <span className="w-px bg-slate-400/60" style={{ height: c.wickUp }} />
            <span className={`w-4 rounded-sm ${c.up ? 'bg-aqua-500' : 'bg-violet-500'}`} style={{ height: c.body / 1.6 }} />
            <span className="w-px bg-slate-400/60" style={{ height: c.wickDown }} />
          </div>
        ))}
      </div>
    );
  }
  const GAP = 44;
  return (
    <div className={`lfx-scene relative ${className}`} aria-hidden="true">
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          className="lfx-stage"
          style={{ width: CANDLES.length * GAP, height: 70, animation: 'lfx-sway 9s ease-in-out infinite', transform: 'rotateX(56deg) rotateZ(-30deg)' }}
        >
          {CANDLES.map((c, i) => {
            const colors = c.up ? UP : DOWN;
            const x = i * GAP;
            return (
              <div key={i} style={{ animation: `lfx-float ${5 + (i % 3)}s ease-in-out ${i * 0.35}s infinite` }} className="lfx-cuboid">
                <Cuboid x={x + 15} y={20} z={c.lift - c.wickDown} w={6} d={6} h={c.wickDown + c.body + c.wickUp} colors={{ top: '#9fb0d8', front: '#7f90bd', right: '#667799' }} rise delayMs={i * 70} />
                <Cuboid x={x} y={14} z={c.lift} w={36} d={18} h={c.body} colors={colors} rise delayMs={i * 70 + 120} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
