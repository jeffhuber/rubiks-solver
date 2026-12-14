/**
 * Piece-level model of the cube, used by the sticker editor.
 *
 * The facelet string treats the cube as 54 independent stickers, but a real
 * cube is 8 corner pieces (3 stickers each), 12 edge pieces (2 stickers each)
 * and 6 fixed centers. This module knows which stickers belong together and
 * what pieces can exist, so the editor can:
 *
 *  - refuse stickers that would create an impossible piece (opposite colors,
 *    the same color twice, a mirror-image corner) or a duplicate piece,
 *  - fill in stickers that are forced by what has been entered so far
 *    (the third sticker of a corner, the last corner's twist, the last
 *    edge's flip, the parity-forced arrangement of the final two pieces),
 *  - explain exactly what is wrong with an imported state.
 *
 * Unknown stickers are written as '?'. Colors are the face letters used
 * everywhere else (U = white, R = red, ...); which color belongs to which
 * face is taken from the six centers, so any orientation works.
 */
import { CENTER_INDICES, FACES } from './cube'
import type { Face } from './cube'

export const UNKNOWN = '?'

export type PieceKind = 'corner' | 'edge'

export type Slot = {
  kind: PieceKind
  /** Kociemba slot name, e.g. 'URF' or 'UF'. */
  name: string
  /** Facelet indices. Corners are listed clockwise starting from the U/D
   * sticker; edges start from the U/D sticker (F/B for middle-layer edges).
   * This is the standard Kociemba ordering, which makes the orientation
   * rules below a plain sum. */
  facelets: readonly number[]
}

export const CORNER_SLOTS: readonly Slot[] = [
  { kind: 'corner', name: 'URF', facelets: [8, 9, 20] },
  { kind: 'corner', name: 'UFL', facelets: [6, 18, 38] },
  { kind: 'corner', name: 'ULB', facelets: [0, 36, 47] },
  { kind: 'corner', name: 'UBR', facelets: [2, 45, 11] },
  { kind: 'corner', name: 'DFR', facelets: [29, 26, 15] },
  { kind: 'corner', name: 'DLF', facelets: [27, 44, 24] },
  { kind: 'corner', name: 'DBL', facelets: [33, 53, 42] },
  { kind: 'corner', name: 'DRB', facelets: [35, 17, 51] },
]

export const EDGE_SLOTS: readonly Slot[] = [
  { kind: 'edge', name: 'UR', facelets: [5, 10] },
  { kind: 'edge', name: 'UF', facelets: [7, 19] },
  { kind: 'edge', name: 'UL', facelets: [3, 37] },
  { kind: 'edge', name: 'UB', facelets: [1, 46] },
  { kind: 'edge', name: 'DR', facelets: [32, 16] },
  { kind: 'edge', name: 'DF', facelets: [28, 25] },
  { kind: 'edge', name: 'DL', facelets: [30, 43] },
  { kind: 'edge', name: 'DB', facelets: [34, 52] },
  { kind: 'edge', name: 'FR', facelets: [23, 12] },
  { kind: 'edge', name: 'FL', facelets: [21, 41] },
  { kind: 'edge', name: 'BL', facelets: [50, 39] },
  { kind: 'edge', name: 'BR', facelets: [48, 14] },
]

/** All 20 movable slots: corners at 0..7, edges at 8..19. A piece is
 * identified by the index of its home slot, so pieces share this numbering. */
export const SLOTS: readonly Slot[] = [...CORNER_SLOTS, ...EDGE_SLOTS]

const CORNER_IDS = [0, 1, 2, 3, 4, 5, 6, 7]
const EDGE_IDS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
const IDS_OF: Record<PieceKind, number[]> = { corner: CORNER_IDS, edge: EDGE_IDS }

/** facelet index -> slot index (centers map to -1). */
export const SLOT_OF_FACELET: readonly number[] = (() => {
  const out = new Array<number>(54).fill(-1)
  SLOTS.forEach((s, si) => s.facelets.forEach((f) => (out[f] = si)))
  return out
})()

export const CENTER_FACELETS: ReadonlySet<number> = new Set(Object.values(CENTER_INDICES))

/** Human color names for each sticker letter (as drawn by FACE_COLORS). */
export const COLOR_NAMES: Readonly<Record<string, string>> = {
  U: 'white',
  R: 'red',
  F: 'green',
  D: 'yellow',
  L: 'orange',
  B: 'blue',
}

