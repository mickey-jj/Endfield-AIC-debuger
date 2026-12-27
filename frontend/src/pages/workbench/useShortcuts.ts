import { useEffect, useRef } from 'react'
import { blueprintSchema, type Blueprint, type Catalog, type Entity, type Replay } from '../../api/model'
import type { GuideSignals } from './Onboarding'
import type { OutsideState } from './useSimulation'
import { getDesktopBridge } from './useHistory'

export async function writeBlueprintToSystemClipboard(part: Blueprint): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(JSON.stringify(part, null, 2))
    }
  } catch {
    // Graceful fallback to in-memory clipboard in headless or restricted contexts.
  }
}

export async function readBlueprintFromSystemClipboard(c: Catalog): Promise<Blueprint | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return null
    const text = (await navigator.clipboard.readText()).trim()
    if (!text.startsWith('{')) return null
    const parsed = blueprintSchema.safeParse(JSON.parse(text))
    if (!parsed.success || !parsed.data.entityOrder.length) return null
    const allKnown = parsed.data.entityOrder.every((id) =>
      Boolean(c.defs[parsed.data.entities[id]?.definitionId]),
    )
    return allKnown ? parsed.data : null
  } catch {
    return null
  }
}

export function useShortcuts({
  c,
  doc,
  selected,
  chosen,
  tool,
  stamp,
  yaw,
  setYaw,
  layer,
  setLayer,
  hot,
  clipboard,
  warehouseOpen,
  closeWarehouse,
  parallelOpen,
  closeParallel,
  helpOpen,
  setHelpOpen,
  library,
  showLibrary,
  labs,
  showLabs,
  catalog,
  showCatalog,
  report,
  openAnalysis,
  showReport,
  showChecks,
  outside,
  restoreIsolation,
  result,
  latestTick,
  index,
  seek,
  playing,
  play,
  followRef,
  setWatch,
  hoveredIdRef,
  choose,
  pick,
  centerAll,
  save,
  undo,
  redo,
  copy,
  pasteFromClipboard,
  pin,
  remove,
  mode,
  rotate,
  eyedrop,
  toggleOverlay,
  continueBreakpoint,
  markGuide,
}: {
  c: Catalog
  doc: Blueprint
  selected: string[]
  chosen: Entity[]
  tool: string
  stamp?: Entity[]
  yaw: number
  setYaw: (n: number) => void
  layer: number
  setLayer: (n: number) => void
  hot: string[]
  clipboard?: Blueprint
  warehouseOpen: boolean
  closeWarehouse: () => void
  parallelOpen: boolean
  closeParallel: () => void
  helpOpen: boolean
  setHelpOpen: (v: boolean) => void
  library: boolean
  showLibrary: (v: boolean) => void
  labs: boolean
  showLabs: (v: boolean) => void
  catalog: boolean
  showCatalog: (v: boolean) => void
  report: boolean
  openAnalysis: () => void
  showReport: (v: boolean) => void
  showChecks: (v: boolean) => void
  outside?: OutsideState
  restoreIsolation: () => void
  result?: Replay
  latestTick?: number
  index: number
  seek: (n: number) => void
  playing: boolean
  play: (v: boolean) => void
  followRef: { current: boolean }
  setWatch: (v: boolean) => void
  hoveredIdRef: { current: string | undefined }
  choose: (id: string) => void
  pick: (ids: string[]) => void
  centerAll: () => void
  save: (part?: boolean, saveAs?: boolean) => void
  undo: () => void
  redo: () => void
  copy: () => void
  pasteFromClipboard: ( fallback?: Blueprint ) => void
  pin: (id: string, n?: number) => void
  remove: () => void
  mode: () => void
  rotate: () => void
  eyedrop: (id: string) => void
  toggleOverlay: () => void
  continueBreakpoint: () => void
  markGuide: (k: keyof GuideSignals) => void
}) {
  const altSolo = useRef(false)
  const keyHandler = useRef<(ev: KeyboardEvent) => void>(() => {})
  const altUpHandler = useRef<(ev: KeyboardEvent) => void>(() => {})

  keyHandler.current = (ev: KeyboardEvent) => {
    if (document.querySelector('[role="dialog"][aria-modal="true"]:not(dialog:not([open]))') && !warehouseOpen && !helpOpen && !library && !parallelOpen) {
      return
    }
    if (ev.key === 'Alt' && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
      altSolo.current = true
      return
    }
    altSolo.current = false
    if (warehouseOpen) {
      if (ev.key === 'Escape') closeWarehouse()
      return
    }
    if (parallelOpen) {
      if (ev.key === 'Escape') closeParallel()
      return
    }
    if (helpOpen) {
      if (ev.key === 'Escape') setHelpOpen(false)
      return
    }
    if (ev.key === 'Escape') {
      if (library || labs || catalog) {
        showLibrary(false)
        showLabs(false)
        showCatalog(false)
        return
      }
      if (report) {
        showChecks(false)
        showReport(false)
        return
      }
      if (outside) {
        restoreIsolation()
        return
      }
      choose('select')
      pick([])
      return
    }
    if (!labs && !library && ev.key === 'F10') {
      ev.preventDefault()
      if (!ev.repeat) openAnalysis()
      return
    }
    if (
      labs ||
      library ||
      ev.target instanceof HTMLInputElement ||
      ev.target instanceof HTMLTextAreaElement ||
      ev.target instanceof HTMLSelectElement
    ) {
      return
    }
    if (ev.key === '?' || (ev.key === '/' && ev.shiftKey)) {
      ev.preventDefault()
      setHelpOpen(true)
      return
    }
    const key = ev.key.toLowerCase()
    if (ev.repeat) return

    if (ev.ctrlKey || ev.metaKey) {
      if (!['s', 'z', 'y', 'c', 'v', 'a', 'r'].includes(key)) return
      ev.preventDefault()
      if (key === 's') save(!ev.shiftKey && Boolean(selected.length), ev.shiftKey)
      if (key === 'r') setYaw((yaw + 1) % 4)
      if (key === 'z') {
        if (ev.shiftKey) redo()
        else undo()
      }
      if (key === 'y') redo()
      if (key === 'c') copy()
      if (key === 'v') pasteFromClipboard(clipboard)
      if (key === 'a') pick(doc.entityOrder)
      return
    }

    if (['f1', 'f2', 'f8', 'f9', 'f10', 'f11', 'home', 'tab', ' '].includes(key)) ev.preventDefault()
    if (key === 'f8') {
      continueBreakpoint()
      return
    }
    if (key === 'z') {
      if (!catalog) markGuide('built')
      showCatalog(!catalog)
    }
    if (/^[1-6]$/.test(key)) {
      const i = Number(key) - 1
      const hovered = document.querySelector<HTMLElement>('.cards button[data-hover]')?.dataset.device
      if (hovered && catalog) pin(hovered, i)
      else if (hot[i]) choose(hot[i])
      else {
        markGuide('built')
        showCatalog(true)
      }
    }
    if (catalog) return
    if (key === 'f1') {
      markGuide('analyzed')
      showLibrary(true)
    }
    if (key === 'f2') {
      markGuide('visualized')
      setLayer((layer + 1) % 3)
    }
    if (key === 'f9') {
      markGuide('analyzed')
      showLabs(true)
    }
    if (key === 'f11') {
      const desktop = getDesktopBridge()
      if (desktop) desktop.postMessage('fullscreen')
      else if (document.fullscreenElement) void document.exitFullscreen()
      else void document.documentElement.requestFullscreen()
    }
    if (!stamp && (key === 'delete' || key === 'f')) remove()
    if (key === 'm' && chosen.length) choose('move')
    if (key === 'tab' && !stamp) mode()
    if (key === 'r') rotate()
    if (key === 'i') {
      const targetId = hoveredIdRef.current ?? (chosen.length === 1 ? chosen[0].id : undefined)
      if (targetId) eyedrop(targetId)
    }
    if (key === 'home') centerAll()
    if (key === 'e') choose('belt')
    if (key === 'q') choose('pipe')
    if (key === 'x') choose(tool === 'box' ? 'select' : 'box')
    if (key === 'v') choose('select')
    if ((key === ',' || key === '.') && result) {
      const maxTick = latestTick ?? 0
      followRef.current = false
      play(false)
      setWatch(true)
      seek(Math.max(0, Math.min(maxTick, index + (key === '.' ? 1 : -1))))
      markGuide('scrubbed')
    }
    if (key === ' ' && result) {
      followRef.current = false
      setWatch(true)
      if (index === latestTick) seek(0)
      play(!playing)
      markGuide('scrubbed')
    }
  }

  altUpHandler.current = (ev: KeyboardEvent) => {
    if (ev.key === 'Alt' && altSolo.current) {
      altSolo.current = false
      if (
        !warehouseOpen &&
        !helpOpen &&
        !labs &&
        !library &&
        !catalog &&
        !parallelOpen &&
        !(ev.target instanceof HTMLInputElement) &&
        !(ev.target instanceof HTMLTextAreaElement) &&
        !(ev.target instanceof HTMLSelectElement)
      ) {
        toggleOverlay()
      }
    }
  }

  useEffect(() => {
    const down = (ev: KeyboardEvent) => keyHandler.current(ev)
    const up = (ev: KeyboardEvent) => altUpHandler.current(ev)
    const cancelAlt = () => {
      altSolo.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('pointerdown', cancelAlt)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('pointerdown', cancelAlt)
    }
  }, [c])
}
