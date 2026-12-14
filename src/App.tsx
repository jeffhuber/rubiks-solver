import { useEffect, useMemo, useRef, useState } from 'react'
import { Cube3D } from './Cube3D'
import type { ViewCommand } from './Cube3D'
import { CubeNet } from './CubeNet'
import { FACE_COLORS, FACES, SOLVED_STATE } from './cube'
import type { Face } from './cube'
import { describeMove, parseMove, stickerIndicesForFace } from './moves'
import {
  ArrowIcon,
  ClearIcon,
  GridIcon,
  GuideIcon,
  HomeIcon,
  ShareIcon,
  ShuffleIcon,
  UndoIcon,
} from './icons'
import { PieceIcon } from './PieceIcon'
import { RadialMenu } from './RadialMenu'
import type { RadialItem } from './RadialMenu'
import {
  CENTER_FACELETS,
  COLOR_NAMES,
  SLOTS,
  UNKNOWN,
  analyze,
  blankState,
  checkPaint,
  clearSlot,
  remainingByColor,
  setFacelet,
  setSlot,
  suspectSlots,
} from './pieces'
import { decodeStateFromHash, shareUrl } from './share'
import {
  applyMoves,
  initSolver,
  isSolverReady,
  randomState,
  solve,
  solveTight,
  terminateSolver,
} from './solver'
import {
  applyColor,
  buildMenu,
  colorsFromClicked,
  knownPieceCount,
  nextGuidedTarget,
  nextUnknown,
} from './stickerMenu'
import type { MenuModel, MenuTarget } from './stickerMenu'
import './App.css'

type SolverStatus = 'initializing' | 'ready'
type SolveError = { message: string }
type PlaySpeed = 'slow' | 'normal' | 'fast'
type SolveMode = 'fast' | 'tight'
type TightInfo = { baseline: number; current: number }
type MenuState = MenuTarget & { viaKeyboard?: boolean }

const SPEED_MS: Record<PlaySpeed, number> = {
  slow: 1500,
  normal: 700,
  fast: 300,
}

/** Soft deadline in the worker — between calls, stop trying to tighten further. */
const TIGHT_DEADLINE_MS = 6000
/** Hard deadline on the main thread. If a single cubejs.solve() call blows
 * through the soft deadline, the worker is terminated and we fall back to
 * the latest progress result. The worker is then re-initialised in the
 * background (~3s) so the next solve isn't penalised. */
const TIGHT_HARD_TIMEOUT_MS = 9000

/** Every sticker unknown except the centers (white up, green front). */
const BLANK_STATE = blankState(SOLVED_STATE)

const TOTAL_PIECES = SLOTS.length
const HISTORY_LIMIT = 200

/** Keyboard shortcuts for the brush. */
const BRUSH_KEYS: Record<string, string> = {
  w: 'U',
  r: 'R',
  g: 'F',
  y: 'D',
  o: 'L',
  b: 'B',
  e: UNKNOWN,
}

const EMPTY_SET: ReadonlySet<number> = new Set()

const LS_MOVES_SAVED = 'rubiks-solver:moves-saved'
const LS_TIGHT_COUNT = 'rubiks-solver:tight-count'

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function readNumber(key: string): number {
  const raw = typeof window !== 'undefined' ? localStorage.getItem(key) : null
  const n = raw ? parseInt(raw, 10) : 0
  return Number.isFinite(n) ? n : 0
}

