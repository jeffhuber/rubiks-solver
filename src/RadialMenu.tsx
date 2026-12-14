import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { RADIAL_ITEM_SIZE as ITEM_SIZE, radialRadius } from './stickerMenu'

export type RadialItem = {
  key: string
  /** Accessible name. */
  label: string
  content: ReactNode
  onPick: () => void
  onHover?: (hovering: boolean) => void
  className?: string
  /** Letter key that also picks this item (e.g. 'w' for white). */
  shortcut?: string
}


/**
 * A ring of buttons around (x, y), in the coordinates of the nearest
 * positioned ancestor. Escape or a click outside closes it; number keys
 * 1-9 (and each item's letter shortcut) pick items.
 */
export function RadialMenu({
  x,
  y,
  items,
  title,
  onClose,
  autoFocus = false,
  modal = true,
}: {
  autoFocus?: boolean
  /** Modal menus close on any outside click; non-modal ones (docked in a
   * panel) leave the rest of the page usable. */
  modal?: boolean
  x: number
  y: number
  items: RadialItem[]
  title: string
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const radius = radialRadius(items.length)

  // When opened from the keyboard, focus the first item (again whenever the
  // choices change, as the menu advances in place). Mouse users get no
  // focus ring; number and letter keys work either way.
  const itemKeys = items.map((i) => i.key).join('|')
  useEffect(() => {
    if (!autoFocus) return
    ref.current?.querySelector<HTMLButtonElement>('button.radial-item')?.focus({ preventScroll: true })
  }, [itemKeys, autoFocus])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      const n = parseInt(e.key, 10)
      const byNumber = n >= 1 && n <= items.length ? items[n - 1] : undefined
      const byLetter = items.find((i) => i.shortcut && i.shortcut === e.key.toLowerCase())
      const item = byNumber ?? byLetter
      if (item) {
        e.preventDefault()
        e.stopPropagation()
        item.onPick()
      }
    }
    // Capture so these keys don't also reach the page's own shortcuts.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [items, onClose])

  return (
    <>
      {modal && <div className="radial-backdrop" onPointerDown={onClose} />}
      <div
        ref={ref}
        className="radial"
        role="menu"
        aria-label={title}
        style={{ left: x, top: y }}
      >
        {items.map((item, i) => {
          const angle = (2 * Math.PI * i) / items.length - Math.PI / 2
          const dx = Math.cos(angle) * radius - ITEM_SIZE / 2
          const dy = Math.sin(angle) * radius - ITEM_SIZE / 2
          return (
            <button
              key={item.key}
              role="menuitem"
              aria-label={item.label}
              title={`${item.label} (${i + 1})`}
              className={`radial-item ${item.className ?? ''}`}
              style={{ transform: `translate(${dx}px, ${dy}px)` }}
              onClick={item.onPick}
              onPointerEnter={() => item.onHover?.(true)}
              onPointerLeave={() => item.onHover?.(false)}
              // Preview on keyboard focus only: the first item is focused
              // programmatically on open, which shouldn't look like a hover.
              onFocus={(e) => {
                if (e.currentTarget.matches(':focus-visible')) item.onHover?.(true)
              }}
              onBlur={() => item.onHover?.(false)}
            >
              {item.content}
            </button>
          )
        })}
        <button className="radial-close" aria-label="Close menu" title="Close (Esc)" onClick={onClose}>
          ×
        </button>
        <div className="radial-title" style={{ top: radius + ITEM_SIZE / 2 + 6 }}>
          {title}
        </div>
      </div>
    </>
  )
}
