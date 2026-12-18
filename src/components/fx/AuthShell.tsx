import React from 'react';
import { m } from 'motion/react';
import { BrandMark } from './BrandMark.tsx';
import { useLite } from './useLite.ts';

const HIGHLIGHTS = [
  ['Read-only sync', 'Your journal never places or changes trades.'],
  ['Private by account', 'Your history and notes stay in your account.'],
  ['Review in context', 'Understand the decisions behind each position.'],
] as const;

function ClassicAuthShell({ children }: { children: React.ReactNode }) {
  const lite = useLite();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 lg:grid lg:grid-cols-[minmax(0,1.02fr)_minmax(31rem,0.98fr)]">
      <aside className="relative hidden min-h-screen flex-col justify-between overflow-hidden bg-slate-950 px-10 py-10 text-slate-50 lg:flex xl:px-16 xl:py-12">
        <div className="relative z-10 flex items-center gap-3">
          <BrandMark size={42} />
          <span className="font-display text-2xl font-semibold tracking-tight">
            Currency<span className="text-orchid-300">fied</span>
          </span>
        </div>

        <div className="relative z-10 max-w-xl py-10">
          <p className="mb-6 text-xs font-semibold uppercase tracking-[0.2em] text-orchid-300">
            Your private MT5 journal
          </p>
          <img
            src="/currencyfied-logo.png"
            alt=""
            aria-hidden="true"
            className="mb-8 h-40 w-40 object-contain drop-shadow-2xl xl:h-48 xl:w-48"
            draggable={false}
          />
          <h2 className="font-display max-w-lg text-4xl font-semibold leading-[1.08] tracking-tight text-balance xl:text-5xl">
            Trade with a plan. Review with clarity.
          </h2>
          <p className="mt-5 max-w-md text-base leading-relaxed text-slate-300">
            A calm, private place to understand your MT5 history and build better trading habits.
          </p>
        </div>

        <ul className="relative z-10 grid gap-5 border-t border-slate-800 pt-6 sm:grid-cols-3 sm:gap-4">
          {HIGHLIGHTS.map(([title, description]) => (
            <li key={title} className="max-w-xs">
              <span aria-hidden="true" className="mb-3 block h-1 w-8 rounded-full bg-orchid-300" />
              <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">{description}</p>
            </li>
          ))}
        </ul>
      </aside>

      <main className="flex min-h-screen items-center justify-center px-4 py-8 sm:px-8 lg:px-12 xl:px-16">
        <div className="w-full max-w-lg">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark size={38} />
            <span className="font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Currency<span className="text-orchid-500">fied</span>
            </span>
          </div>

          <p className="mb-4 hidden text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400 lg:block">
            MT5 journal <span className="mx-2 text-orchid-500" aria-hidden="true">/</span> Private account access
          </p>
          <m.div
            initial={lite ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="rounded-3xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-900/5 dark:border-slate-800 dark:bg-slate-900 sm:p-10"
          >
            {children}
          </m.div>
          <p className="mt-6 text-center text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Private access to your trading journal
          </p>
        </div>
      </main>
    </div>
  );
}

function PremiumSignInShell({ children, ariaLabel, footerInArt, recoveryFlow, afterCard }: { children: React.ReactNode; ariaLabel: string; footerInArt: boolean; recoveryFlow: boolean; afterCard?: React.ReactNode }) {
  const lite = useLite();

  React.useEffect(() => {
    function syncPillClearance(event: MessageEvent) {
      const frame = document.querySelector<HTMLIFrameElement>('.auth-premium-iframe');
      const footer = document.querySelector<HTMLElement>('.auth-premium-footer--art');
      if (event.origin !== window.location.origin || event.source !== frame?.contentWindow) return;
      const message = event.data as { type?: unknown; bottomOffset?: unknown } | null;
      if (message?.type !== 'currencyfied-pill-bounds' || typeof message.bottomOffset !== 'number' || !Number.isFinite(message.bottomOffset)) return;
      footer?.style.setProperty('--pill-bottom-offset', `${Math.max(0, message.bottomOffset)}px`);
    }

    window.addEventListener('message', syncPillClearance);
    return () => window.removeEventListener('message', syncPillClearance);
  }, []);

  function makePillTransparent(event: React.SyntheticEvent<HTMLIFrameElement>) {
    const frameDocument = event.currentTarget.contentDocument;
    if (!frameDocument) return;
    frameDocument.documentElement.style.background = 'transparent';
    if (frameDocument.body) frameDocument.body.style.background = 'transparent';
  }

  return (
    <main className={`auth-premium${footerInArt ? ' auth-premium--signup' : ''}${recoveryFlow ? ' auth-premium--recovery' : ''}`}>
      <div className="auth-premium-layout">
        <header className="auth-premium-brand">
          <span className="auth-premium-mark" aria-hidden="true">
            <iframe
              className="pointer-events-none h-11 w-11 shrink-0 border-0 bg-transparent"
              src="/currencyfied-mini-pill.html"
              title="Animated CurrencyFied 3D pill logo"
              width={44}
              height={44}
              tabIndex={-1}
              loading="eager"
              onLoad={makePillTransparent}
            />
          </span>
          <span className="auth-premium-wordmark">
            <span className="auth-premium-brand-name">Currency<span>fied</span></span>
            <span className="auth-premium-caption">BUILT FOR THE EDGE.</span>
          </span>
        </header>

        <div className="auth-premium-art">
          <iframe
            className="auth-premium-iframe"
            src="/ledgerfx-3d-pill.html?embedded=1"
            title="Interactive 3D LedgerFX currency pill. Drag to rotate it."
            loading="eager"
            onLoad={makePillTransparent}
          />
          <p className="auth-premium-footer auth-premium-footer--art">Discipline is the real edge.</p>
        </div>

        <section className="auth-premium-content" aria-label={ariaLabel}>
          <p className="auth-premium-eyebrow font-mono">YOUR TRADING WORKSPACE</p>
          <m.div
            initial={lite ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="auth-premium-card"
          >
            {children}
          </m.div>
          {afterCard && <div className="auth-premium-after-card">{afterCard}</div>}
        </section>
      </div>
    </main>
  );
}

/** Reuses the original account layout across sign-in and account creation. */
export function AuthShell({ children, immersive = false, ariaLabel = 'Sign in', footerInArt = false, recoveryFlow = false, afterCard }: { children: React.ReactNode; immersive?: boolean; ariaLabel?: string; footerInArt?: boolean; recoveryFlow?: boolean; afterCard?: React.ReactNode }) {
  return immersive
    ? <PremiumSignInShell ariaLabel={ariaLabel} footerInArt={footerInArt} recoveryFlow={recoveryFlow} afterCard={afterCard}>{children}</PremiumSignInShell>
    : <ClassicAuthShell>{children}</ClassicAuthShell>;
}
