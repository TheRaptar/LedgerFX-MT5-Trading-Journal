/** One set of easing/duration values so every animation in the app feels like the same hand made it. */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const; // fast start, long soft landing (entrances)
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const; // symmetrical (moves between states)
export const DUR = { quick: 0.18, base: 0.35, enter: 0.5, count: 0.8 } as const;
/** Longest total time a staggered group may take to finish, however many items it has. */
export const MAX_STAGGER_TOTAL = 0.6;

/** Per-item delay that keeps big groups from dragging: 6 cards use the full gap, 60 rows compress into the cap. */
export function staggerGap(count: number, gap: number): number {
  if (count <= 1) return gap;
  return Math.min(gap, MAX_STAGGER_TOTAL / (count - 1));
}
