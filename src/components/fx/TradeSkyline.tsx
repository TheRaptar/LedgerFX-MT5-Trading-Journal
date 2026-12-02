import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ClosedTrade, UserSettings } from '../../shared/types.ts';
import { formatCurrency } from '../../shared/timeUtils.ts';
import { Cuboid, type CuboidColors } from './Cuboid.tsx';
import { useFinePointer, useLite } from './useLite.ts';

const WIN: CuboidColors = { top: '#5eead4', front: '#14b8a6', right: '#0d8f83' };
const LOSS: CuboidColors = { top: '#fda4af', front: '#f43f5e', right: '#be123c' };
const FLAT: CuboidColors = { top: '#cbd5e1', front: '#94a3b8', right: '#64748b' };

const COLS = 8;
const CELL = 30; // px between tower centres
const TOWER = 20; // tower footprint
const MAX_H = 100;
const MIN_H = 6;
const SCENE_W = COLS * CELL + 40;

/**
 * The newest closed trades as an interactive 3D skyline: one tower per real trade, height = |net P/L|,
 * teal for wins and rose for losses. Built from the same data as the tables, so every tower matches a real row.
 * Falls back to a flat bar strip on low-power devices / reduced motion.
 */
export function TradeSkyline({
  trades,
  settings,
  onSelectTrade,
  count = 24,
}: {
  trades: ClosedTrade[];
  settings: UserSettings;
  onSelectTrade?: (t: ClosedTrade) => void;
  count?: number;
}) {
  const lite = useLite();
  const fine = useFinePointer();
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [hover, setHover] = useState<ClosedTrade | null>(null);

  // newest `count` trades, oldest first so the skyline reads left→right / back→front in time
  const recent = useMemo(
    () => [...trades].sort((a, b) => a.closeTimeUtc.localeCompare(b.closeTimeUtc)).slice(-count),
    [trades, count],
  );
  const maxAbs = useMemo(() => Math.max(1e-9, ...recent.map((t) => Math.abs(t.netProfit))), [recent]);
  const heightOf = (t: ClosedTrade) => Math.max(MIN_H, (Math.abs(t.netProfit) / maxAbs) * MAX_H);
  const rows = Math.max(1, Math.ceil(recent.length / COLS));

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setScale(Math.min(1.25, Math.max(0.5, entry.contentRect.width / (SCENE_W + 120)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!fine || lite || !stageRef.current || !wrapRef.current) return;
    const r = wrapRef.current.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    stageRef.current.style.setProperty('--rx', `${(56 - py * 8).toFixed(2)}deg`);
    stageRef.current.style.setProperty('--rz', `${(-32 + px * 14).toFixed(2)}deg`);
  };

  const colorsFor = (t: ClosedTrade) => (t.netProfit > 0 ? WIN : t.netProfit < 0 ? LOSS : FLAT);

  if (recent.length === 0) return null;

  const summary = `${recent.length} most recent closed trades: ${recent.filter((t) => t.netProfit > 0).length} winners, ${recent.filter((t) => t.netProfit < 0).length} losers`;

  // ----- Flat fallback -----
  if (lite) {
    return (
      <div className="flex items-end gap-1 h-32" role="img" aria-label={summary}>
        {recent.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => onSelectTrade?.(t)}
            title={`${t.symbol} ${formatCurrency(t.netProfit, settings, { signed: true })}`}
            className={`flex-1 rounded-t-sm ${t.netProfit > 0 ? 'bg-teal-400' : t.netProfit < 0 ? 'bg-rose-500' : 'bg-slate-400'}`}
            style={{ height: `${Math.max(6, (Math.abs(t.netProfit) / maxAbs) * 100)}%` }}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      onPointerMove={onMove}
      onPointerLeave={() => {
        stageRef.current?.style.removeProperty('--rx');
        stageRef.current?.style.removeProperty('--rz');
      }}
      className="relative w-full h-[270px] sm:h-[300px] select-none"
      role="img"
      aria-label={summary}
    >
      <div className="lfx-scene absolute inset-0 flex items-center justify-center">
        <div style={{ transform: `scale(${scale})` }} className="relative" aria-hidden="true">
          <div
            ref={stageRef}
            className="lfx-stage"
            style={{
              width: SCENE_W,
              height: rows * CELL + 40,
              transform: 'rotateX(var(--rx, 56deg)) rotateZ(var(--rz, -32deg))',
              transition: 'transform 0.35s cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            {/* floor */}
            <div
              className="absolute rounded-xl"
              style={{
                left: -14,
                top: -14,
                width: SCENE_W + 28 - 26,
                height: rows * CELL + 30,
                background:
                  'linear-gradient(rgb(var(--lfx-glow) / 0.16), rgb(var(--lfx-aqua) / 0.10)), repeating-linear-gradient(0deg, rgba(140,160,230,0.22) 0 1px, transparent 1px 30px), repeating-linear-gradient(90deg, rgba(140,160,230,0.22) 0 1px, transparent 1px 30px)',
                border: '1px solid rgba(140,160,230,0.35)',
                boxShadow: '0 40px 60px -20px rgba(20,30,90,0.5)',
              }}
            />
            {recent.map((t, i) => {
              const col = i % COLS;
              const row = Math.floor(i / COLS);
              return (
                <Cuboid
                  key={t.key}
                  x={col * CELL + (CELL - TOWER) / 2}
                  y={row * CELL + (CELL - TOWER) / 2}
                  w={TOWER}
                  d={TOWER}
                  h={heightOf(t)}
                  colors={colorsFor(t)}
                  rise
                  delayMs={i * 28}
                  className="cursor-pointer"
                  onEnter={() => setHover(t)}
                  onLeave={() => setHover((h) => (h?.key === t.key ? null : h))}
                  onClick={() => onSelectTrade?.(t)}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Hover read-out: real values for the tower under the pointer */}
      <div className="absolute left-0 bottom-0 right-0 flex justify-center pointer-events-none">
        <div
          className={`px-3 py-1.5 rounded-full text-[11px] lfx-glass transition-opacity duration-200 ${hover ? 'opacity-100' : 'opacity-70'}`}
        >
          {hover ? (
            <span className="font-mono tabular-nums">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {hover.symbol} {hover.direction}
              </span>{' '}
              <span className={hover.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                {formatCurrency(hover.netProfit, settings, { signed: true })}
              </span>
            </span>
          ) : (
            <span className="text-slate-500 dark:text-slate-400">{fine ? 'Hover a tower to inspect · click to open the trade' : 'Tap a tower to open the trade'}</span>
          )}
        </div>
      </div>
    </div>
  );
}
