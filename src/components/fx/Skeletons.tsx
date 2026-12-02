import React from 'react';

/** Shimmering placeholders shown while data or a lazy page is loading. */
export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <div className="space-y-2">
        <div className="lfx-skeleton h-8 w-64" />
        <div className="lfx-skeleton h-3.5 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="lfx-skeleton h-28" />
        ))}
      </div>
      <div className="lfx-skeleton h-72" />
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="lfx-skeleton h-56" />
        <div className="lfx-skeleton h-56" />
      </div>
    </div>
  );
}
