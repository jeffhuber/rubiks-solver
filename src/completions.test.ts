import { describe, expect, it } from 'vitest'
import { FACES, SOLVED_STATE } from './cube'
import {
  CENTER_FACELETS,
  CORNER_SLOTS,
  EDGE_SLOTS,
  UNKNOWN,
  analyze,
  blankState,
  SLOTS,
  checkPaint,
  clearSlot,
  setFacelet,
  suspectSlots,
} from './pieces'
import type { Slot } from './pieces'
import { randomState } from './solver-core'

/** Deterministic PRNG so failures are reproducible. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function permParity(perm: number[]): number {
  const seen = perm.map(() => false)
  let cycles = 0
  for (let i = 0; i < perm.length; i++) {
    if (seen[i]) continue
    cycles++
    for (let j = i; !seen[j]; j = perm[j]) seen[j] = true
  }
  return (perm.length - cycles) % 2
}

/**
 * Reference answer, by brute force: can these stickers be finished into a
 * solvable cube? Written independently of pieces.ts (cycle-count parity,
 * plain enumeration) so it can check the memoized search.
 */
function completable(g: string): boolean {
  const parities = (slots: readonly Slot[]): Set<number> => {
    const n = slots[0].facelets.length
    const home = slots.map((s) => s.facelets.map((f) => SOLVED_STATE[f]))
    const options = slots.map((s) => {
      const out: { piece: number; ori: number }[] = []
      home.forEach((colors, piece) => {
        for (let ori = 0; ori < n; ori++) {
          const fits = s.facelets.every((f, k) => {
            const c = g[f]
            return c === UNKNOWN || colors[(((k - ori) % n) + n) % n] === c
          })
          if (fits) out.push({ piece, ori })
        }
      })
      return out
    })
    const found = new Set<number>()
    const perm: number[] = []
    const used = new Set<number>()
    const walk = (i: number, sum: number) => {
      if (found.size === 2) return
      if (i === slots.length) {
        if (sum % n === 0) found.add(permParity(perm))
        return
      }
      for (const o of options[i]) {
        if (used.has(o.piece)) continue
        used.add(o.piece)
        perm[i] = o.piece
        walk(i + 1, sum + o.ori)
        used.delete(o.piece)
      }
    }
    walk(0, 0)
    return found
  }
  const corners = parities(CORNER_SLOTS)
  const edges = parities(EDGE_SLOTS)
  return [...corners].some((p) => edges.has(p))
}

/** A real cube, damaged a little (twist, flip or swap), then partly blanked. */
function puzzle(next: () => number): string {
  const s = randomState().split('')
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]
  const damage = Math.floor(next() * 4)
  if (damage === 1) {
    const [a, b, c] = pick(CORNER_SLOTS).facelets
    ;[s[a], s[b], s[c]] = [s[b], s[c], s[a]]
  } else if (damage === 2) {
    const [a, b] = pick(EDGE_SLOTS).facelets
    ;[s[a], s[b]] = [s[b], s[a]]
  } else if (damage === 3) {
    const e1 = pick(EDGE_SLOTS).facelets
    const e2 = pick(EDGE_SLOTS).facelets
    if (e1 !== e2) {
      ;[s[e1[0]], s[e2[0]]] = [s[e2[0]], s[e1[0]]]
      ;[s[e1[1]], s[e2[1]]] = [s[e2[1]], s[e1[1]]]
    }
  }
  // Blank a random share of stickers: whole pieces and single stickers both.
  const share = 0.1 + next() * 0.35
  for (let i = 0; i < 54; i++) {
    if (!CENTER_FACELETS.has(i) && next() < share) s[i] = UNKNOWN
  }
  return s.join('')
}

describe('analyze: whether the stickers can still be finished', () => {
  it('flags the dead ends the old size cap let through', () => {
    // Each was accepted one sticker at a time and then refused every
    // further sticker: every piece fits, but the corner twists can't add up.
    for (const g of [
      '?BRUUU?U???UBR??FRB?DLFLF???LL?D?LRF?BLLLDUD???U?BF???',
      '?DBDUB??R?DU?RU??R?R??FL??B??D?DUURUUFRUL??UL?RLFBR???',
      '?DL?UR?L?DD?DR?BF?RU?FF??RR?U??DULLDR??ULR??F?BDFB?F??',
    ]) {
      expect(completable(g)).toBe(false)
      expect(analyze(g).errors.length).toBeGreaterThan(0)
    }
  })

  it('reports an error exactly when no solvable cube fits the stickers', () => {
    const next = rng(2026)
    let dead = 0
    for (let t = 0; t < 250; t++) {
      const g = puzzle(next)
      const expected = completable(g)
      if (!expected) dead++
      expect({ g, ok: analyze(g).errors.length === 0 }).toEqual({ g, ok: expected })
    }
    // Make sure the sample actually exercised both outcomes.
    expect(dead).toBeGreaterThan(20)
    expect(dead).toBeLessThan(230)
  }, 30_000)
})

describe('suspectSlots', () => {
  it('points at the twisted corner on an otherwise solved cube', () => {
    const s = SOLVED_STATE.split('')
    const [a, b, c] = CORNER_SLOTS[0].facelets
    ;[s[a], s[b], s[c]] = [s[b], s[c], s[a]]
    const g = s.join('')
    // Any corner could absorb the twist, so all eight are suspects.
    const suspects = suspectSlots(g)
    expect(suspects).toContain(0)
    for (const slot of suspects) expect(SLOTS[slot].kind).toBe('corner')
  })

  it('offers a way out of each old dead end', () => {
    const g = '?BRUUU?U???UBR??FRB?DLFLF???LL?D?LRF?BLLLDUD???U?BF???'
    const suspects = suspectSlots(g)
    expect(suspects.length).toBeGreaterThan(0)
    for (const slot of suspects) expect(analyze(clearSlot(g, slot)).errors).toEqual([])
  })

  it('is empty for a cube that is fine', () => {
    expect(suspectSlots(blankState(SOLVED_STATE))).toEqual([])
  })
})

describe('painting never gets stuck', () => {
  it('always leaves some sticker paintable until the cube is complete', () => {
    const next = rng(7)
    const shuffle = <T,>(xs: T[]) => {
      for (let i = xs.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        ;[xs[i], xs[j]] = [xs[j], xs[i]]
      }
      return xs
    }
    for (let run = 0; run < 6; run++) {
      let g = blankState(SOLVED_STATE)
      for (;;) {
        const a = analyze(g)
        expect(a.errors).toEqual([])
        if (a.unknownCount === 0) break
        const open = [...Array(54).keys()].filter((i) => a.filled[i] === UNKNOWN)
        let painted = false
        for (const i of shuffle(open)) {
          const c = shuffle([...FACES]).find((color) => checkPaint(g, i, color).ok)
          if (c) {
            g = setFacelet(g, i, c)
            painted = true
            break
          }
        }
        expect({ g, painted }).toEqual({ g, painted: true })
      }
    }
  })
})
