import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import type { ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CanvasTexture, Group, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import type { Texture } from 'three'
import { FACE_COLORS } from './cube'
import type { Face } from './cube'
import {
  PLACEMENTS_3D,
  STICKERS_BY_CUBIE,
  cubieKey,
  cubieOnFace,
  rotationAngle,
  rotationAxis,
} from './cubies'
import type { Vec3 } from './cubies'
import { parseMove } from './moves'
import { applyMoves } from './solver'

const BODY_COLOR = '#141414'
const CUBIE_SIZE = 0.94
const HALF = CUBIE_SIZE / 2
const STICKER_SIZE = 0.82
const FRAME_SIZE = 0.93

const FRAME_COLORS = {
  active: '#0b63ff',
  hover: '#4d8dff',
  error: '#ff2d87',
  piece: '#8fb6ff',
} as const

const ALL_CUBIES: readonly Vec3[] = (() => {
  const out: Vec3[] = []
  for (const x of [-1, 0, 1] as const) {
    for (const y of [-1, 0, 1] as const) {
      for (const z of [-1, 0, 1] as const) {
        if (x === 0 && y === 0 && z === 0) continue // skip the unseen core
        out.push([x, y, z])
      }
    }
  }
  return out
})()

/** Rotation that turns a +z-facing plane to face along `normal`. */
function planeRotation(normal: Vec3): [number, number, number] {
  if (normal[0] === 1) return [0, Math.PI / 2, 0]
  if (normal[0] === -1) return [0, -Math.PI / 2, 0]
  if (normal[1] === 1) return [-Math.PI / 2, 0, 0]
  if (normal[1] === -1) return [Math.PI / 2, 0, 0]
  if (normal[2] === 1) return [0, 0, 0]
  return [0, Math.PI, 0]
}

// ---- Canvas textures (made once, in the browser) ----

function makeTexture(draw: (ctx: CanvasRenderingContext2D, size: number) => void): Texture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  draw(canvas.getContext('2d')!, size)
  const tex = new CanvasTexture(canvas)
  tex.colorSpace = SRGBColorSpace
  return tex
}

function roundedRect(ctx: CanvasRenderingContext2D, size: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(0, 0, size, size, r)
}

type Textures = { shape: Texture; open: Texture; blocked: Texture }

