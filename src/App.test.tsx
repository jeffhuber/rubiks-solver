import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, it, expect, vi } from 'vitest'

// jsdom has no WebGL, so swap the 3D component for a stub.
vi.mock('./Cube3D', () => ({
  Cube3D: () => null,
}))

// jsdom's Worker support is limited. Mock the solver layer so App can mount
// without spinning up a real worker. Re-export the sync utilities cubejs is
// already happy to provide; only the async solve/solveTight/init are stubbed.
vi.mock('./solver', async () => {
  const core = await import('./solver-core')
  return {
    ...core,
    initSolver: () => Promise.resolve(),
    isSolverReady: () => true,
    solve: async (state: string) => core.solveFastSync(state),
    solveTight: async (state: string) => core.solveFastSync(state),
    terminateSolver: () => {},
  }
})

import App from './App'

describe('App', () => {
  // The cube is kept in the URL hash; start every test from a blank cube.
  beforeEach(() => window.history.replaceState(null, '', '/'))
  const sticker = (c: HTMLElement, i: number) => c.querySelector(`rect[data-index="${i}"]`)!

  it('renders the title', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: /RubikSolver/i })).toBeInTheDocument()
  })

  it('starts blank and paints with the brush, filling in forced stickers', () => {
    const { container } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Flat view' }))
    expect(screen.getByText(/48 stickers left/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'white, 8 left' })).toBeInTheDocument()

    // URF corner: white on U (white is the default brush), red on R -> green on F.
    fireEvent.click(sticker(container, 8))
    fireEvent.click(screen.getByRole('radio', { name: /^red/ }))
    fireEvent.click(sticker(container, 9))
    expect(sticker(container, 20).getAttribute('data-face')).toBe('F')
    expect(screen.getByRole('radio', { name: 'white, 7 left' })).toBeInTheDocument()

    // Red next to... orange on the UF edge is refused, with a reason.
    fireEvent.click(sticker(container, 7))
    fireEvent.click(screen.getByRole('radio', { name: /^orange/ }))
    fireEvent.click(sticker(container, 19))
    expect(screen.getByRole('alert')).toHaveTextContent(/opposite colors/)
    expect(sticker(container, 19).getAttribute('data-face')).toBe('?')
  })

  it('undoes and clears', () => {
    const { container } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Flat view' }))
    fireEvent.click(sticker(container, 8))
    expect(sticker(container, 8).getAttribute('data-face')).toBe('U')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(sticker(container, 8).getAttribute('data-face')).toBe('?')

    fireEvent.click(screen.getByRole('button', { name: 'Random scramble' }))
    expect(screen.getByText(/Valid, solvable cube/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByText(/48 stickers left/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText(/Valid, solvable cube/)).toBeInTheDocument()
  })

  it('guided entry walks from piece to piece', () => {
    const { container } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Flat view' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guided entry' }))
    // First stop: the top-front edge, asking for the top sticker's color.
    expect(screen.getByRole('menu', { name: /Piece 1 of 20 · Top-front edge/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'white' }))
    // Its other sticker: only the 4 white edges fit, offered as whole pieces.
    fireEvent.click(screen.getByRole('menuitem', { name: 'green, white' }))
    expect(sticker(container, 19).getAttribute('data-face')).toBe('F')
    // On to the next piece without closing.
    expect(screen.getByRole('menu', { name: /Piece 2 of 20 · Top-right-front corner/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Skip this piece' }))
    expect(screen.getByRole('menu', { name: /Top-right edge/ })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
