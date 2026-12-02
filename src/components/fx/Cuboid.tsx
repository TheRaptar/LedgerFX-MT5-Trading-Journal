import React from 'react';

export interface CuboidColors {
  top: string;
  front: string;
  right: string;
}

/**
 * A lit box in a preserve-3d scene. Ground plane is x/y, height runs along z (up).
 * Three visible faces are drawn with different shades so it reads as a solid under one soft light.
 */
export function Cuboid({
  x,
  y,
  z = 0,
  w,
  d,
  h,
  colors,
  rise,
  delayMs = 0,
  className,
  onEnter,
  onLeave,
  onClick,
}: {
  x: number;
  y: number;
  z?: number;
  w: number;
  d: number;
  h: number;
  colors: CuboidColors;
  rise?: boolean;
  delayMs?: number;
  className?: string;
  onEnter?: () => void;
  onLeave?: () => void;
  onClick?: () => void;
}) {
  return (
    <div
      className={`lfx-cuboid ${className ?? ''}`}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onClick={onClick}
      style={{
        width: w,
        height: d,
        transform: `translate3d(${x}px, ${y}px, ${z}px)`,
        transformOrigin: '0 0',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transformStyle: 'preserve-3d',
          transformOrigin: '50% 50% 0',
          animation: rise ? `lfx-rise 0.9s cubic-bezier(0.22,1,0.36,1) ${delayMs}ms both` : undefined,
        }}
      >
        {/* top */}
        <i style={{ left: 0, top: 0, width: w, height: d, background: colors.top, transform: `translateZ(${h}px)` }} />
        {/* front (+y edge) */}
        <i
          style={{
            left: 0,
            top: d,
            width: w,
            height: h,
            background: colors.front,
            transformOrigin: 'top center',
            transform: 'rotateX(90deg)',
          }}
        />
        {/* left (-x edge): with the scene's camera angle the visible side faces are front (+y) and left (-x) */}
        <i
          style={{
            left: -h,
            top: 0,
            width: h,
            height: d,
            background: colors.right,
            transformOrigin: 'right center',
            transform: 'rotateY(90deg)',
          }}
        />
      </div>
    </div>
  );
}
