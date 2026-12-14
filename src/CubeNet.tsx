import { useId } from 'react'
import { FACE_COLORS, PLACEMENTS, UNKNOWN_COLOR } from './cube'
import type { Face } from './cube'
import { NET_HEIGHT, NET_WIDTH, STICKER_SIZE } from './netGeometry'
import { COLOR_NAMES } from './pieces'

const STICKER_GAP = 2
const RADIUS = 4
const ERROR_STROKE = '#e0005a'
const FOCUS_STROKE = '#0b63ff'

const EMPTY: ReadonlySet<number> = new Set()

const FACE_NAMES: Record<Face, string> = {
  U: 'Up',
  R: 'Right',
  F: 'Front',
  D: 'Down',
  L: 'Left',
  B: 'Back',
}

export type CubeNetProps = {
  /** Facelet string; '?' draws an unknown (grey) sticker. */
  state: string
  editable?: boolean
  onStickerClick?: (index: number) => void
  /** The sticker a menu is open for (thick outline). */
  activeIndex?: number | null
  highlightIndices?: readonly number[]
  /** Stickers filled in by deduction (drawn with a small dot). */
  autoIndices?: ReadonlySet<number>
  /** Stickers on a piece that has a problem (drawn with a pink outline). */
  errorIndices?: ReadonlySet<number>
  /** Unknown stickers that can't take the brush color (hatched). */
  blockedIndices?: ReadonlySet<number>
  /** Sticker under the pointer here or in the 3D view (outlined; an open
   * unknown sticker previews the brush color). */
  hoverIndex?: number | null
  onStickerHover?: (index: number | null) => void
  /** Brush color (hex) for the hover preview; null for the eraser. */
  brushColor?: string | null
  /** Stickers that can't be edited at all (the centers). */
  lockedIndices?: ReadonlySet<number>
  className?: string
}

export function CubeNet({
  state,
  editable = false,
  onStickerClick,
  activeIndex = null,
  highlightIndices,
  autoIndices = EMPTY,
  errorIndices = EMPTY,
  blockedIndices = EMPTY,
  hoverIndex = null,
  onStickerHover,
  brushColor = null,
  lockedIndices = EMPTY,
  className,
}: CubeNetProps) {
  const hatchId = `blocked-hatch-${useId().replace(/:/g, '')}`
  const width = NET_WIDTH
  const height = NET_HEIGHT
  const highlightSet = new Set(highlightIndices ?? [])
  const size = STICKER_SIZE - STICKER_GAP

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      role={editable ? 'group' : 'img'}
      aria-label="Rubik's cube unfolded net"
      className={className}
      style={{ maxWidth: width, display: 'block' }}
      onPointerLeave={onStickerHover ? () => onStickerHover(null) : undefined}
    >
      <defs>
        {/* Blocked spots: pale diagonal hatching, so they read as "not
            available" rather than as a slightly different grey. */}
        <pattern
          id={hatchId}
          width={7}
          height={7}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width={7} height={7} fill="#f1f2f4" />
          <line x1={0} y1={0} x2={0} y2={7} stroke="#cfd2d8" strokeWidth={3} />
        </pattern>
      </defs>
      {PLACEMENTS.map((p) => {
        const letter = state[p.index]
        const unknown = letter === '?'
        const x = p.col * STICKER_SIZE + STICKER_GAP / 2
        const y = p.row * STICKER_SIZE + STICKER_GAP / 2
        const isHighlighted = highlightSet.has(p.index)
        const isActive = activeIndex === p.index
        const isError = errorIndices.has(p.index)
        const isAuto = autoIndices.has(p.index)
        const clickable = editable && !lockedIndices.has(p.index) && !!onStickerClick
        const dim = editable && blockedIndices.has(p.index)
        const isHover = hoverIndex === p.index
        const blockedSpot = dim && unknown
        const previewBrush = isHover && clickable && !dim && unknown && !!brushColor
        const fill = blockedSpot
          ? `url(#${hatchId})`
          : previewBrush
            ? brushColor!
            : (FACE_COLORS[letter as Face] ?? UNKNOWN_COLOR)
        const colorName = COLOR_NAMES[letter] ?? 'unknown'
        const label = `${FACE_NAMES[p.face]} face sticker ${p.facePos + 1}: ${colorName}${isAuto ? ' (filled in automatically)' : ''}`
        return (
          <g key={p.index}>
            <rect
              x={x}
              y={y}
              width={size}
              height={size}
              rx={RADIUS}
              ry={RADIUS}
              fill={fill}
              stroke={
                isActive || isHover
                  ? FOCUS_STROKE
                  : isError
                    ? ERROR_STROKE
                    : isHighlighted
                      ? '#000'
                      : blockedSpot
                        ? '#d5d8dd'
                        : '#222'
              }
              strokeWidth={isActive ? 5 : isHover ? 3 : isError ? 4 : isHighlighted ? 3 : 1}
              data-blocked={blockedSpot || undefined}
              data-index={p.index}
              data-face={letter}
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
              aria-label={label}
              style={clickable ? { cursor: dim ? 'not-allowed' : 'pointer' } : undefined}
              onClick={clickable ? () => onStickerClick(p.index) : undefined}
              onPointerEnter={onStickerHover ? () => onStickerHover(p.index) : undefined}
              onKeyDown={
                clickable
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onStickerClick(p.index)
                      }
                    }
                  : undefined
              }
            >
              <title>{label}</title>
            </rect>
            {unknown && !blockedSpot && !previewBrush && (
              <text
                x={x + size / 2}
                y={y + size / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={16}
                fill="#888"
                pointerEvents="none"
              >
                ?
              </text>
            )}
            {isAuto && (
              <circle
                cx={x + size / 2}
                cy={y + size / 2}
                r={4}
                fill="rgba(255,255,255,0.85)"
                stroke="#333"
                strokeWidth={1}
                pointerEvents="none"
                data-auto
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}
