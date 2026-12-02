import React from 'react';

/** Consistent page heading: gradient hairline, display title, supporting line and an actions slot. */
export function PageHeader({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="relative pb-5 mb-1">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-[1.7rem] font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">{title}</h1>
          {description && <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-3xl">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
      <div className="lfx-hairline absolute left-0 right-0 bottom-0 opacity-70" />
    </header>
  );
}