function readInitialState(): string {
  if (typeof window === 'undefined') return BLANK_STATE
  return decodeStateFromHash(window.location.hash) ?? BLANK_STATE
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

/** Arrow keys turn the view while editing (they step the solution later). */
const VIEW_KEYS: Record<string, ViewCommand['kind']> = {
  ArrowLeft: 'right',
  ArrowRight: 'left',
  ArrowUp: 'up',
  ArrowDown: 'down',
}

function App() {
  // `givens` is what the user entered, with '?' for unknown stickers.
  // `state` adds every sticker the piece rules force; it's what's drawn
  // and, once complete, what's solved.
  const [givens, setGivens] = useState(readInitialState)
  const analysis = useMemo(() => analyze(givens), [givens])
  const state = analysis.filled
  const [history, setHistory] = useState<string[]>([])
  const [paint, setPaint] = useState<string>('U')
  const [editHint, setEditHint] = useState<string | null>(null)
  /** Radial menu, used by guided entry. */
  const [menu, setMenu] = useState<MenuState | null>(null)
  /** Givens to show instead of the real ones while hovering a menu option. */
  const [preview, setPreview] = useState<string | null>(null)
  /** Sticker under the pointer, in the net or on the 3D cube. */
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [showNet, setShowNet] = useState(false)
  const [viewCommand, setViewCommand] = useState<ViewCommand | null>(null)
  function turnView(kind: ViewCommand['kind']) {
    setViewCommand((c) => ({ kind, n: (c?.n ?? 0) + 1 }))
  }
  const [solverStatus, setSolverStatus] = useState<SolverStatus>(
    isSolverReady() ? 'ready' : 'initializing',
  )
  const [moves, setMoves] = useState<string[] | null>(null)
  const [solveMode, setSolveMode] = useState<SolveMode | null>(null)
  const [tightInfo, setTightInfo] = useState<TightInfo | null>(null)
  const [solveBusy, setSolveBusy] = useState<SolveMode | null>(null)
  const [solveError, setSolveError] = useState<SolveError | null>(null)
  const [stepIndex, setStepIndex] = useState(0)
  const [autoPlay, setAutoPlay] = useState(false)
  const [playSpeed, setPlaySpeed] = useState<PlaySpeed>('normal')
  const [shareFeedback, setShareFeedback] = useState<string | null>(null)
  const [savedTotals, setSavedTotals] = useState({
    movesSaved: readNumber(LS_MOVES_SAVED),
    tightCount: readNumber(LS_TIGHT_COUNT),
  })

  useEffect(() => {
    initSolver().then(() => setSolverStatus('ready'))
  }, [])

  // stateRef tracks the latest committed state so async solve handlers can
  // detect whether the cube changed during their await window and discard
  // stale results.
  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  }, [state])
  const solveBusyRef = useRef<SolveMode | null>(null)
  useEffect(() => {
    solveBusyRef.current = solveBusy
  }, [solveBusy])

  function setStateAndClearMoves(next: string, record = true) {
    // If a solve is in flight when the cube state changes, terminate the
    // worker so its result doesn't arrive later and overwrite the new state
    // with stale moves. The worker re-spawns + re-inits on the next solve.
    if (solveBusyRef.current) {
      terminateSolver()
      setSolveBusy(null)
      setTightInfo(null)
      setSolverStatus('initializing')
      initSolver().then(() => setSolverStatus('ready'))
    }
    if (record && next !== givens) {
      setHistory((h) => [...h.slice(-(HISTORY_LIMIT - 1)), givens])
    }
    setGivens(next)
    setEditHint(null)
    setMoves(null)
    setSolveMode(null)
    setTightInfo(null)
    setSolveError(null)
    setStepIndex(0)
    setAutoPlay(false)
  }

  /** Replace the whole cube (clear, scramble). */
  function replaceCube(next: string) {
    setMenu(null)
    setPreview(null)
    setStateAndClearMoves(next)
  }

  function undo() {
    if (history.length === 0) return
    setMenu(null)
    setPreview(null)
    setHistory((h) => h.slice(0, -1))
    setStateAndClearMoves(history[history.length - 1], false)
  }

  const editable = !moves && !solveBusy

  // Keep the URL in sync so a reload (or copying the address bar) keeps
  // the cube as entered.
  useEffect(() => {
    const hash = givens === BLANK_STATE ? '' : `#state=${givens}`
    if (window.location.hash !== hash) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search + hash,
      )
    }
  }, [givens])

  // Editing shortcuts: W R G Y O B pick the brush color, E the eraser,
  // Cmd/Ctrl+Z undoes. (While the guided menu is open it has its own keys.)
  const undoRef = useRef(undo)
  useEffect(() => {
    undoRef.current = undo
  })
  useEffect(() => {
    if (!editable || menu) return
    function onKey(e: KeyboardEvent) {
      if (isTyping(e.target)) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault()
        undoRef.current()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const view = VIEW_KEYS[e.key]
      if (view) {
        e.preventDefault()
        setViewCommand((c) => ({ kind: view, n: (c?.n ?? 0) + 1 }))
        return
      }
      const next = BRUSH_KEYS[e.key.toLowerCase()]
      if (next !== undefined) setPaint(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editable, menu])

  // Keyboard nav through the solution.
  useEffect(() => {
    if (!moves) return
    function onKey(e: KeyboardEvent) {
      if (isTyping(e.target)) return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        setAutoPlay(false)
        setStepIndex((i) => Math.min(moves!.length, i + 1))
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setAutoPlay(false)
        setStepIndex((i) => Math.max(0, i - 1))
      } else if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault()
        setAutoPlay((p) => !p)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [moves])

  // Auto-play tick.
  useEffect(() => {
    if (!autoPlay || !moves) return
    if (stepIndex >= moves.length) {
      setAutoPlay(false)
      return
    }
    const id = window.setTimeout(() => {
      setStepIndex((i) => Math.min(moves.length, i + 1))
    }, SPEED_MS[playSpeed])
    return () => window.clearTimeout(id)
  }, [autoPlay, stepIndex, moves, playSpeed])

  const canSolve = analysis.complete && solverStatus === 'ready' && !solveBusy
  const solveBlockedReason = analysis.errors.length
    ? analysis.errors[0].message
    : analysis.unknownCount > 0
      ? `${analysis.unknownCount} sticker${analysis.unknownCount === 1 ? '' : 's'} still unknown`
      : null

  const displayState = moves ? applyMoves(state, moves.slice(0, stepIndex)) : state
  const upcomingMove =
    moves && stepIndex < moves.length ? parseMove(moves[stepIndex]) : null
  const highlight = upcomingMove ? stickerIndicesForFace(upcomingMove.face) : []

  // ---- Brush ----

  const remaining = useMemo(() => remainingByColor(state), [state])

  // Which unknown stickers can't take the brush color right now (dimmed).
  // Entered stickers can always be corrected; auto-filled ones are forced.
  const blocked = useMemo(() => {
    if (!editable || paint === UNKNOWN) return EMPTY_SET
    const out = new Set<number>()
    for (let i = 0; i < 54; i++) {
      if (state[i] === UNKNOWN && !checkPaint(givens, i, paint).ok) out.add(i)
    }
    return out
  }, [givens, state, paint, editable])

  function handleStickerClick(index: number) {
    if (!editable || menu) return
    // Clicking a sticker you entered with the brush color clears it.
    const next = givens[index] === paint ? UNKNOWN : paint
    const check = checkPaint(givens, index, next)
    if (!check.ok) {
      setEditHint(check.reason)
      return
    }
    setStateAndClearMoves(setFacelet(givens, index, next))
  }

  // ---- Guided entry: the radial menu walks through every piece ----

  function openMenu(target: MenuTarget, base: string = givens, viaKeyboard = false) {
    setPreview(null)
    setEditHint(null)
    void base
    setMenu({ ...target, viaKeyboard })
  }

  function startGuided(viaKeyboard = false) {
    const t = nextGuidedTarget(givens, null)
    if (!t) {
      setEditHint('Every piece is already entered.')
      return
    }
    openMenu(t, givens, viaKeyboard)
  }

  /** Move to the next piece that still needs input, or finish. */
  function advanceGuided(next: string, fromSlot: number) {
    const t = nextGuidedTarget(next, fromSlot)
    if (t) openMenu(t, next, menu?.viaKeyboard)
    else closeMenu()
  }

  function closeMenu() {
    setMenu(null)
    setPreview(null)
  }

  function pickColor(target: MenuTarget, color: string) {
    const next = applyColor(givens, target, color)
    setStateAndClearMoves(next)
    const following = nextUnknown(next, target)
    if (following === null) advanceGuided(next, target.slot)
    else openMenu({ slot: target.slot, index: following }, next, menu?.viaKeyboard)
  }

  function pickPiece(target: MenuTarget, colors: string[]) {
    const next = setSlot(givens, target.slot, colors)
    setStateAndClearMoves(next)
    advanceGuided(next, target.slot)
  }

  const menuModel = menu && editable ? buildMenu(givens, menu) : null
  const knownPieces = useMemo(() => knownPieceCount(givens), [givens])

  // ---- Solving ----

  async function handleSolveFast() {
    setSolveError(null)
    setMoves(null)
    setSolveMode(null)
    setTightInfo(null)
    setStepIndex(0)
    setAutoPlay(false)
    setSolveBusy('fast')
    const requestState = state
    try {
      const result = await solve(requestState)
      // Belt-and-suspenders: if the cube changed under us (and the worker
      // wasn't terminated for some reason), don't apply stale moves.
      if (stateRef.current !== requestState) return
      setMoves(result)
      setSolveMode('fast')
    } catch (err) {
      if (stateRef.current !== requestState) return
      const message = err instanceof Error ? err.message : String(err)
      if (message !== 'Solver cancelled') setSolveError({ message })
    } finally {
      setSolveBusy(null)
    }
  }

  async function handleSolveTight() {
    setSolveError(null)
    setMoves(null)
    setSolveMode(null)
    setTightInfo(null)
    setStepIndex(0)
    setAutoPlay(false)
    setSolveBusy('tight')

    const requestState = state
    let baseline = 0
    let latestProgress: string[] | null = null
    let timedOut = false

    // Hard timeout: if a single solve() call inside the worker blows past
    // the soft deadline (~6s) we terminate the worker and recover with the
    // best progress we've heard so far.
    const hardTimer = window.setTimeout(() => {
      timedOut = true
      terminateSolver()
      if (stateRef.current === requestState) {
        if (latestProgress) {
          setMoves(latestProgress)
          setSolveMode('tight')
          setTightInfo({ baseline, current: latestProgress.length })
          const saved = Math.max(0, baseline - latestProgress.length)
          if (saved > 0) bumpSavedTotals(saved)
        } else {
          setSolveError({
            message: `Tight solve timed out after ${TIGHT_HARD_TIMEOUT_MS / 1000}s with no result. Try Solve instead.`,
          })
        }
      }
      setSolveBusy(null)
      setSolverStatus('initializing')
      initSolver().then(() => setSolverStatus('ready'))
    }, TIGHT_HARD_TIMEOUT_MS)

    try {
      const result = await solveTight(requestState, {
        deadlineMs: TIGHT_DEADLINE_MS,
        onProgress: ({ moves: m, phase }) => {
          if (stateRef.current !== requestState) return
          if (phase === 'baseline') baseline = m.length
          latestProgress = m
          setTightInfo({ baseline, current: m.length })
        },
      })
      window.clearTimeout(hardTimer)
      if (timedOut) return
      if (stateRef.current !== requestState) return
      setMoves(result)
      setSolveMode('tight')
      setTightInfo({ baseline, current: result.length })
      const saved = Math.max(0, baseline - result.length)
      if (saved > 0) bumpSavedTotals(saved)
    } catch (err) {
      window.clearTimeout(hardTimer)
      if (timedOut) return
      if (stateRef.current !== requestState) return
      const message = err instanceof Error ? err.message : String(err)
      if (message !== 'Solver cancelled') setSolveError({ message })
    } finally {
      if (!timedOut) setSolveBusy(null)
    }
  }

  function bumpSavedTotals(saved: number) {
    const newSaved = savedTotals.movesSaved + saved
    const newCount = savedTotals.tightCount + 1
    localStorage.setItem(LS_MOVES_SAVED, String(newSaved))
    localStorage.setItem(LS_TIGHT_COUNT, String(newCount))
    setSavedTotals({ movesSaved: newSaved, tightCount: newCount })
  }

  function handleCancelTight() {
    terminateSolver()
    setSolveBusy(null)
    setTightInfo(null)
    setSolverStatus('initializing')
    initSolver().then(() => setSolverStatus('ready'))
  }

  async function handleShare() {
    const url = shareUrl(givens)
    try {
      await navigator.clipboard.writeText(url)
      setShareFeedback('Link copied!')
    } catch {
      setShareFeedback(url)
    }
    window.setTimeout(() => setShareFeedback(null), 2500)
  }

  function manualSetStep(next: number) {
    setAutoPlay(false)
    setStepIndex(next)
  }

  function backToEditing() {
    setMoves(null)
    setSolveMode(null)
    setTightInfo(null)
    setStepIndex(0)
    setAutoPlay(false)
  }

  // What the net shows: a hover preview while choosing, or the real cube.
  const previewAnalysis = useMemo(() => (preview ? analyze(preview) : null), [preview])
  const shown = editable ? (previewAnalysis ?? analysis) : null

  // Shared by the net and the 3D cube, so both show the same focus.
  const brushColor = paint === UNKNOWN ? null : FACE_COLORS[paint as Face]
  const pieceHighlight = useMemo(
    () => (menu ? new Set(SLOTS[menu.slot].facelets) : EMPTY_SET),
    [menu],
  )
  const editingHover = editable && !menu ? hoverIndex : null

  // Whole-cube problems (twist, flip, swap) belong to no one piece, so
  // point at the entered pieces that could each fix it on their own.
  const suspects = useMemo(() => (editable ? suspectSlots(givens) : []), [givens, editable])
  const suspectFacelets = useMemo(
    () => new Set(suspects.flatMap((s) => SLOTS[s].facelets)),
    [suspects],
  )
  const errorFacelets = useMemo(() => {
    const base = shown?.errorFacelets ?? EMPTY_SET
    if (preview || suspectFacelets.size === 0) return base
    return new Set([...base, ...suspectFacelets])
  }, [shown, preview, suspectFacelets])

  // Safety net: stickers left, no error shown, yet no open sticker takes any
  // color. The exact check should make this impossible, but if it ever
  // happens, say so instead of silently hatching everything. Only checked
  // when the current brush is blocked everywhere, so it is normally free.
  const stuck = useMemo(() => {
    if (!editable || menu || paint === UNKNOWN) return false
    if (analysis.errors.length > 0 || analysis.unknownCount === 0) return false
    if (blocked.size < analysis.unknownCount) return false
    for (let i = 0; i < 54; i++) {
      if (state[i] !== UNKNOWN) continue
      if (FACES.some((c) => checkPaint(givens, i, c).ok)) return false
    }
    return true
  }, [editable, menu, paint, analysis, blocked, state, givens])

  const decor = editable
    ? {
        activeIndex: menu ? menu.index : null,
        hoverIndex: editingHover,
        highlight: pieceHighlight,
        blocked: menu ? EMPTY_SET : blocked,
        errors: errorFacelets,
        auto: shown?.auto ?? EMPTY_SET,
        locked: CENTER_FACELETS,
        brushColor,
      }
    : undefined

  // Undo history isn't kept across reloads; then point at Clear instead.
  const lastResort =
    history.length > 0
      ? 'Not sure? Press Undo to step back through what you entered until this message goes away.'
      : 'Not sure? The trash button at the top clears every sticker but the centers so you can start over.'

  const statusLine = !editable ? null : analysis.errors.length > 0 ? (
    <div className="invalid">
      <p>
        {analysis.errors.length === 1
          ? 'One problem to fix'
          : `${analysis.errors.length} problems to fix`}{' '}
        (outlined in pink):
      </p>
      <ul>
        {analysis.errors.map((e, i) => (
          <li key={i}>{e.message}</li>
        ))}
      </ul>
      {analysis.errors.every((e) => e.slots.length === 0) && (
        <ol className="fix-steps">
          {suspects.length > 0 ? (
            <li>
              The {suspects.length === 1 ? 'piece' : `${suspects.length} pieces`} outlined
              in pink {suspects.length === 1 ? 'is' : 'are'} where the mistake can be: fixing
              any one of them makes the cube solvable again.
            </li>
          ) : (
            <li>No single piece is to blame, so more than one sticker is off.</li>
          )}
          <li>Turn your real cube to match and compare those stickers one by one.</li>
          <li>
            Tap a wrong sticker with the right color, or choose the eraser and tap it to clear it.
          </li>
          <li>{lastResort}</li>
        </ol>
      )}
    </div>
  ) : stuck ? (
    <div className="invalid">
      <p>
        {analysis.unknownCount} sticker{analysis.unknownCount === 1 ? '' : 's'} left, but none
        of them can take any color. Something entered earlier doesn't match a real cube.
      </p>
      <ol className="fix-steps">
        <li>Choose the eraser and clear any piece you're not sure of, then paint it again.</li>
        <li>{lastResort}</li>
      </ol>
    </div>
  ) : analysis.unknownCount > 0 ? (
    <p className="hint">
      {analysis.unknownCount} sticker{analysis.unknownCount === 1 ? '' : 's'} left.
      Tap a <span className="key-open">?</span> to paint it; dark hatched spots can't
      take this color. Dotted stickers were filled in for you.
    </p>
  ) : (
    <p className="valid">Valid, solvable cube.</p>
  )

  return (
    <main className="app">
      <header className="topbar">
        <h1>RubikSolver</h1>
        <div className="icon-bar">
          <button
            className="icon"
            aria-label="Undo"
            title="Undo (⌘Z)"
            onClick={undo}
            disabled={!editable || history.length === 0}
          >
            <UndoIcon />
          </button>
          <button
            className="icon"
            aria-label="Clear"
            title="Clear every sticker except the centers"
            onClick={() => replaceCube(BLANK_STATE)}
            disabled={!editable || givens === BLANK_STATE}
          >
            <ClearIcon />
          </button>
          <button
            className="icon"
            aria-label="Random scramble"
            title="Random scramble"
            onClick={() => replaceCube(randomState())}
            disabled={!editable}
          >
            <ShuffleIcon />
          </button>
          <button
            className="icon"
            aria-label="Share"
            title="Copy a link to this exact cube"
            onClick={handleShare}
          >
            <ShareIcon />
          </button>
          <button
            className={`icon${showNet ? ' on' : ''}`}
            aria-label="Flat view"
            aria-pressed={showNet}
            title="Show the flat (unfolded) view too"
            onClick={() => setShowNet((v) => !v)}
          >
            <GridIcon />
          </button>
          <span
            className={`status-dot status-${solverStatus}`}
            role="status"
            aria-live="polite"
            title={solverStatus === 'ready' ? 'Solver ready' : 'Solver starting…'}
          >
            <span className="visually-hidden">
              Solver: {solverStatus === 'ready' ? 'ready' : 'initializing…'}
            </span>
          </span>
        </div>
      </header>

      {shareFeedback && (
        <p className="toast" role="status" aria-live="polite">
          {shareFeedback}
        </p>
      )}

      <div className="stage">
        <section className="viewport" aria-label="3D cube">
          <Cube3D
            state={shown ? shown.filled : displayState}
            editable={editable && !menu}
            onStickerClick={handleStickerClick}
            onStickerHover={setHoverIndex}
            focusIndex={menu ? menu.index : null}
            viewCommand={viewCommand}
            decor={decor}
          />
          {upcomingMove && (
            <span className="viewport-badge">Next: {moves![stepIndex]}</span>
          )}
          <div className="view-pad" role="group" aria-label="Turn the view">
            <button className="icon small" aria-label="Look from above" onClick={() => turnView('up')}>
              <ArrowIcon dir="up" size={16} />
            </button>
            <button className="icon small" aria-label="Turn the cube left" onClick={() => turnView('right')}>
              <ArrowIcon dir="left" size={16} />
            </button>
            <button className="icon small" aria-label="Reset the view" onClick={() => turnView('home')}>
              <HomeIcon size={16} />
            </button>
            <button className="icon small" aria-label="Turn the cube right" onClick={() => turnView('left')}>
              <ArrowIcon dir="right" size={16} />
            </button>
            <button className="icon small" aria-label="Look from below" onClick={() => turnView('down')}>
              <ArrowIcon dir="down" size={16} />
            </button>
          </div>
        </section>

        <aside className="dock">
          {editable && menuModel && menu ? (
            <div className="guided-panel">
              <div className="guided-ring">
                <GuidedMenu
                  model={menuModel}
                  givens={givens}
                  progress={`Piece ${Math.min(knownPieces + 1, TOTAL_PIECES)} of ${TOTAL_PIECES}`}
                  onPickColor={(c) => pickColor(menuModel.target, c)}
                  onPickPiece={(colors) => pickPiece(menuModel.target, colors)}
                  onClear={() => setStateAndClearMoves(clearSlot(givens, menuModel.target.slot))}
                  onSkip={() => advanceGuided(givens, menuModel.target.slot)}
                  onPreview={setPreview}
                  onClose={closeMenu}
                  autoFocus={!!menu.viaKeyboard}
                />
              </div>
              <button className="done" onClick={closeMenu}>
                Done
              </button>
            </div>
          ) : editable ? (
            <>
              <div className="palette" role="radiogroup" aria-label="Brush color">
                {FACES.map((c) => {
                  const left = remaining[c] ?? 0
                  return (
                    <button
                      key={c}
                      role="radio"
                      aria-checked={paint === c}
                      aria-label={`${COLOR_NAMES[c]}, ${left} left`}
                      title={`${capitalize(COLOR_NAMES[c])} (${COLOR_NAMES[c][0].toUpperCase()}): ${left} of 8 left`}
                      className={`swatch${paint === c ? ' active' : ''}${left === 0 ? ' done' : ''}`}
                      style={{ background: FACE_COLORS[c] }}
                      onClick={() => setPaint(c)}
                    >
                      <span className="swatch-count">{left === 0 ? '✓' : left}</span>
                    </button>
                  )
                })}
                <button
                  role="radio"
                  aria-checked={paint === UNKNOWN}
                  aria-label="Eraser"
                  title="Eraser (E)"
                  className={`swatch erase${paint === UNKNOWN ? ' active' : ''}`}
                  onClick={() => setPaint(UNKNOWN)}
                >
                  <ClearIcon size={18} />
                </button>
              </div>

              <section className="validation" aria-live="polite">
                {editHint && (
                  <p className="edit-hint" role="alert">
                    {editHint}
                  </p>
                )}
                {statusLine}
              </section>

              <div className="actions">
                {analysis.complete ? (
                  <>
                    <button
                      className="primary"
                      disabled={!canSolve}
                      onClick={handleSolveFast}
                      title={solveBlockedReason ?? 'Fast solve (typically 20–22 moves, instant).'}
                    >
                      {solveBusy === 'fast' ? 'Solving…' : 'Solve'}
                    </button>
                    <button
                      className="secondary"
                      disabled={!canSolve}
                      onClick={handleSolveTight}
                      title={`Aims for 20 moves or fewer. Searches for up to ${TIGHT_DEADLINE_MS / 1000}s.`}
                    >
                      Solve (tightest)
                    </button>
                  </>
                ) : (
                  <button
                    className="primary"
                    onClick={(e) => startGuided(e.detail === 0)}
                    title="Go through the pieces one at a time, choosing from what fits"
                  >
                    <GuideIcon size={18} /> Guided entry
                  </button>
                )}
              </div>
            </>
          ) : null}

          {solveBusy && (
            <div className="actions">
              <span className="tight-progress" role="status" aria-live="polite">
                {solveBusy === 'tight'
                  ? tightInfo
                    ? `Tightening… baseline ${tightInfo.baseline}, best so far ${tightInfo.current}`
                    : 'Tightening…'
                  : 'Solving…'}
              </span>
              {solveBusy === 'tight' && (
                <button className="cancel" onClick={handleCancelTight}>
                  Cancel
                </button>
              )}
            </div>
          )}
          {solveError && (
            <p className="error" role="alert">
              {solveError.message}
            </p>
          )}

          {moves && moves.length > 0 && solveMode === 'tight' && tightInfo && tightInfo.baseline > tightInfo.current && (
            <p className="tight-banner" role="status" aria-live="polite">
              Found a {tightInfo.current}-move solution: {tightInfo.baseline - tightInfo.current} fewer than the first one found.
            </p>
          )}
          {moves && moves.length > 0 && solveMode === 'tight' && tightInfo && tightInfo.baseline === tightInfo.current && (
            <p className="tight-banner muted" role="status" aria-live="polite">
              Nothing shorter than {tightInfo.current} moves turned up within {TIGHT_DEADLINE_MS / 1000}s.
            </p>
          )}
          {moves && moves.length === 0 && (
            <p className="already-solved" role="status" aria-live="polite">
              The cube is already solved.{' '}
              <button className="link-button" onClick={backToEditing}>
                Edit cube
              </button>
            </p>
          )}
          {moves && moves.length > 0 && (
            <Solution
              moves={moves}
              stepIndex={stepIndex}
              setStepIndex={manualSetStep}
              autoPlay={autoPlay}
              setAutoPlay={setAutoPlay}
              playSpeed={playSpeed}
              setPlaySpeed={setPlaySpeed}
              onEdit={backToEditing}
            />
          )}
        </aside>
      </div>

      {showNet && (
        <section className="flat-view cube-net" aria-label="Flat view">
          <CubeNet
            state={shown ? shown.filled : displayState}
            editable={editable && !menu}
            onStickerClick={handleStickerClick}
            onStickerHover={setHoverIndex}
            hoverIndex={editingHover}
            brushColor={brushColor}
            activeIndex={menu ? menu.index : null}
            highlightIndices={menu ? [...SLOTS[menu.slot].facelets] : highlight}
            autoIndices={shown?.auto}
            errorIndices={errorFacelets}
            blockedIndices={menu ? EMPTY_SET : blocked}
            lockedIndices={CENTER_FACELETS}
          />
        </section>
      )}

      <footer>
        <Notation />
        {savedTotals.tightCount > 0 && (
          <p className="saved-counter">
            Lifetime: {savedTotals.movesSaved} move{savedTotals.movesSaved === 1 ? '' : 's'} saved
            across {savedTotals.tightCount} tight solve{savedTotals.tightCount === 1 ? '' : 's'}.
          </p>
        )}
      </footer>
    </main>
  )
}

/** Guided entry's radial menu: whole pieces or colors, plus Clear / Skip. */
function GuidedMenu({
  model,
  givens,
  progress,
  onPickColor,
  onPickPiece,
  onClear,
  onSkip,
  onPreview,
  onClose,
  autoFocus,
}: {
  model: MenuModel
  givens: string
  progress: string
  onPickColor: (color: string) => void
  onPickPiece: (colors: string[]) => void
  onClear: () => void
  onSkip: () => void
  onPreview: (givens: string | null) => void
  onClose: () => void
  autoFocus: boolean
}) {
  const t = model.target
  const items: RadialItem[] = []
  if (model.mode === 'pieces') {
    for (const o of model.options) {
      const shown = colorsFromClicked(o, model.k)
      items.push({
        key: `${o.piece}:${o.ori}`,
        label: shown.map((c) => COLOR_NAMES[c]).join(', '),
        content: <PieceIcon colors={shown} size={34} />,
        onPick: () => onPickPiece(o.colors),
        onHover: (on) => onPreview(on ? setSlot(givens, t.slot, o.colors) : null),
      })
    }
  } else {
    for (const c of model.colors) {
      items.push({
        key: c,
        label: COLOR_NAMES[c],
        shortcut: COLOR_NAMES[c][0],
        className: 'radial-swatch',
        content: <span className="radial-color" style={{ background: FACE_COLORS[c as Face] }} />,
        onPick: () => onPickColor(c),
        onHover: (on) => onPreview(on ? applyColor(givens, t, c) : null),
      })
    }
  }
  if (model.canClear) {
    items.push({
      key: 'clear',
      label: 'Clear this piece',
      shortcut: 'e',
      className: 'radial-text',
      content: 'Clear',
      onPick: onClear,
      onHover: (on) => onPreview(on ? clearSlot(givens, t.slot) : null),
    })
  }
  items.push({
    key: 'skip',
    label: 'Skip this piece',
    shortcut: 's',
    className: 'radial-text',
    content: 'Skip',
    onPick: onSkip,
  })
  return (
    <RadialMenu
      x={0}
      y={0}
      modal={false}
      items={items}
      title={`${progress} · ${model.title}`}
      onClose={onClose}
      autoFocus={autoFocus}
    />
  )
}

function Solution({
  moves,
  stepIndex,
  setStepIndex,
  autoPlay,
  setAutoPlay,
  playSpeed,
  setPlaySpeed,
  onEdit,
}: {
  moves: string[]
  stepIndex: number
  setStepIndex: (n: number) => void
  autoPlay: boolean
  setAutoPlay: (next: boolean | ((prev: boolean) => boolean)) => void
  playSpeed: PlaySpeed
  setPlaySpeed: (s: PlaySpeed) => void
  onEdit: () => void
}) {
  const completed = stepIndex >= moves.length
  const upcoming = !completed ? parseMove(moves[stepIndex]) : null
  const speeds: PlaySpeed[] = ['slow', 'normal', 'fast']
  return (
    <section className="solution">
      <div className="solution-header">
        <h2>
          Solution: {moves.length} {moves.length === 1 ? 'move' : 'moves'}
        </h2>
        <button onClick={onEdit} title="Hide the solution and go back to editing stickers">
          Edit cube
        </button>
      </div>
      <p className="move-list">
        {moves.map((m, i) => {
          const cls =
            i < stepIndex
              ? 'move done'
              : i === stepIndex
                ? 'move current'
                : 'move'
          return (
            <span key={i} className={cls}>
              {m}
            </span>
          )
        })}
      </p>
      {/* Buttons first, in a fixed row, so they don't move as the
          description below changes length. */}
      <div className="step-controls">
        <button
          onClick={() => setStepIndex(Math.max(0, stepIndex - 1))}
          disabled={stepIndex === 0}
        >
          ← Prev
        </button>
        <button
          className="play-toggle"
          onClick={() => setAutoPlay((p) => !p)}
          disabled={completed}
          aria-pressed={autoPlay}
        >
          {autoPlay ? '⏸ Pause' : '▶ Play'}
        </button>
        <button
          onClick={() => setStepIndex(Math.min(moves.length, stepIndex + 1))}
          disabled={stepIndex >= moves.length}
        >
          Next →
        </button>
        <div className="speed-controls" role="group" aria-label="Playback speed">
          {speeds.map((s) => (
            <button
              key={s}
              className={`speed ${s === playSpeed ? 'active' : ''}`}
              aria-pressed={s === playSpeed}
              onClick={() => setPlaySpeed(s)}
            >
              {s}
            </button>
          ))}
        </div>
      </div>
      <p className="step-status" aria-live="polite">
        {completed ? (
          <>Solved! All {moves.length} moves applied.</>
        ) : (
          <>
            <strong>
              Move {stepIndex + 1} of {moves.length}
            </strong>
            {upcoming && <span className="step-detail"> — {describeMove(upcoming)}</span>}
          </>
        )}
      </p>
      <p className="step-hint">Tip: ← / → to step, space to play/pause.</p>
    </section>
  )
}

function Notation() {
  return (
    <details className="notation">
      <summary>Notation legend</summary>
      <ul>
        <li>
          <code>U</code>, <code>D</code>, <code>L</code>, <code>R</code>, <code>F</code>,
          <code>B</code> — Up, Down, Left, Right, Front, Back face
        </li>
        <li>Bare letter = 90° clockwise (looking at that face from outside the cube)</li>
        <li>
          <code>'</code> suffix = 90° counter-clockwise (e.g. <code>R'</code>)
        </li>
        <li>
          <code>2</code> suffix = 180° (e.g. <code>F2</code>)
        </li>
      </ul>
    </details>
  )
}

export default App
