import { describe, expect, it } from 'vitest'
import { SOLVED_STATE } from './cube'
import {
  SLOTS,
  UNKNOWN,
  analyze,
  blankState,
  clearSlot,
  setFacelet,
  setSlot,
  slotChoices,
} from './pieces'
import { randomState } from './solver-core'
import { applyColor, buildMenu, knownPieceCount, nextGuidedTarget, nextUnknown } from './stickerMenu'

const URF = 0 // corner slot: facelets [8, 9, 20]
const UF = 9 // edge slot: facelets [7, 19]

describe('buildMenu', () => {
  it('offers colors on an empty cube (too many pieces fit)', () => {
    const m = buildMenu(blankState(SOLVED_STATE), { slot: URF, index: 8 })
    expect(m.mode).toBe('colors')
    if (m.mode === 'colors') expect(m.colors.sort()).toEqual(['B', 'D', 'F', 'L', 'R', 'U'])
  })

  it('narrows the colors to what fits next to an entered sticker', () => {
    const g = setFacelet(blankState(SOLVED_STATE), 8, 'U')
    const m = buildMenu(g, { slot: URF, index: 9 })
    // White on top: the side sticker can't be white or yellow.
    if (m.mode === 'colors') expect(m.colors).not.toContain('U')
    if (m.mode === 'colors') expect(m.colors).not.toContain('D')
    if (m.mode === 'pieces') for (const o of m.options) expect(o.colors[0]).toBe('U')
  })

  it('offers whole pieces once only a few fit', () => {
    // Everything known except two edges: at most a couple of options each.
    const s = randomState()
    const g = clearSlot(clearSlot(s, 8), 9)
    const m = buildMenu(g, { slot: UF, index: 7 })
    expect(m.mode).toBe('pieces')
    if (m.mode === 'pieces') {
      expect(m.options.length).toBeGreaterThan(0)
      expect(m.options.some((o) => SLOTS[UF].facelets.every((f, k) => o.colors[k] === s[f]))).toBe(true)
    }
  })

  it('limits to one piece when one was dropped from the pool', () => {
    const g = blankState(SOLVED_STATE)
    const m = buildMenu(g, { slot: URF, index: 8, onlyPiece: 0 })
    expect(m.mode).toBe('pieces')
    if (m.mode === 'pieces') {
      expect(m.options).toHaveLength(3) // the white-red-green corner, 3 twists
      expect(new Set(m.options.map((o) => o.piece))).toEqual(new Set([0]))
    }
  })
})

describe('applyColor / nextUnknown', () => {
  it('moves on to the next unknown sticker of the piece', () => {
    const g = applyColor(blankState(SOLVED_STATE), { slot: URF, index: 8 }, 'U')
    expect(nextUnknown(g, { slot: URF, index: 8 })).toBe(9)
    const g2 = applyColor(g, { slot: URF, index: 9 }, 'R')
    // Green on the front is now forced, so the piece is done.
    expect(analyze(g2).filled[20]).toBe('F')
    expect(nextUnknown(g2, { slot: URF, index: 9 })).toBeNull()
  })

  it('clears the piece\'s other stickers when the new color no longer fits them', () => {
    let g = blankState(SOLVED_STATE)
    g = setFacelet(setFacelet(g, 7, 'U'), 19, 'F') // white-green edge
    const next = applyColor(g, { slot: UF, index: 7 }, 'F') // green on top...
    expect(next[7]).toBe('F')
    expect(next[19]).toBe(UNKNOWN) // ...so the old green side is cleared
  })
})

describe('slotChoices', () => {
  it('lists only pieces not already placed elsewhere', () => {
    let g = blankState(SOLVED_STATE)
    g = setFacelet(setFacelet(g, 5, 'U'), 10, 'R') // UR = white-red
    const choices = slotChoices(g, UF)
    expect(choices.some((o) => o.piece === 8)).toBe(false) // white-red is used
    expect(choices.length).toBe(11 * 2) // 11 edges left, 2 ways round each
  })
})

describe('guided entry', () => {
  it('visits every piece once and stops when the cube is known', () => {
    const s = randomState()
    let g = blankState(s)
    let t = nextGuidedTarget(g, null)
    const seen: number[] = []
    while (t) {
      seen.push(t.slot)
      g = setSlot(g, t.slot, SLOTS[t.slot].facelets.map((f) => s[f]))
      t = nextGuidedTarget(g, t.slot)
    }
    expect(analyze(g).complete).toBe(true)
    expect(new Set(seen).size).toBe(seen.length) // never asks twice
    expect(seen.length).toBeLessThanOrEqual(20)
    expect(seen.length).toBeGreaterThanOrEqual(17) // the last few are deduced
    expect(knownPieceCount(g)).toBe(20)
  })

  it('starts at the top-front edge', () => {
    expect(nextGuidedTarget(blankState(SOLVED_STATE), null)).toEqual({ slot: 9, index: 7 })
  })
})
