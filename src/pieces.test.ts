import { describe, expect, it } from 'vitest'
import { SOLVED_STATE } from './cube'
import { STICKERS_BY_CUBIE } from './cubies'
import {
  CENTER_FACELETS,
  SLOTS,
  UNKNOWN,
  analyze,
  blankState,
  checkPaint,
  remainingByColor,
  setFacelet,
} from './pieces'
import { randomState } from './solver-core'

function swap(state: string, a: number, b: number): string {
  const arr = state.split('')
  ;[arr[a], arr[b]] = [arr[b], arr[a]]
  return arr.join('')
}

function blank(state: string, indices: Iterable<number>): string {
  let out = state
  for (const i of indices) out = setFacelet(out, i, UNKNOWN)
  return out
}

/** Deterministic PRNG so failures are reproducible. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

describe('slot table', () => {
  it('covers the 48 non-center stickers exactly once', () => {
    const all = SLOTS.flatMap((s) => s.facelets)
    expect(new Set(all).size).toBe(48)
    for (const c of CENTER_FACELETS) expect(all).not.toContain(c)
  })

  it('groups stickers that sit on the same physical cubie', () => {
    for (const slot of SLOTS) {
      const group = Object.values(STICKERS_BY_CUBIE).find((g) =>
        g.some((p) => p.index === slot.facelets[0]),
      )!
      expect(group.map((p) => p.index).sort()).toEqual([...slot.facelets].sort())
    }
  })
})

describe('analyze: complete states', () => {
  it('accepts solved and random scrambles', () => {
    expect(analyze(SOLVED_STATE).complete).toBe(true)
    for (let i = 0; i < 30; i++) {
      const s = randomState()
      const a = analyze(s)
      expect(a.errors).toEqual([])
      expect(a.filled).toBe(s)
    }
  })

  it('names a twisted corner', () => {
    // Rotate the URF corner's three stickers one step.
    const s = SOLVED_STATE.split('')
    ;[s[8], s[9], s[20]] = [s[20], s[8], s[9]]
    expect(analyze(s.join('')).errors[0].message).toMatch(/corner is twisted/)
  })

  it('names a flipped edge', () => {
    expect(analyze(swap(SOLVED_STATE, 7, 19)).errors[0].message).toMatch(/edge is flipped/)
  })

  it('names a parity error (two edges swapped)', () => {
    // Swap the UF and UR edges, both stickers.
    const s = swap(swap(SOLVED_STATE, 7, 5), 19, 10)
    expect(analyze(s).errors[0].message).toMatch(/swapped/)
  })

  it('flags a duplicated piece on both slots', () => {
    // Make the UR edge a second copy of UF (white-green).
    const s = setFacelet(SOLVED_STATE, 10, 'F')
    const a = analyze(s)
    expect(a.errors[0].message).toMatch(/white-green edge appears 2 times/)
    expect(a.errorFacelets).toEqual(new Set([5, 10, 7, 19]))
  })
})

describe('analyze: impossible pieces', () => {
  it('rejects opposite colors on one piece', () => {
    const s = setFacelet(setFacelet(blankState(SOLVED_STATE), 7, 'U'), 19, 'D')
    const a = analyze(s)
    expect(a.errors[0].message).toMatch(/white and yellow are opposite/i)
    expect(a.errorFacelets).toEqual(new Set([7, 19]))
  })

  it('rejects the same color twice', () => {
    const s = setFacelet(setFacelet(blankState(SOLVED_STATE), 7, 'F'), 19, 'F')
    expect(analyze(s).errors[0].message).toMatch(/two green stickers/)
  })

  it('rejects a mirror-image corner', () => {
    // URF corner read clockwise is white, red, green; enter white, green, red.
    let s = blankState(SOLVED_STATE)
    s = setFacelet(s, 8, 'U')
    s = setFacelet(s, 9, 'F')
    s = setFacelet(s, 20, 'R')
    expect(analyze(s).errors[0].message).toMatch(/mirror image/)
  })
})

describe('analyze: deduction', () => {
  it('fills the third sticker of a corner from two', () => {
    let s = blankState(SOLVED_STATE)
    s = setFacelet(s, 8, 'U')
    s = setFacelet(s, 9, 'R')
    const a = analyze(s)
    expect(a.filled[20]).toBe('F')
    expect(a.auto.has(20)).toBe(true)
  })

  it('fills a whole missing corner and a whole missing edge', () => {
    const s = randomState()
    const a = analyze(blank(s, [...SLOTS[3].facelets, ...SLOTS[15].facelets]))
    expect(a.filled).toBe(s)
    expect(a.complete).toBe(true)
  })

  it('uses parity to place the last two edges once one sticker of each is known', () => {
    const s = randomState()
    // Leave only the first sticker of two edges; the rest of those edges blank.
    const a = analyze(blank(s, [SLOTS[8].facelets[1], SLOTS[9].facelets[1]]))
    expect(a.filled).toBe(s)
  })

  it('places the only piece left for a sticker', () => {
    let s = setFacelet(blankState(SOLVED_STATE), 7, 'U')
    s = setFacelet(setFacelet(s, 1, 'U'), 46, 'B') // UB = white-blue
    s = setFacelet(setFacelet(s, 3, 'U'), 37, 'L') // UL = white-orange
    s = setFacelet(setFacelet(s, 5, 'U'), 10, 'R') // UR = white-red
    // UF shows white, and white-green is the only white edge not yet placed.
    expect(analyze(s).filled[19]).toBe('F')
  })

  it('never contradicts or mis-fills a real cube, however much is blanked', () => {
    const rand = rng(42)
    for (let trial = 0; trial < 150; trial++) {
      const s = randomState()
      const p = rand()
      const hidden = [...Array(54).keys()].filter((i) => !CENTER_FACELETS.has(i) && rand() < p)
      const a = analyze(blank(s, hidden))
      expect(a.errors).toEqual([])
      for (let i = 0; i < 54; i++) if (a.filled[i] !== UNKNOWN) expect(a.filled[i]).toBe(s[i])
    }
  })
})

describe('checkPaint', () => {
  it('refuses centers', () => {
    expect(checkPaint(SOLVED_STATE, 4, 'R').ok).toBe(false)
  })

  it('refuses an opposite color next to an entered sticker', () => {
    const s = setFacelet(blankState(SOLVED_STATE), 7, 'U')
    const r = checkPaint(s, 19, 'D')
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/opposite/) })
    expect(checkPaint(s, 19, 'F').ok).toBe(true)
  })

  it('refuses a piece that is already on the cube', () => {
    // UF is white-green; try to start another white-green edge at UR.
    let s = blankState(SOLVED_STATE)
    s = setFacelet(setFacelet(s, 7, 'U'), 19, 'F')
    s = setFacelet(s, 5, 'U')
    expect(checkPaint(s, 10, 'F')).toEqual({
      ok: false,
      reason: expect.stringMatching(/white-green edge appears 2 times/),
    })
  })

  it('lets you correct an entered sticker even if it causes a clash elsewhere', () => {
    // Recolor UR's red sticker to green on a solved cube: white-green is now
    // on the cube twice. That's a correction in progress, not refused...
    expect(checkPaint(SOLVED_STATE, 10, 'F').ok).toBe(true)
    // ...but making UR's own piece impossible is.
    expect(checkPaint(SOLVED_STATE, 10, 'D')).toEqual({
      ok: false,
      reason: expect.stringMatching(/opposite/),
    })
  })

  it('lets you fix one problem while others remain', () => {
    let s = setFacelet(SOLVED_STATE, 19, 'D') // UF = white-yellow: impossible
    s = setFacelet(s, 10, 'L') // UR = white-orange: duplicate of UL
    expect(analyze(s).errors).toHaveLength(2)
    expect(checkPaint(s, 19, 'F').ok).toBe(true) // fixes UF; UR still wrong
    expect(checkPaint(s, 19, 'U').ok).toBe(false) // two whites: impossible piece
  })
})

describe('color limits', () => {
  it('stops a fifth corner from taking a color, and counts what is left', () => {
    let g = blankState(SOLVED_STATE)
    // White on the U sticker of all four top corners.
    for (const f of [0, 2, 6, 8]) g = setFacelet(g, f, 'U')
    const r = checkPaint(g, 29, 'U') // DFR corner's bottom sticker
    expect(r.ok).toBe(false)
    // The bottom corners can't have white anywhere now.
    expect(checkPaint(g, 26, 'U').ok).toBe(false)
    expect(remainingByColor(analyze(g).filled).U).toBe(4)
  })

  it('reports too many corners needing one color in an entered state', () => {
    // Recolor DFR's green to white: now five corners carry white.
    const a = analyze(setFacelet(SOLVED_STATE, 26, 'U'))
    expect(a.errors.map((e) => e.message).join(' ')).toMatch(/white/)
  })
})
