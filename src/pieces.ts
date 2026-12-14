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

function permParity(perm: number[]): number {
  const seen = new Array(perm.length).fill(false)
  let cycles = 0
  for (let i = 0; i < perm.length; i++) {
    if (seen[i]) continue
    cycles++
    for (let j = i; !seen[j]; j = perm[j]) seen[j] = true
  }
  return (perm.length - cycles) % 2
}

/** For a fully assigned cube, the first whole-cube rule it breaks, if any. */
function globalRuleError(assign: Cand[]): string | null {
  let twist = 0
  for (const s of CORNER_IDS) twist += assign[s].ori
  if (twist % 3 !== 0) return TWIST_MESSAGE
  let flip = 0
  for (const s of EDGE_IDS) flip += assign[s].ori
  if (flip % 2 !== 0) return FLIP_MESSAGE
  const cp = permParity(CORNER_IDS.map((s) => assign[s].piece))
  const ep = permParity(EDGE_IDS.map((s) => assign[s].piece - 8))
  if (cp !== ep) return PARITY_MESSAGE
  return null
}

/** Only search exhaustively when the remaining choices are few. */
const EXACT_SEARCH_MAX_PRODUCT = 4096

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
 * When few choices remain, try every completion and keep only candidates
 * that appear in at least one solvable one. This is what catches the
 * permutation-parity rule ("the last two edges can only go one way round").
 * Returns: null = nothing to do / too many choices, 'changed', or an error.
 */
function exactFilter(cands: Cand[][]): PieceError | 'changed' | null {
  const free = SLOTS.map((_, s) => s).filter((s) => cands[s].length > 1)
  let product = 1
  for (const s of free) {
    product *= cands[s].length
    if (product > EXACT_SEARCH_MAX_PRODUCT) return null
  }

  const assign: Cand[] = cands.map((cs) => cs[0])
  const used = new Set<number>()
  for (let s = 0; s < SLOTS.length; s++) if (cands[s].length === 1) used.add(cands[s][0].piece)

  if (free.length === 0) {
    const msg = globalRuleError(assign)
    return msg ? { message: msg, slots: [] } : null
  }

  const ok: Set<number>[] = free.map(() => new Set())
  const picks: number[] = new Array(free.length)
  let any = false
  let firstError: string | null = null
  const walk = (depth: number) => {
    if (depth === free.length) {
      const msg = globalRuleError(assign)
      if (msg) {
        firstError ??= msg
        return
      }
      any = true
      for (let d = 0; d < free.length; d++) ok[d].add(picks[d])
      return
    }
    const s = free[depth]
    cands[s].forEach((c, ci) => {
      if (used.has(c.piece)) return
      used.add(c.piece)
      assign[s] = c
      picks[depth] = ci
      walk(depth + 1)
      used.delete(c.piece)
    })
  }
  walk(0)

  if (!any) {
    return {
      message:
        firstError ??
        "These stickers can't be finished into a solvable cube. Check the most recently entered pieces.",
      slots: [],
    }
  }
  let changed = false
  free.forEach((s, d) => {
    if (ok[d].size < cands[s].length) {
      cands[s] = cands[s].filter((_, ci) => ok[d].has(ci))
      changed = true
    }
  })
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
