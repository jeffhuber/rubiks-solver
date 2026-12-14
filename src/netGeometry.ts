import { GRID_COLS, GRID_ROWS, PLACEMENTS } from './cube'

/** Size of one sticker cell in the net's SVG units. */
export const STICKER_SIZE = 40
export const NET_WIDTH = GRID_COLS * STICKER_SIZE
export const NET_HEIGHT = GRID_ROWS * STICKER_SIZE

/** Center of a sticker in the net's own (viewBox) units. */
export function stickerCenter(index: number): { x: number; y: number } {
  const p = PLACEMENTS[index]
  return { x: (p.col + 0.5) * STICKER_SIZE, y: (p.row + 0.5) * STICKER_SIZE }
}
