/**
 * What the radial menu offers when a sticker is clicked.
 *
 * - If only a few pieces can go in the clicked slot (8 or fewer), offer the
 *   pieces themselves: one click sets every sticker of the slot.
 * - Otherwise offer the colors this sticker can be; after a pick, the menu
 *   moves on to the next unknown sticker of the same piece (and switches to
 *   piece choices as soon as those are few enough).
 */
import { FACES } from './cube'
import {
  SLOTS,
  UNKNOWN,
  analyze,
  setFacelet,
  slotChoices,
  slotLabel,
} from './pieces'
import type { SlotOption } from './pieces'

export const MAX_PIECE_OPTIONS = 8

/** Radial menu geometry (px). */
export const RADIAL_ITEM_SIZE = 46
export function radialRadius(count: number): number {
  return count <= 4 ? 58 : count <= 6 ? 66 : 80
}

export type MenuTarget = {
  slot: number
  /** The clicked facelet. */
  index: number
  /** Only offer this piece (after dropping it from the pool on a slot
   * where it fits more than one way round). */
  onlyPiece?: number
}

export type MenuModel = {
  target: MenuTarget
  title: string
  /** Facelet's position within its slot. */
  k: number
  canClear: boolean
} & ({ mode: 'pieces'; options: SlotOption[] } | { mode: 'colors'; colors: string[] })

function optionsFor(givens: string, target: MenuTarget): SlotOption[] {
  const facelets = SLOTS[target.slot].facelets
  const k = facelets.indexOf(target.index)
  let all = slotChoices(givens, target.slot)
  if (target.onlyPiece !== undefined) return all.filter((o) => o.piece === target.onlyPiece)
  // While a piece is only partly entered, respect what's there. Once it's
  // fully entered, clicking it means "replace this", so offer everything.
  const fullyGiven = facelets.every((f) => givens[f] !== UNKNOWN)
  if (!fullyGiven) {
    all = all.filter((o) =>
      facelets.every((f, j) => j === k || givens[f] === UNKNOWN || givens[f] === o.colors[j]),
    )
  }
  return all
}

export function buildMenu(givens: string, target: MenuTarget): MenuModel {
  const facelets = SLOTS[target.slot].facelets
  const k = facelets.indexOf(target.index)
  const options = optionsFor(givens, target)
  const canClear = facelets.some((f) => givens[f] !== UNKNOWN)
  const label = slotLabel(target.slot)
  if (options.length <= MAX_PIECE_OPTIONS) {
    return {
      target,
      k,
      canClear,
      mode: 'pieces',
      options,
      title:
        options.length === 0
          ? `Nothing fits the ${label}. Clear it or a neighbor.`
          : `${cap(label)}: ${options.length === 1 ? 'only 1 piece fits' : `${options.length} ways to fill it`}`,
    }
  }
  const present = new Set(options.map((o) => o.colors[k]))
  return {
    target,
    k,
    canClear,
    mode: 'colors',
    colors: FACES.filter((c) => present.has(c)),
    title: `${cap(label)}: color of this sticker`,
  }
}

/**
 * Set the clicked sticker to `color`. Other stickers of the slot that no
 * longer fit any option with that color are cleared, so picking a color
 * never leaves the piece impossible.
 */
export function applyColor(givens: string, target: MenuTarget, color: string): string {
  const facelets = SLOTS[target.slot].facelets
  const k = facelets.indexOf(target.index)
  const next = setFacelet(givens, target.index, color)
  const options = slotChoices(givens, target.slot).filter((o) => o.colors[k] === color)
  const keepOthers = options.some((o) =>
    facelets.every((f, j) => j === k || givens[f] === UNKNOWN || givens[f] === o.colors[j]),
  )
  if (keepOthers) return next
  let out = next
  facelets.forEach((f, j) => {
    if (j !== k) out = setFacelet(out, f, UNKNOWN)
  })
  return out
}

/** The next sticker of the slot that's still unknown, or null if none. */
export function nextUnknown(givens: string, target: MenuTarget): number | null {
  const filled = analyze(givens).filled
  const facelets = SLOTS[target.slot].facelets
  const k = facelets.indexOf(target.index)
  for (let step = 1; step <= facelets.length; step++) {
    const f = facelets[(k + step) % facelets.length]
    if (filled[f] === UNKNOWN) return f
  }
  return null
}

/** Option colors rotated so the clicked sticker's color comes first. */
export function colorsFromClicked(option: SlotOption, k: number): string[] {
  return option.colors.map((_, j) => option.colors[(k + j) % option.colors.length])
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/**
 * Order for guided entry, as you'd read a cube held white-up, green-front:
 * the top layer going round from the front, then the middle edges, then the
 * bottom layer. Slot indices into SLOTS.
 */
export const GUIDED_ORDER: readonly number[] = [
  9, 0, 8, 3, 11, 2, 10, 1, // top: UF, URF, UR, UBR, UB, ULB, UL, UFL
  16, 19, 18, 17, // middle: FR, BR, BL, FL
  13, 4, 12, 7, 15, 6, 14, 5, // bottom: DF, DFR, DR, DRB, DB, DBL, DL, DLF
]

/**
 * The next piece guided entry should ask about: the first slot after
 * `afterSlot` (wrapping round) that still has an unknown sticker, with the
 * menu on its first unknown sticker. Null when the cube is fully known.
 */
export function nextGuidedTarget(givens: string, afterSlot: number | null): MenuTarget | null {
  const filled = analyze(givens).filled
  const start = afterSlot === null ? 0 : GUIDED_ORDER.indexOf(afterSlot) + 1
  for (let step = 0; step < GUIDED_ORDER.length; step++) {
    const slot = GUIDED_ORDER[(start + step) % GUIDED_ORDER.length]
    const index = SLOTS[slot].facelets.find((f) => filled[f] === UNKNOWN)
    if (index !== undefined) return { slot, index }
  }
  return null
}

/** How many pieces are fully known (for "piece 5 of 20"). */
export function knownPieceCount(givens: string): number {
  const filled = analyze(givens).filled
  return SLOTS.filter((s) => s.facelets.every((f) => filled[f] !== UNKNOWN)).length
}
