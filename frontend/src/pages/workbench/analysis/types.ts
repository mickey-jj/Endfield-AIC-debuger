import type { Blueprint, Catalog, Replay, Frame } from '../../../api/model'
import type { RunSummary, WindowSummary } from '../../../apis/simulation/analysis'
import type { runScenarios, ScenarioOption } from '../../../apis/simulation/scenarios'
import type { HighlightChain } from '../advisor'

export type Page = 'overview' | 'production' | 'machines' | 'logistics' | 'storage' | 'power' | 'diagnostics' | 'investigation'
export type Target = { kind: 'item' | 'machine' | 'segment'; id: string }
export type Investigation = {
  itemId: string
  entityId?: string
  direction?: 'upstream' | 'downstream'
  evidence?: { tick: number; role: string; slots: string[] }
  tab: 'flow' | 'loss' | 'compare'
}
export type VerifiedScenario = {
  itemId: string
  seconds: number
  strictBase: boolean
  options: ScenarioOption[]
  result: Awaited<ReturnType<typeof runScenarios>>
}
export type PageProps = {
  verified: VerifiedScenario | null
  remember: (report: VerifiedScenario) => void
  investigation: Investigation | null
  investigate: (next: Investigation) => void
  // Only a completed replay retains its exact input and validation mode.
  scenarioInput?: { strictBase: boolean }
  tick?: number
  frame?: Frame
  c: Catalog
  doc: Blueprint
  s: RunSummary
  win: WindowSummary
  windowed: boolean
  links: Replay['links']
  selected: Target | null
  select: (target: Target | null) => void
  go: (page: Page, target?: Target | null) => void
  locate: (id: string, tick?: number, chain?: HighlightChain) => void
  seek: (tick: number) => void
  overlay: (colors: Map<string, number>, title: string) => void
  range: (startSec: number, endSec: number) => void
}

