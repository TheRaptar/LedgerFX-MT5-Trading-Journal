import React from 'react';
import { m, type Variants } from 'motion/react';
import { useLite } from './useLite.ts';

const EASE = [0.22, 1, 0.36, 1] as const;

/** Staggered entrance for a group of cards. Children use <StaggerItem>. */
export function Stagger({
  children,
  className,
  delay = 0,
  gap = 0.055,
  as = 'div',
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  gap?: number;
  as?: 'div' | 'section' | 'ul';
}) {
  const lite = useLite();
  const Comp = m[as] as typeof m.div;
  const variants: Variants = { hidden: {}, show: { transition: { staggerChildren: lite ? 0 : gap, delayChildren: delay } } };
  return (
    <Comp className={className} variants={variants} initial="hidden" animate="show">
      {children}
    </Comp>
  );
}

export function StaggerItem({ children, className }: { children: React.ReactNode; className?: string }) {
  const lite = useLite();
  const variants: Variants = lite
    ? { hidden: { opacity: 1 }, show: { opacity: 1 } }
    : { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE } } };
  return (
    <m.div className={className} variants={variants}>
      {children}
    </m.div>
  );
}

/** Fades a block in when it scrolls into view (once). */
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const lite = useLite();
  if (lite) return <div className={className}>{children}</div>;
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -8% 0px' }}
      transition={{ duration: 0.6, ease: EASE, delay }}
    >
      {children}
    </m.div>
  );
}

/** Route/page wrapper: a short fade + rise whenever the key changes. */
export function PageTransition({ pageKey, children }: { pageKey: string; children: React.ReactNode }) {
  const lite = useLite();
  if (lite) return <div key={pageKey}>{children}</div>;
  return (
    <m.div
      key={pageKey}
      initial={{ opacity: 0, y: 12, filter: 'blur(4px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.45, ease: EASE }}
    >
      {children}
    </m.div>
  );
}
