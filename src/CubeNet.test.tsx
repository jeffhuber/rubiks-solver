import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CubeNet } from './CubeNet'
import { FACE_COLORS, SOLVED_STATE, UNKNOWN_COLOR, setSticker } from './cube'

describe('<CubeNet />', () => {
  it('renders 54 stickers for a valid state', () => {
    const { container } = render(<CubeNet state={SOLVED_STATE} />)
    expect(container.querySelectorAll('rect[data-index]')).toHaveLength(54)
  })

  it('uses the correct fill colors per face', () => {
    const { container } = render(<CubeNet state={SOLVED_STATE} />)
    const rects = container.querySelectorAll('rect[data-index]')
    rects.forEach((rect) => {
      const face = rect.getAttribute('data-face') as keyof typeof FACE_COLORS
      expect(rect.getAttribute('fill')).toBe(FACE_COLORS[face])
    })
  })

  it('reflects sticker overrides', () => {
    const modified = setSticker(SOLVED_STATE, 0, 'R')
    const { container } = render(<CubeNet state={modified} />)
    const sticker0 = container.querySelector('rect[data-index="0"]')!
    expect(sticker0.getAttribute('fill')).toBe(FACE_COLORS.R)
  })

  it('does not report clicks when not editable', () => {
    const onClick = vi.fn()
    const { container } = render(<CubeNet state={SOLVED_STATE} onStickerClick={onClick} />)
    fireEvent.click(container.querySelector('rect[data-index="0"]')!)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('reports the clicked sticker in editable mode, but not locked ones', () => {
    const onClick = vi.fn()
    const { container } = render(
      <CubeNet state={SOLVED_STATE} editable onStickerClick={onClick} lockedIndices={new Set([4])} />,
    )
    fireEvent.click(container.querySelector('rect[data-index="0"]')!)
    fireEvent.click(container.querySelector('rect[data-index="4"]')!)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onClick).toHaveBeenCalledWith(0)
  })

  it('draws unknown stickers grey and marks auto-filled ones', () => {
    const state = '?' + SOLVED_STATE.slice(1)
    const { container } = render(<CubeNet state={state} autoIndices={new Set([1])} />)
    expect(container.querySelector('rect[data-index="0"]')!.getAttribute('fill')).toBe(UNKNOWN_COLOR)
    expect(container.querySelectorAll('circle[data-auto]')).toHaveLength(1)
  })

  it('hatches blocked unknown stickers and previews the brush on open ones', () => {
    const state = '??' + SOLVED_STATE.slice(2)
    const onHover = vi.fn()
    const { container, rerender } = render(
      <CubeNet
        state={state}
        editable
        onStickerClick={() => {}}
        onStickerHover={onHover}
        blockedIndices={new Set([0])}
        brushColor="#123456"
      />,
    )
    const r0 = container.querySelector('rect[data-index="0"]')!
    const r1 = container.querySelector('rect[data-index="1"]')!
    expect(r0.getAttribute('data-blocked')).toBe('true')
    expect(r0.getAttribute('fill')).toMatch(/^url\(#blocked-hatch/)
    expect(r1.getAttribute('data-blocked')).toBeNull()
    fireEvent.pointerEnter(r1)
    expect(onHover).toHaveBeenCalledWith(1)
    rerender(
      <CubeNet
        state={state}
        editable
        onStickerClick={() => {}}
        blockedIndices={new Set([0])}
        brushColor="#123456"
        hoverIndex={1}
      />,
    )
    expect(container.querySelector('rect[data-index="1"]')!.getAttribute('fill')).toBe('#123456')
  })
})