function useTextures(): Textures {
  return useMemo(
    () => ({
      // Alpha mask giving every sticker rounded corners.
      shape: makeTexture((ctx, s) => {
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, s, s)
        ctx.fillStyle = '#fff'
        roundedRect(ctx, s, 22)
        ctx.fill()
      }),
      // Unknown, still open: dark slate with a white "?". Reads as "fill me",
      // never as a color (and never as white).
      open: makeTexture((ctx, s) => {
        ctx.fillStyle = '#4a5263'
        ctx.fillRect(0, 0, s, s)
        ctx.fillStyle = '#ffffff'
        ctx.font = `bold ${s * 0.62}px system-ui, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('?', s / 2, s / 2 + s * 0.04)
      }),
      // Unknown, blocked for the brush color: near-black hatching that sinks
      // into the body.
      blocked: makeTexture((ctx, s) => {
        ctx.fillStyle = '#1e2026'
        ctx.fillRect(0, 0, s, s)
        ctx.strokeStyle = '#30333b'
        ctx.lineWidth = 10
        for (let d = -s; d < 2 * s; d += 26) {
          ctx.beginPath()
          ctx.moveTo(d, 0)
          ctx.lineTo(d + s, s)
          ctx.stroke()
        }
      }),
    }),
    [],
  )
}

// ---- What each sticker looks like ----

/** Editing overlays drawn on the stickers. */
export type StickerDecor = {
  /** Sticker being configured (guided entry). */
  activeIndex: number | null
  /** Sticker under the pointer, here or in the flat view. */
  hoverIndex: number | null
  /** Other stickers of the piece being configured. */
  highlight: ReadonlySet<number>
  /** Unknown stickers that can't take the brush color. */
  blocked: ReadonlySet<number>
  /** Stickers on a piece with a problem. */
  errors: ReadonlySet<number>
  /** Stickers filled in by deduction (small dot). */
  auto: ReadonlySet<number>
  /** Stickers that can't be painted (centers). */
  locked: ReadonlySet<number>
  /** Brush color (hex) previewed on a hovered open sticker; null = eraser. */
  brushColor: string | null
}

type StickerLook = {
  index: number
  normal: Vec3
  kind: 'color' | 'open' | 'blocked'
  color: string
  frame: string | null
  dot: boolean
}

type Cubie = { key: string; position: Vec3; stickers: StickerLook[] }

function buildCubies(state: string, decor?: StickerDecor): Cubie[] {
  return ALL_CUBIES.map(([x, y, z]) => {
    const key = cubieKey(x, y, z)
    const stickers = (STICKERS_BY_CUBIE[key] ?? []).map((s): StickerLook => {
      const letter = state[s.index]
      const unknown = letter === '?'
      const blocked = unknown && !!decor?.blocked.has(s.index)
      const hovered = decor?.hoverIndex === s.index
      const preview =
        hovered && unknown && !blocked && !!decor?.brushColor && !decor.locked.has(s.index)
      const frame = !decor
        ? null
        : decor.activeIndex === s.index
          ? FRAME_COLORS.active
          : hovered && !decor.locked.has(s.index)
            ? FRAME_COLORS.hover
            : decor.errors.has(s.index)
              ? FRAME_COLORS.error
              : decor.highlight.has(s.index)
                ? FRAME_COLORS.piece
                : null
      return {
        index: s.index,
        normal: s.normal,
        kind: preview || !unknown ? 'color' : blocked ? 'blocked' : 'open',
        color: preview ? decor!.brushColor! : (FACE_COLORS[letter as Face] ?? '#000'),
        frame,
        dot: !!decor?.auto.has(s.index),
      }
    })
    return { key, position: [x, y, z], stickers }
  })
}

type PointerHandlers = {
  onHover?: (index: number) => void
  onLeave?: (index: number) => void
  onClick?: (index: number) => void
}

const ignoreRaycast = () => null

function StickerMesh({
  look,
  textures,
  handlers,
}: {
  look: StickerLook
  textures: Textures
  handlers?: PointerHandlers
}) {
  const n = look.normal
  const at = (d: number): Vec3 => [n[0] * d, n[1] * d, n[2] * d]
  const rotation = planeRotation(n)
  return (
    <>
      {look.frame && (
        <mesh position={at(HALF + 0.002)} rotation={rotation} raycast={ignoreRaycast}>
          <planeGeometry args={[FRAME_SIZE, FRAME_SIZE]} />
          <meshBasicMaterial color={look.frame} alphaMap={textures.shape} transparent toneMapped={false} />
        </mesh>
      )}
      <mesh
        position={at(HALF + 0.004)}
        rotation={rotation}
        onPointerMove={
          handlers?.onHover
            ? (e) => {
                e.stopPropagation()
                handlers.onHover!(look.index)
              }
            : undefined
        }
        onPointerOut={handlers?.onLeave ? () => handlers.onLeave!(look.index) : undefined}
        onClick={
          handlers?.onClick
            ? (e: ThreeEvent<MouseEvent>) => {
                // A drag orbits the cube; only a real click (or tap) paints.
                if (e.delta > 6) return
                e.stopPropagation()
                handlers.onClick!(look.index)
              }
            : undefined
        }
      >
        <planeGeometry args={[STICKER_SIZE, STICKER_SIZE]} />
        <meshStandardMaterial
          key={look.kind}
          color={look.kind === 'color' ? look.color : '#ffffff'}
          // Some self-light so a sticker keeps its true color on faces
          // turned away from the lights (white otherwise reads as grey).
          emissive={look.kind === 'color' ? look.color : '#000000'}
          emissiveIntensity={look.kind === 'color' ? 0.45 : 0}
          map={look.kind === 'open' ? textures.open : look.kind === 'blocked' ? textures.blocked : null}
          alphaMap={textures.shape}
          transparent
          roughness={0.45}
          metalness={0}
        />
      </mesh>
      {look.dot && (
        <mesh position={at(HALF + 0.006)} rotation={rotation} raycast={ignoreRaycast}>
          <circleGeometry args={[0.07, 20]} />
          <meshBasicMaterial color="#1a1a1a" transparent opacity={0.45} toneMapped={false} />
        </mesh>
      )}
    </>
  )
}

function CubieGroup({
  cubie,
  textures,
  handlers,
}: {
  cubie: Cubie
  textures: Textures
  handlers?: PointerHandlers
}) {
  return (
    <group position={cubie.position}>
      <mesh
        // Pointing at the black plastic between stickers clears the hover.
        onPointerMove={handlers ? (e) => e.stopPropagation() : undefined}
      >
        <boxGeometry args={[CUBIE_SIZE, CUBIE_SIZE, CUBIE_SIZE]} />
        <meshStandardMaterial color={BODY_COLOR} roughness={0.6} />
      </mesh>
      {cubie.stickers.map((s) => (
        <StickerMesh key={s.index} look={s} textures={textures} handlers={handlers} />
      ))}
    </group>
  )
}

/**
 * If there's a single move M (or its inverse) such that applyMoves(prev, M) === next,
 * return it. Otherwise null. Used to detect "this state change was one user step
 * forward/backward" so the 3D cube can animate the corresponding face turn.
 */
const ALL_MOVE_STRINGS: string[] = (() => {
  const out: string[] = []
  for (const f of ['U', 'R', 'F', 'D', 'L', 'B']) {
    out.push(f, `${f}'`, `${f}2`)
  }
  return out
})()

function detectSingleMove(prev: string, next: string): string | null {
  if (prev === next) return null
  // Partially entered cubes ('?' stickers) can't be fed to cubejs.
  if (prev.includes('?') || next.includes('?')) return null
  for (const move of ALL_MOVE_STRINGS) {
    if (applyMoves(prev, move) === next) return move
  }
  return null
}

type AnimatingTurn = {
  face: Face
  turns: 1 | -1 | 2
  /** State *after* the turn finishes — committed at end of animation. */
  endState: string
  /** State *before* the turn — still rendered for non-rotating cubies. */
  startState: string
  /** Animation duration in ms. */
  durationMs: number
}

function RotatingLayer({
  turn,
  startedAt,
  onDone,
  textures,
}: {
  turn: AnimatingTurn
  startedAt: number
  onDone: () => void
  textures: Textures
}) {
  const groupRef = useRef<Group>(null)
  const axis = rotationAxis(turn.face)
  const targetAngle = rotationAngle(turn.face, turn.turns)

  useFrame(() => {
    const g = groupRef.current
    if (!g) return
    const t = Math.min(1, (performance.now() - startedAt) / turn.durationMs)
    // Ease in/out for less mechanical feel.
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    const angle = eased * targetAngle
    g.rotation.x = axis === 'x' ? angle : 0
    g.rotation.y = axis === 'y' ? angle : 0
    g.rotation.z = axis === 'z' ? angle : 0
    if (t >= 1) onDone()
  })

  // While rotating, the layer cubies show the *start* state (not yet turned)
  // and the group's rotation visually performs the turn.
  const cubies = buildCubies(turn.startState).filter((c) =>
    cubieOnFace(turn.face, c.position),
  )

  return (
    <group ref={groupRef}>
      {cubies.map((c) => (
        <CubieGroup key={c.key} cubie={c} textures={textures} />
      ))}
    </group>
  )
}

// ---- Camera ----

/** Never look from more than this far above or below the equator. */
const MAX_ELEVATION = (50 * Math.PI) / 180

function clampElevation(v: Vector3): Vector3 {
  const horizontal = Math.hypot(v.x, v.z)
  const minHorizontal = Math.abs(v.y) / Math.tan(MAX_ELEVATION)
  if (horizontal < minHorizontal) {
    if (horizontal > 1e-6) {
      v.x *= minHorizontal / horizontal
      v.z *= minHorizontal / horizontal
    } else {
      v.z = minHorizontal
    }
  }
  return v.normalize()
}

export type ViewCommand = { kind: 'left' | 'right' | 'up' | 'down' | 'home'; n: number }

/**
 * Swing the camera round (keeping its distance) to face the focused
 * sticker's piece when it changes, or by a quarter turn on a view command.
 * The user can orbit freely in between.
 */
function CameraRig({ focusIndex, command }: { focusIndex: number | null; command: ViewCommand | null }) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as { update?: () => void } | null
  const anim = useRef<{ from: Vector3; turn: Quaternion; start: number } | null>(null)

  function swingTo(dir: Vector3) {
    const from = camera.position.clone()
    anim.current = {
      from,
      turn: new Quaternion().setFromUnitVectors(from.clone().normalize(), clampElevation(dir)),
      start: performance.now(),
    }
  }

  useEffect(() => {
    if (focusIndex === null) return
    const p = PLACEMENTS_3D[focusIndex]
    // Face the sticker, tilted toward its piece so its other stickers show.
    swingTo(new Vector3(...p.cubie).multiplyScalar(0.6).add(new Vector3(...p.normal)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIndex])

  useEffect(() => {
    if (!command) return
    const p = camera.position.clone().normalize()
    const azimuth = Math.atan2(p.x, p.z)
    const elevation = Math.asin(Math.max(-1, Math.min(1, p.y)))
    // Snap to the nearest quarter turn so repeated presses walk the sides.
    const snapped = Math.round(azimuth / (Math.PI / 2)) * (Math.PI / 2)
    const quarter = Math.PI / 2
    let az = snapped + Math.PI / 4 // look at a corner: two sides visible
    let el = elevation
    if (command.kind === 'left') az = snapped - quarter + Math.PI / 4
    if (command.kind === 'right') az = snapped + quarter + Math.PI / 4
    if (command.kind === 'up') el = MAX_ELEVATION * 0.9
    if (command.kind === 'down') el = -MAX_ELEVATION * 0.9
    if (command.kind === 'home') {
      az = Math.atan2(5.5, 7)
      el = Math.atan2(5, Math.hypot(5.5, 7))
    }
    if (command.kind === 'up' || command.kind === 'down') az = azimuth
    swingTo(new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command])

  useFrame(() => {
    const a = anim.current
    if (!a) return
    const t = Math.min(1, (performance.now() - a.start) / 450)
    const eased = 1 - Math.pow(1 - t, 3)
    const q = new Quaternion().slerp(a.turn, eased)
    camera.position.copy(a.from).applyQuaternion(q)
    camera.lookAt(0, 0, 0)
    controls?.update?.()
    if (t >= 1) anim.current = null
  })
  return null
}

// ---- Scene ----

type EditProps = {
  /** Clicking (tapping) a sticker reports it; hovering reports it. */
  editable?: boolean
  onStickerClick?: (index: number) => void
  onStickerHover?: (index: number | null) => void
  decor?: StickerDecor
  /** Turn the camera to face this sticker when it changes. */
  focusIndex?: number | null
  viewCommand?: ViewCommand | null
}

function Scene({
  state,
  editable,
  onStickerClick,
  onStickerHover,
  decor,
  focusIndex = null,
  viewCommand = null,
  onCursor,
}: { state: string; onCursor: (cursor: string) => void } & EditProps) {
  // Internal rendered state — diverges from `state` during a turn animation
  // so we can render the start state on the moving layer.
  const [rendered, setRendered] = useState(state)
  const [turn, setTurn] = useState<AnimatingTurn | null>(null)
  const [startedAt, setStartedAt] = useState(0)
  const hoverRef = useRef<number | null>(null)
  const textures = useTextures()

  useEffect(() => {
    if (state === rendered) return
    if (turn) return // an animation is already in flight; will sync on completion
    const move = detectSingleMove(rendered, state)
    const parsed = move ? parseMove(move) : null
    if (parsed) {
      setTurn({
        face: parsed.face,
        turns: parsed.turns,
        startState: rendered,
        endState: state,
        durationMs: parsed.turns === 2 ? 380 : 240,
      })
      setStartedAt(performance.now())
    } else {
      // Multi-move jump (scramble, edit, etc.) — snap.
      setRendered(state)
    }
  }, [state, rendered, turn])

  function handleAnimationDone() {
    if (!turn) return
    setRendered(turn.endState)
    setTurn(null)
  }

  function setHover(index: number | null) {
    if (hoverRef.current === index) return
    hoverRef.current = index
    onCursor(
      index === null || decor?.locked.has(index)
        ? ''
        : decor?.blocked.has(index) && state[index] === '?'
          ? 'not-allowed'
          : 'pointer',
    )
    onStickerHover?.(index)
  }

  const handlers: PointerHandlers | undefined =
    editable && !turn
      ? {
          onHover: (index) => setHover(index),
          // Moving between stickers can report "out" after the next one's
          // "move"; only clear if we're still on this sticker.
          onLeave: (index) => {
            if (hoverRef.current === index) setHover(null)
          },
          onClick: (index) => onStickerClick?.(index),
        }
      : undefined

  // Forget the hover once editing ends (e.g. a solve starts).
  useEffect(() => {
    if (!editable) {
      hoverRef.current = null
      onCursor('')
    }
  }, [editable, onCursor])

  // Static cubies = cubies NOT being animated this frame. Overlays show
  // whenever given (also while guided entry has painting switched off), but
  // not mid-turn.
  const staticState = turn ? turn.startState : rendered
  const allStatic = buildCubies(staticState, turn ? undefined : decor)
  const filteredStatic = turn
    ? allStatic.filter((c) => !cubieOnFace(turn.face, c.position))
    : allStatic

  return (
    <>
      <ambientLight intensity={0.7} />
      <directionalLight position={[4, 7, 6]} intensity={0.9} />
      <directionalLight position={[-5, -3, -4]} intensity={0.4} />
      {filteredStatic.map((c) => (
        <CubieGroup key={c.key} cubie={c} textures={textures} handlers={handlers} />
      ))}
      {turn && (
        <RotatingLayer
          turn={turn}
          startedAt={startedAt}
          onDone={handleAnimationDone}
          textures={textures}
        />
      )}
      <OrbitControls makeDefault enablePan={false} minDistance={5} maxDistance={14} />
      <CameraRig focusIndex={focusIndex} command={viewCommand} />
    </>
  )
}

export function Cube3D({ state, ...edit }: { state: string } & EditProps) {
  const [cursor, setCursor] = useState('')
  return (
    <Canvas
      // `flat` turns off tone mapping, which otherwise greys out white and
      // darkens every other sticker color.
      flat
      camera={{ position: [5.5, 5, 7], fov: 35 }}
      dpr={[1, 2]}
      style={{ touchAction: 'none', ...(cursor ? { cursor } : {}) }}
    >
      <Scene state={state} {...edit} onCursor={setCursor} />
    </Canvas>
  )
}
