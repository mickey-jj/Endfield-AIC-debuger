import { createStore } from 'zustand/vanilla'
import type { Page, Target, Investigation, VerifiedScenario } from './types'

type View = { page: Page; selected: Target | null; investigation: Investigation | null }
type Navigation = View & {
  verified: VerifiedScenario | null
  remember: (verified: VerifiedScenario) => void
  past: View[]
  visited: Page[]
  span: [number, number] | null
  go: (page: Page, target?: Target | null, investigation?: Investigation | null) => void
  back: () => void
  range: (start: number, end: number) => void
}

// Keep navigation and the last verified comparison scoped to one replay.
export function createNavigation(ticks: number, rate: number) {
  return createStore<Navigation>((set) => ({
    page: 'overview', selected: null, investigation: null, past: [], visited: ['overview'], span: null,
    verified: null,
    remember: verified => set({ verified }),
    go: (page, selected = null, investigation = null) => set((state) => {
      if (page === 'investigation' && !investigation) return state
      if (state.page === page && state.investigation === investigation && state.selected?.kind === selected?.kind && state.selected?.id === selected?.id) return state
      return {
        page, selected, investigation,
        past: [...state.past.slice(-39), { page: state.page, selected: state.selected, investigation: state.investigation }],
        visited: state.visited.includes(page) ? state.visited : [...state.visited, page],
      }
    }),
    back: () => set((state) => ({ ...state.past.at(-1), past: state.past.slice(0, -1) })),
    range: (start, end) => {
      const lo = Math.max(0, Math.round(start * rate))
      const hi = Math.min(ticks, Math.round(end * rate))
      if (hi > lo) set({ span: lo === 0 && hi === ticks ? null : [lo / rate, hi / rate] })
    },
  }))
}