const OPPOSITE_FACE: Record<Face, Face> = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' }

function faceOfFacelet(i: number): Face {
  return FACES[Math.floor(i / 9)]
}

/** Replace one facelet (any character, including UNKNOWN). */
export function setFacelet(state: string, index: number, value: string): string {
  return state.slice(0, index) + value + state.slice(index + 1)
}

/** Every non-center sticker unknown; centers kept. */
export function blankState(state: string): string {
  let out = ''
  for (let i = 0; i < 54; i++) out += CENTER_FACELETS.has(i) ? state[i] : UNKNOWN
  return out
}

/** 54 chars of URFDLB or '?', with six distinct known centers. */
export function isWellFormed(state: string): boolean {
  if (state.length !== 54) return false
  if (!/^[URFDLB?]+$/.test(state)) return false
  const centers = FACES.map((f) => state[CENTER_INDICES[f]])
  return !centers.includes(UNKNOWN) && new Set(centers).size === 6
}

// ---------------------------------------------------------------------------
// Analysis

export type Cand = { piece: number; ori: number }

export type PieceError = {
  message: string
  /** Slot indices the problem is about; empty for whole-cube problems
   * (twist / flip / parity) that can't be pinned to one piece. */
  slots: number[]
}

export type Analysis = {
  /** Given stickers plus every sticker that is forced; '?' where unknown. */
  filled: string
  /** Facelets that were filled in by deduction rather than entered. */
  auto: ReadonlySet<number>
  errors: PieceError[]
  /** Facelets belonging to a slot that has an error. */
  errorFacelets: ReadonlySet<number>
  /** Number of '?' left in `filled`. */
  unknownCount: number
  /** Fully known and free of errors -- ready to hand to the solver. */
  complete: boolean
  /** Per slot: the pieces/orientations still possible there. After an
   * error these are only the slot's own (local) matches. */
  slotCands: Cand[][]
}

type Ctx = {
  /** pieceColors[piece][k]: color of the piece's k-th sticker in home position. */
  pieceColors: string[][]
  opposite: Record<string, string>
}

function makeCtx(state: string): Ctx {
  const centerColor = {} as Record<Face, string>
  for (const f of FACES) centerColor[f] = state[CENTER_INDICES[f]]
  const opposite: Record<string, string> = {}
  for (const f of FACES) opposite[centerColor[f]] = centerColor[OPPOSITE_FACE[f]]
  const pieceColors = SLOTS.map((s) => s.facelets.map((f) => centerColor[faceOfFacelet(f)]))
  return { pieceColors, opposite }
}

function colorAt(ctx: Ctx, c: Cand, k: number): string {
  const colors = ctx.pieceColors[c.piece]
  const n = colors.length
  return colors[(((k - c.ori) % n) + n) % n]
}

export function pieceName(state: string, piece: number): string {
  const ctx = makeCtx(state)
  return pieceNameCtx(ctx, piece)
}

function pieceNameCtx(ctx: Ctx, piece: number): string {
  return `${ctx.pieceColors[piece].map((c) => COLOR_NAMES[c]).join('-')} ${SLOTS[piece].kind}`
}

function localCands(ctx: Ctx, slot: number, known: (string | null)[]): Cand[] {
  const kind = SLOTS[slot].kind
  const n = kind === 'corner' ? 3 : 2
  const out: Cand[] = []
  for (const piece of IDS_OF[kind]) {
    for (let ori = 0; ori < n; ori++) {
      const c = { piece, ori }
      if (known.every((col, k) => col === null || colorAt(ctx, c, k) === col)) out.push(c)
    }
  }
  return out
}

