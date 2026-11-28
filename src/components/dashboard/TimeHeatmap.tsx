import React, { useMemo } from 'react';
import type { HeatCell } from '../../shared/insights.ts';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Weekday × hour grid. Green = net profit, red = net loss; opacity scales with magnitude. */
export function TimeHeatmap({
  cells,
  format,
  isDark,
}: {
  cells: HeatCell[];
  format: (n: number) => string;
  isDark: boolean;
}) {
  const { byKey, maxAbs, hours } = useMemo(() => {
    const map = new Map<number, HeatCell>();
    let max = 0;
    let minH = 24;
    let maxH = -1;
    for (const c of cells) {
      map.set(c.weekday * 24 + c.hour, c);
      max = Math.max(max, Math.abs(c.net));
      minH = Math.min(minH, c.hour);
      maxH = Math.max(maxH, c.hour);
    }
    // Show only the hours that matter (with a little padding) so the grid stays readable.
    const from = Math.max(0, Math.min(minH, 24) - 1);
    const to = Math.min(23, Math.max(maxH, 0) + 1);
    const list: number[] = [];
    for (let h = maxH < 0 ? 6 : from; h <= (maxH < 0 ? 20 : to); h++) list.push(h);
    return { byKey: map, maxAbs: max || 1, hours: list };
  }, [cells]);

  const bg = (c?: HeatCell): string => {
    if (!c) return isDark ? 'rgba(148,163,184,0.06)' : 'rgba(148,163,184,0.10)';
    const a = 0.18 + 0.72 * (Math.abs(c.net) / maxAbs);
    return c.net >= 0 ? `rgba(22,163,74,${a})` : `rgba(220,38,38,${a})`;
  };

  return (
    <div className="overflow-x-auto" role="img" aria-label="Net profit by weekday and hour of day heat map">
      <div className="min-w-[520px]">
        <div className="grid" style={{ gridTemplateColumns: `36px repeat(${hours.length}, minmax(0, 1fr))`, gap: 2 }}>
          <div />
          {hours.map((h) => (
            <div key={h} className="text-[10px] text-center text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {String(h).padStart(2, '0')}
            </div>
          ))}
          {DAYS.map((day, wd) => (
            <React.Fragment key={day}>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center">{day}</div>
              {hours.map((h) => {
                const c = byKey.get(wd * 24 + h);
                return (
                  <div
                    key={h}
                    className="h-6 rounded-[3px]"
                    style={{ background: bg(c) }}
                    title={
                      c
                        ? `${day} ${String(h).padStart(2, '0')}:00 · ${c.trades} trade${c.trades === 1 ? '' : 's'} · ${format(c.net)} · ${c.winRatePct}% win`
                        : `${day} ${String(h).padStart(2, '0')}:00 · no trades`
                    }
                  />
                );
              })}
            </React.Fragment>
          ))}
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
          Trade entry hour in your display time zone · green = net profit · red = net loss · hover for details
        </p>
      </div>
    </div>
  );
}
