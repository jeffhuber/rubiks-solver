import { FACE_COLORS, UNKNOWN_COLOR } from './cube'
import type { Face } from './cube'

/**
 * A piece drawn as a disc split into its sticker colors: halves for an
 * edge, thirds for a corner. The first color is at the top (corners) or on
 * the left (edges).
 */
export function PieceIcon({ colors, size = 32 }: { colors: readonly string[]; size?: number }) {
  const r = size / 2 - 1
  const c = size / 2
  const n = colors.length
  const point = (deg: number) => {
    const rad = (deg * Math.PI) / 180
    return `${c + r * Math.cos(rad)} ${c + r * Math.sin(rad)}`
  }
  // Edges: left half then right half. Corners: first third centered at the
  // top, the others following clockwise.
  const start = n === 2 ? 90 : -150
  const step = 360 / n
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {colors.map((color, i) => {
        const a0 = start + i * step
        const a1 = a0 + step
        return (
          <path
            key={i}
            d={`M ${c} ${c} L ${point(a0)} A ${r} ${r} 0 0 1 ${point(a1)} Z`}
            fill={FACE_COLORS[color as Face] ?? UNKNOWN_COLOR}
            stroke="#222"
            strokeWidth={1}
          />
        )
      })}
    </svg>
  )
}