function explainLocal(ctx: Ctx, kind: PieceKind, known: (string | null)[]): string {
  const cs = known.filter((c): c is string => c !== null)
  const names = cs.map((c) => COLOR_NAMES[c])
  for (let a = 0; a < cs.length; a++) {
    for (let b = a + 1; b < cs.length; b++) {
      if (cs[a] === cs[b]) return `A ${kind} can't have two ${names[a]} stickers.`
      if (ctx.opposite[cs[a]] === cs[b]) {
        return `${cap(names[a])} and ${names[b]} are opposite colors, so no ${kind} has both.`
      }
    }
  }
  if (kind === 'corner' && cs.length === 3) {
    return `No corner has ${names[0]}, ${names[1]} and ${names[2]} in this clockwise order. It would be a mirror image of a real corner; two of its stickers are probably swapped.`
  }
  return `No ${kind} has these colors.`
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function distinctPieces(cs: Cand[]): Set<number> {
  return new Set(cs.map((c) => c.piece))
}

function distinctOris(cs: Cand[]): Set<number> {
  return new Set(cs.map((c) => c.ori))
}

const TWIST_MESSAGE =
  'One corner is twisted in place: the corner stickers are all real pieces, but their twists don\'t add up. Look for a corner whose three stickers are rotated one step.'
const FLIP_MESSAGE =
  'One edge is flipped in place: every edge is a real piece, but one has its two stickers the wrong way round.'
const PARITY_MESSAGE =
  'Two pieces are swapped with each other, which can\'t happen on a real cube. Usually two edges (or two corners) were entered in each other\'s places.'

/**
 * Narrow candidates using piece uniqueness and the orientation rules.
 * Mutates `cands`. Returns an error, or null when consistent so far.
 */
function propagate(ctx: Ctx, cands: Cand[][], local: Cand[][]): PieceError | null {
  for (let guard = 0; guard < 200; guard++) {
    let changed = false

    for (const kind of ['corner', 'edge'] as const) {
      const ids = IDS_OF[kind]

      // A slot whose piece is known takes that piece away from every other slot.
      for (const s of ids) {
        const ps = distinctPieces(cands[s])
        if (ps.size !== 1) continue
        const [p] = ps
        for (const t of ids) {
          if (t === s) continue
          const before = cands[t].length
          cands[t] = cands[t].filter((c) => c.piece !== p)
          if (cands[t].length === before) continue
          changed = true
          if (cands[t].length === 0) {
            const names = [...distinctPieces(local[t])].map((q) => pieceNameCtx(ctx, q))
            const message =
              names.length === 1
                ? `The ${names[0]} is already on the cube.`
                : `Every ${kind} with these colors is already on the cube.`
            return { message, slots: [t] }
          }
        }
      }

      // Only 4 corners (and 4 edges) carry any given color. If 4 slots are
      // already certain to hold a piece with that color, no other slot can.
      for (const color of new Set(ctx.pieceColors.flat())) {
        const holders = ids.filter(
          (s) => cands[s].length > 0 && cands[s].every((c) => ctx.pieceColors[c.piece].includes(color)),
        )
        if (holders.length > 4) {
          const name = COLOR_NAMES[color]
          return {
            message: `There are only 4 ${kind}s with ${name}, but ${holders.length} ${kind}s here already need ${name}.`,
            slots: holders,
          }
        }
        if (holders.length === 4) {
          for (const t of ids) {
            if (holders.includes(t)) continue
            const before = cands[t].length
            cands[t] = cands[t].filter((c) => !ctx.pieceColors[c.piece].includes(color))
            if (cands[t].length === before) continue
            changed = true
            if (cands[t].length === 0) {
              return {
                message: `All 4 ${kind}s with ${COLOR_NAMES[color]} are already placed, so this ${kind} can't have it.`,
                slots: [t],
              }
            }
          }
        }
      }

      // A piece that fits only one slot must go there.
      for (const p of ids) {
        const where = ids.filter((s) => cands[s].some((c) => c.piece === p))
        if (where.length === 0) {
          return {
            message: `There's no place left for the ${pieceNameCtx(ctx, p)}; another piece is probably entered twice.`,
            slots: [],
          }
        }
        if (where.length === 1) {
          const s = where[0]
          if (cands[s].some((c) => c.piece !== p)) {
            cands[s] = cands[s].filter((c) => c.piece === p)
            changed = true
          }
        }
      }

      // Orientations sum to 0 (mod 3 for corners, mod 2 for edges): with
      // all but one known, the last is forced.
      const n = kind === 'corner' ? 3 : 2
      const open = ids.filter((s) => distinctOris(cands[s]).size > 1)
      if (open.length <= 1) {
        let sum = 0
        for (const s of ids) if (!open.includes(s)) sum += cands[s][0].ori
        if (open.length === 0) {
          if (sum % n !== 0) {
            return { message: kind === 'corner' ? TWIST_MESSAGE : FLIP_MESSAGE, slots: [] }
          }
        } else {
          const s = open[0]
          const need = (n - (sum % n)) % n
          const before = cands[s].length
          cands[s] = cands[s].filter((c) => c.ori === need)
          if (cands[s].length !== before) changed = true
          if (cands[s].length === 0) {
            return { message: kind === 'corner' ? TWIST_MESSAGE : FLIP_MESSAGE, slots: [s] }
          }
        }
      }
    }

    if (!changed) return null
  }
  return null
}

/**
 * Lowest bits of a mask, below `bit`.
 */
function below(mask: number, bit: number): number {
  return mask & ((1 << bit) - 1)
}

function popParity(x: number): number {
  let p = 0
  while (x) {
    x &= x - 1
    p ^= 1
  }
  return p
}

/**
 * A memo table reused across searches. Clearing a fresh table on every
 * call cost more than the search itself, so entries are stamped with a
 * generation instead and a new search just bumps it.
 */
const memoTables = [0, 1].map(() => ({ stamps: new Uint32Array(0), values: new Uint8Array(0), gen: 0 }))

/** `which`: 0 for corners, 1 for edges, so the two searches can't evict each other. */
function memoBuffer(which: number, size: number) {
  const t = memoTables[which]
  if (t.stamps.length < size) {
    t.stamps = new Uint32Array(size)
    t.values = new Uint8Array(size)
    t.gen = 0
  }
  if (++t.gen === 0xffffffff) {
    t.stamps.fill(0)
    t.gen = 1
  }
  const { gen, stamps, values } = t
  return {
    has: (k: number) => stamps[k] === gen,
    get: (k: number) => values[k],
    set: (k: number, v: number) => {
      stamps[k] = gen
      values[k] = v
    },
  }
}

/**
 * How many states the narrowing pass may visit. Narrowing only feeds
 * auto-fill (the parity-forced last pieces, a twist forced by the others),
 * which only matters once the cube is nearly done and the state space is
 * small; on an open cube, walking every state cost ~5ms per check, and the
 * brush runs one check per open sticker.
 */
const NARROW_MAX_STATES = 1500

type KindSearch = {
  /** Bit p set: some legal completion of this kind has permutation parity p. */
  finals: number
  /** Why there is no legal completion, when `finals` is 0. */
  failure: string
  /** For each free slot, the candidates used by a completion whose parity
   * is in `allowed`; empty when the cube is too open to narrow cheaply. */
  usable: (allowed: number) => { slot: number; ok: Set<number> }[]
}

/**
 * Every way to finish one kind of piece (corners or edges), searched exactly.
 *
 * Whether the rest can be finished depends only on which pieces are used,
 * the orientation sum so far and the permutation parity so far, so those
 * three are memoized: at most 13 x 4096 x 3 x 2 states, where the plain
 * search it replaces had to give up on anything but a nearly finished cube.
 * That giving up is what let a doomed sticker through: every piece looked
 * fine, but the corner twists could no longer add up, and from then on every
 * sticker was refused with nothing on screen saying why.
 *
 * Parity is tracked by inversions: placing piece p in slot s flips it once
 * for every placed slot below s and every placed piece below p (mod 2, an
 * inversion is exactly one of the two), which needs only the two masks.
 */
function searchKind(ids: readonly number[], cands: Cand[][], n: number): KindSearch {
  const base = ids[0]
  const size = ids.length
  const fixed = ids.filter((s) => cands[s].length === 1)
  const free = ids.filter((s) => cands[s].length > 1)

  let slotMask = 0
  let mask0 = 0
  let sum0 = 0
  let par0 = 0
  for (const s of fixed) {
    const { piece, ori } = cands[s][0]
    const ls = s - base
    const lp = piece - base
    par0 ^= popParity(below(slotMask, ls)) ^ popParity(below(mask0, lp))
    slotMask |= 1 << ls
    mask0 |= 1 << lp
    sum0 = (sum0 + ori) % n
  }
  // Slots already placed when the d-th free slot is filled.
  const slotsAt: number[] = [slotMask]
  for (const s of free) slotsAt.push(slotsAt[slotsAt.length - 1] | (1 << (s - base)))

  // The depth is implied by the mask (one piece per step), so it is not
  // part of the key. Two modes: with and without the orientation rule.
  const key = (mode: number, mask: number, sum: number, par: number) =>
    (((mode << size) + mask) * n + sum) * 2 + par
  const memo = memoBuffer(n === 3 ? 0 : 1, 2 * (1 << size) * n * 2)

  function step(d: number, mask: number, c: Cand) {
    const lp = c.piece - base
    const flip = popParity(below(slotsAt[d], free[d] - base)) ^ popParity(below(mask, lp))
    return { mask: mask | (1 << lp), flip }
  }

  /** Bitmask of final parities reachable from here by a legal completion. */
  function finish(d: number, mask: number, sum: number, par: number, checkSum: boolean): number {
    if (d === free.length) return !checkSum || sum === 0 ? 1 << par : 0
    const k = key(checkSum ? 0 : 1, mask, checkSum ? sum : 0, par)
    if (memo.has(k)) return memo.get(k)
    let out = 0
    for (const c of cands[free[d]]) {
      if (mask & (1 << (c.piece - base))) continue
      const nx = step(d, mask, c)
      out |= finish(d + 1, nx.mask, (sum + c.ori) % n, par ^ nx.flip, checkSum)
      if (out === 3) break
    }
    memo.set(k, out)
    return out
  }

  const finals = finish(0, mask0, sum0, par0, true)
  let failure = ''
  if (finals === 0) {
    // Pieces fit but orientations can't add up, or they don't even fit.
    const fits = n > 1 && finish(0, mask0, sum0, par0, false) !== 0
    failure = fits
      ? n === 3
        ? TWIST_MESSAGE
        : FLIP_MESSAGE
      : "These stickers can't be finished into a solvable cube. Check the most recently entered pieces."
  }

  function usable(allowed: number) {
    const ok = free.map(() => new Set<number>())
    // Once every candidate from depth d on is known to be usable, nothing
    // below d can add anything; on an open cube that happens within a few
    // paths, which is what keeps this pass cheap.
    const full = (d: number) => ok[d].size === cands[free[d]].length
    const doneFrom = (d: number) => {
      for (let i = d; i < free.length; i++) if (!full(i)) return false
      return true
    }
    const seen = new Set<number>()
    let gaveUp = false
    const walk = (d: number, mask: number, sum: number, par: number) => {
      if (gaveUp || d === free.length || doneFrom(d)) return
      const k = key(0, mask, sum, par)
      if (seen.has(k)) return
      seen.add(k)
      if (seen.size > NARROW_MAX_STATES) {
        gaveUp = true
        return
      }
      const cs = cands[free[d]]
      for (let ci = 0; ci < cs.length; ci++) {
        const c = cs[ci]
        if (mask & (1 << (c.piece - base))) continue
        const nx = step(d, mask, c)
        const nsum = (sum + c.ori) % n
        const npar = par ^ nx.flip
        if ((finish(d + 1, nx.mask, nsum, npar, true) & allowed) === 0) continue
        ok[d].add(ci)
        walk(d + 1, nx.mask, nsum, npar)
        if (gaveUp || doneFrom(d)) return
      }
    }
    walk(0, mask0, sum0, par0)
    // Too open to narrow cheaply: narrow nothing. That only skips some
    // auto-fill; whether the cube can still be finished is `finals`,
    // which is always exact.
    if (gaveUp) return []
    return free.map((slot, d) => ({ slot, ok: ok[d] }))
  }

  return { finals, failure, usable }
}

/**
 * Keep only candidates that appear in at least one solvable completion.
 * Corners and edges are searched separately: twist only involves corners,
 * flip only edges, and the one rule linking them is that their permutation
 * parities match. This is what catches a twisted corner, a flipped edge or
 * a two-piece swap as soon as the sticker that forces it is entered.
 * Returns: null = nothing to narrow, 'changed', or an error.
 */
function exactFilter(cands: Cand[][]): PieceError | 'changed' | null {
  const corners = searchKind(CORNER_IDS, cands, 3)
  if (corners.finals === 0) return { message: corners.failure, slots: [] }
  const edges = searchKind(EDGE_IDS, cands, 2)
  if (edges.finals === 0) return { message: edges.failure, slots: [] }
  const allowed = corners.finals & edges.finals
  if (allowed === 0) return { message: PARITY_MESSAGE, slots: [] }

  let changed = false
  for (const { slot, ok } of [...corners.usable(allowed), ...edges.usable(allowed)]) {
    if (ok.size < cands[slot].length) {
      cands[slot] = cands[slot].filter((_, ci) => ok.has(ci))
      changed = true
    }
  }
  return changed ? 'changed' : null
}

function result(
  givens: string,
  filled: string,
  errors: PieceError[],
  slotCands: Cand[][] = SLOTS.map(() => []),
): Analysis {
  const auto = new Set<number>()
  let unknownCount = 0
  for (let i = 0; i < 54; i++) {
    if (filled[i] === UNKNOWN) unknownCount++
    else if (givens[i] === UNKNOWN) auto.add(i)
  }
  const errorFacelets = new Set<number>()
  for (const e of errors) for (const s of e.slots) for (const f of SLOTS[s].facelets) errorFacelets.add(f)
  return {
    filled,
    auto,
    errors,
    errorFacelets,
    unknownCount,
    complete: unknownCount === 0 && errors.length === 0,
    slotCands,
  }
}

/** Analyze a (possibly partial) sticker state. */
export function analyze(givens: string): Analysis {
  if (!isWellFormed(givens)) {
    return result(givens, givens, [
      { message: 'The cube needs 54 stickers with six different center colors.', slots: [] },
    ])
  }
  const ctx = makeCtx(givens)

  // 1. Each slot on its own: which pieces/orientations match its stickers?
  const errors: PieceError[] = []
  const local: Cand[][] = SLOTS.map((slot, s) => {
    const known = slot.facelets.map((f) => (givens[f] === UNKNOWN ? null : givens[f]))
    const cs = localCands(ctx, s, known)
    if (cs.length === 0) errors.push({ message: explainLocal(ctx, slot.kind, known), slots: [s] })
    return cs
  })

  // 2. The same piece fully entered in two places.
  const fullyGiven = new Map<number, number[]>()
  SLOTS.forEach((slot, s) => {
    if (local[s].length !== 1) return
    if (slot.facelets.some((f) => givens[f] === UNKNOWN)) return
    const p = local[s][0].piece
    fullyGiven.set(p, [...(fullyGiven.get(p) ?? []), s])
  })
  for (const [p, slots] of fullyGiven) {
    if (slots.length > 1) {
      errors.push({ message: `The ${pieceNameCtx(ctx, p)} appears ${slots.length} times.`, slots })
    }
  }

  // Wait for local problems to be fixed before deducing anything else from
  // them; otherwise the auto-fill would build on a mistake.
  if (errors.length > 0) return result(givens, givens, errors, local)

  // 3. Deduce: uniqueness + orientation rules, then exact search when small.
  const cands = local.map((cs) => cs.slice())
  for (let round = 0; round < 50; round++) {
    const err = propagate(ctx, cands, local)
    if (err) return result(givens, givens, [err], local)
    const exact = exactFilter(cands)
    if (exact === null) break
    if (exact !== 'changed') return result(givens, givens, [exact], local)
  }

  // 4. Write out every sticker on which all remaining candidates agree.
  const chars = givens.split('')
  SLOTS.forEach((slot, s) => {
    slot.facelets.forEach((f, k) => {
      const colors = new Set(cands[s].map((c) => colorAt(ctx, c, k)))
      if (colors.size === 1) chars[f] = [...colors][0]
    })
  })
  return result(givens, chars.join(''), [], cands)
}

export type PaintCheck = { ok: true } | { ok: false; reason: string }

/**
 * May `color` (a sticker letter, or UNKNOWN to clear) be put at `index`?
 *
 * - Filling in an unknown sticker is strict: refused if it would create any
 *   new problem, so a cube entered from scratch can never become unsolvable.
 * - Changing a sticker that was already entered is a correction: refused
 *   only if it makes that sticker's own piece impossible. Knock-on problems
 *   (the piece now appears twice, a twist/flip/swap error) are allowed and
 *   shown, because fixing a wrong cube often takes several steps.
 */
export function checkPaint(givens: string, index: number, color: string): PaintCheck {
  if (CENTER_FACELETS.has(index)) {
    return { ok: false, reason: 'Centers are fixed: white on top, green in front.' }
  }
  if (color === UNKNOWN || givens[index] === color) return { ok: true }
  const next = setFacelet(givens, index, color)
  const slot = SLOT_OF_FACELET[index]

  if (givens[index] !== UNKNOWN) {
    const own = pieceProblem(next, slot)
    return own ? { ok: false, reason: own } : { ok: true }
  }

  const after = analyze(next)
  if (after.errors.length === 0) return { ok: true }
  const own = after.errors.find((e) => e.slots.includes(slot))
  if (own) return { ok: false, reason: own.message }
  // Problems elsewhere that were already there aren't this sticker's fault.
  if (analyze(givens).errors.length === 0) return { ok: false, reason: after.errors[0].message }
  return { ok: true }
}

/** Why the stickers in `slot` can't form any real piece, or null if they can. */
export function pieceProblem(state: string, slot: number): string | null {
  if (!isWellFormed(state)) return null
  const ctx = makeCtx(state)
  const known = SLOTS[slot].facelets.map((f) => (state[f] === UNKNOWN ? null : state[f]))
  return localCands(ctx, slot, known).length ? null : explainLocal(ctx, SLOTS[slot].kind, known)
}

// ---------------------------------------------------------------------------
// Whole-piece editing (radial menu, piece pool, drag to swap)

export type SlotOption = Cand & {
  /** The color each of the slot's facelets would get, in slot order. */
  colors: string[]
}

const FACE_WORDS: Record<string, string> = {
  U: 'top',
  D: 'bottom',
  F: 'front',
  B: 'back',
  L: 'left',
  R: 'right',
}

/** e.g. 'top-right-front corner'. */
export function slotLabel(slot: number): string {
  const s = SLOTS[slot]
  return `${[...s.name].map((c) => FACE_WORDS[c]).join('-')} ${s.kind}`
}

/** Home colors of a piece (U/D color first), for drawing it in the pool. */
export function pieceColors(state: string, piece: number): string[] {
  return makeCtx(state).pieceColors[piece].slice()
}

export function clearSlot(state: string, slot: number): string {
  let out = state
  for (const f of SLOTS[slot].facelets) out = setFacelet(out, f, UNKNOWN)
  return out
}

export function setSlot(state: string, slot: number, colors: readonly string[]): string {
  let out = state
  SLOTS[slot].facelets.forEach((f, k) => (out = setFacelet(out, f, colors[k])))
  return out
}

/**
 * Every piece (with orientation) that could go in `slot`, ignoring what is
 * entered there now. When the rest of the cube is consistent, only options
 * that keep it solvable are returned.
 */
export function slotChoices(givens: string, slot: number): SlotOption[] {
  if (!isWellFormed(givens)) return []
  const blanked = clearSlot(givens, slot)
  const a = analyze(blanked)
  const ctx = makeCtx(givens)
  const opts = a.slotCands[slot].map((c) => ({
    ...c,
    colors: SLOTS[slot].facelets.map((_, k) => colorAt(ctx, c, k)),
  }))
  if (a.errors.length > 0) return opts
  return opts.filter((o) => analyze(setSlot(blanked, slot, o.colors)).errors.length === 0)
}

/** Stickers of each color still to be placed (8 per color besides its center). */
export function remainingByColor(filled: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const f of FACES) out[filled[CENTER_INDICES[f]]] = 8
  for (let i = 0; i < 54; i++) {
    if (CENTER_FACELETS.has(i) || filled[i] === UNKNOWN) continue
    if (out[filled[i]] !== undefined) out[filled[i]]--
  }
  return out
}

/**
 * For a whole-cube problem (twist, flip, swap) that no single piece owns:
 * the entered pieces whose clearing alone would make the cube solvable
 * again. One of them is almost always the mistake, so they are what to
 * highlight. Empty if the cube has no such problem, or no one piece fixes it.
 */
export function suspectSlots(givens: string): number[] {
  const a = analyze(givens)
  if (a.errors.length === 0 || a.errors.some((e) => e.slots.length > 0)) return []
  const out: number[] = []
  SLOTS.forEach((slot, s) => {
    if (slot.facelets.every((f) => givens[f] === UNKNOWN)) return
    if (analyze(clearSlot(givens, s)).errors.length === 0) out.push(s)
  })
  return out
}
