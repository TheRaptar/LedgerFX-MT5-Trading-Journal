import React, { Suspense, lazy } from 'react';
import { m } from 'motion/react';
import { BrandMark } from './BrandMark.tsx';
import { Particles } from './Particles.tsx';
import { useLite } from './useLite.ts';

const CandleScene = lazy(() => import('./CandleScene.tsx').then((m) => ({ default: m.CandleScene })));

const POINTS = [
  ['Read-only by design', 'CurrencyFied only reads MT5 history. It can never place or change a trade.'],
  ['Private to you', 'Every user, account and journal entry is isolated from everyone else.'],
  ['Built for review', 'Position-level journaling, analytics and reports from your real deals.'],
];

/** Split sign-in layout: a 3D candlestick brand panel beside the form. The panel is decorative only. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  const lite = useLite();
  return (
    <div className="min-h-screen grid lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden p-12 bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 text-white">
        <div aria-hidden="true" className="absolute -top-40 -left-24 w-[34rem] h-[34rem] rounded-full bg-blue-500/25 blur-3xl" />
        <div aria-hidden="true" className="absolute bottom-[-12rem] right-[-6rem] w-[32rem] h-[32rem] rounded-full bg-aqua-500/20 blur-3xl" />
        <Particles />
        <div className="relative flex items-center gap-3">
          <BrandMark size={38} />
          <span className="font-display text-2xl font-semibold tracking-tight">
            Currency<span className="lfx-gradient-text">Fied</span>
          </span>
        </div>

        <div className="relative h-72 -mx-6" aria-hidden="true">
          {!lite && (
            <Suspense fallback={null}>
              <CandleScene className="absolute inset-0" />
            </Suspense>
          )}
        </div>

        <div className="relative max-w-md">
          <h2 className="font-display text-3xl font-semibold leading-tight text-balance">A calm, precise journal for every MT5 account you trade.</h2>
          <ul className="mt-6 space-y-3.5">
            {POINTS.map(([t, d]) => (
              <li key={t} className="flex gap-3 text-sm">
                <span aria-hidden="true" className="mt-1.5 w-1.5 h-1.5 rounded-full bg-aqua-400 shrink-0" />
                <span>
                  <span className="font-semibold text-white">{t}.</span> <span className="text-slate-300">{d}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="relative flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-md">
          <div className="lg:hidden flex items-center gap-2.5 mb-6">
            <BrandMark size={34} />
            <span className="font-display text-xl font-semibold">
              Currency<span className="lfx-gradient-text">Fied</span>
            </span>
          </div>
          <m.div
            initial={lite ? false : { opacity: 0, y: 18, rotateX: 6 }}
            animate={{ opacity: 1, y: 0, rotateX: 0 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            style={{ transformPerspective: 900 }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8"
          >
            {children}
          </m.div>
        </div>
      </main>
    </div>
  );
}
