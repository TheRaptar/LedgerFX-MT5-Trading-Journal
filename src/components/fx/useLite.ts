import { useEffect, useState } from 'react';

/**
 * "Lite" devices get no 3D, particles or parallax: users who prefer reduced motion, data-saver mode,
 * or low-powered hardware (<=2 cores / <=2 GB). Everything still works, it just stays flat.
 */
function detectLite(): boolean {
  if (typeof window === 'undefined') return true;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  if (nav.connection?.saveData) return true;
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 2) return true;
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2) return true;
  return false;
}

export function useLite(): boolean {
  const [lite, setLite] = useState<boolean>(detectLite);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setLite(detectLite());
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return lite;
}

/** True only for fine pointers that can hover (so tilt effects are never attempted on touch screens). */
export function useFinePointer(): boolean {
  const [fine, setFine] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const on = () => setFine(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return fine;
}
