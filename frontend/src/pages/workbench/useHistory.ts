import { useEffect, useMemo, useState } from 'react'
import type { Blueprint, Catalog, Entity } from '../../api/model'
import type { DialogContextValue } from '../../components/DialogHost'
import { diagnose, isCore } from './bases'
import { baseId, isWire, label } from './catalog'
import { bounds, duplicate, overlap, put, subgraph } from './geometry'
import type { GuideSignals } from './Onboarding'
import {
  readBlueprintFromSystemClipboard,
  writeBlueprintToSystemClipboard,
} from './useShortcuts'

export type DesktopBridge = {
  postMessage: (msg: string) => void
}

export function getDesktopBridge(): DesktopBridge | undefined {
  return (window as Window & { chrome?: { webview?: DesktopBridge } }).chrome?.webview
}

export function useHistory({
  c,
  initialDoc,
  isBaseLayer,
  hasDirtyLayer,
  tool,
  setTool,
  turn,
  rotateTool,
  choose,
  pick,
  setWatch,
  play,
  closeModals,
  markGuide,
  dialog,
  onInvalidate,
  tell,
}: {
  c: Catalog
  initialDoc: Blueprint
  isBaseLayer: () => boolean
  hasDirtyLayer: boolean
  tool: string
  setTool: (id: string) => void
  turn: number
  rotateTool: (deg: number) => void
  choose: (id: string) => void
  pick: (ids: string[]) => void
  setWatch: (v: boolean) => void
  play: (v: boolean) => void
  closeModals: () => void
  markGuide: (k: keyof GuideSignals) => void
  dialog: DialogContextValue
  onInvalidate: () => void
  tell: (msg: string) => void
}) {
  const [doc, setDoc] = useState<Blueprint>(initialDoc)
  const [past, setPast] = useState<Blueprint[]>([])
  const [future, setFuture] = useState<Blueprint[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [dirty, setDirty] = useState(false)
  const [clipboard, setClipboard] = useState<Blueprint>()
  const [hot, pinHot] = useState<string[]>(() => {
    try {
      const x = JSON.parse(localStorage.getItem('aic.hot') ?? 'null')
      if (Array.isArray(x) && x.length === 6) return x.map((k) => (c.defs[k] ? k : ''))
    } catch {}
    return ['furnance_1', 'grinder_1', 'storager_1', 'power_diffuser_1', 'unloader_1', 'loader_1']
  })

  const es = useMemo(() => doc.entityOrder.map((k) => doc.entities[k]).filter(Boolean), [doc])
  const chosen = useMemo(() => selected.map((k) => doc.entities[k]).filter(Boolean), [selected, doc])

  useEffect(() => {
    getDesktopBridge()?.postMessage(dirty || hasDirtyLayer ? 'dirty' : 'clean')
  }, [dirty, hasDirtyLayer])

  useEffect(() => {
    if (!dirty && !hasDirtyLayer) return
    const leave = (ev: BeforeUnloadEvent) => ev.preventDefault()
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [dirty, hasDirtyLayer])

  function apply(next: Blueprint, ids = selected) {
    onInvalidate()
    setDoc(next)
    if (isBaseLayer()) {
      const changed = diagnose(c, next, true).find((p) => p.id && ids.includes(p.id))
      if (changed) tell(changed.message)
    }
    setDirty(true)
    setSelected(ids.filter((id) => Object.hasOwn(next.entities, id)))
  }

  function edit(next: Blueprint, ids = selected) {
    if (isBaseLayer() && Object.values(next.entities).filter(isCore).length !== 1) {
      tell('每个基地只能且必须有一个协议核心，可移动或旋转')
      return
    }
    setPast((prev) => [...prev.slice(-49), doc])
    setFuture([])
    apply({ ...next, updatedAt: new Date().toISOString() }, ids)
  }

  function undo() {
    if (!past.length) return
    const prev = past.at(-1)!
    setFuture([doc, ...future])
    setPast(past.slice(0, -1))
    apply(restoreRevision(prev))
  }

  function redo() {
    if (!future.length) return
    const next = future[0]
    setPast([...past, doc])
    setFuture(future.slice(1))
    apply(restoreRevision(next))
  }

  function restoreRevision(snapshot: Blueprint) {
    return snapshot.blueprintId === doc.blueprintId
      ? snapshot
      : { ...snapshot, blueprintId: doc.blueprintId, name: doc.name, createdAt: doc.createdAt }
  }

  function pin(id: string, n?: number) {
    const next = hot.slice()
    const idx = n ?? (next.includes('') ? next.indexOf('') : 5)
    next[idx] = id
    pinHot(next)
    try {
      localStorage.setItem('aic.hot', JSON.stringify(next))
    } catch {}
    tell(id ? `${label(c, id)} · 快捷键 ${idx + 1}` : '快捷槽已清空')
  }

  function deploy(part: Blueprint, targetBase = isBaseLayer()) {
    let payload = part
    if (targetBase && Object.values(payload.entities).some(isCore)) {
      payload = subgraph(
        payload,
        payload.entityOrder.filter((k) => !isCore(payload.entities[k])),
      )
    }
    setWatch(false)
    play(false)
    closeModals()
    pick([])
    if (!payload.entityOrder.length) return tell('没有可摆放的实体')
    setClipboard(payload)
    choose('paste')
    tell('移动到放置位置，单击部署 · 右键取消')
  }

  function rotated(list: Entity[]) {
    const group = bounds(c, list)
    return list.map((e) => {
      const b = bounds(c, [e])
      return {
        ...e,
        rotation: (e.rotation + 90) % 360,
        position: { x: group.x + group.h - (b.y - group.y) - b.h, y: group.y + b.x - group.x },
      }
    })
  }

  function place(list: Entity[], moving: boolean, keepTool = false) {
    if (!list.length) return
    if (tool === 'paste' && clipboard && !moving) {
      const copyPart = duplicate(doc, put(clipboard, list), { x: 0, y: 0 })
      const conflict = overlap(c, Object.values(copyPart.doc.entities), new Set(copyPart.ids))
      if (conflict) return tell(conflict)
      edit(copyPart.doc, copyPart.ids)
      if (!keepTool) choose('select')
      return
    }
    const next = put(doc, list)
    const problem = overlap(
      c,
      next.entityOrder.map((k) => next.entities[k]),
      new Set(list.map((e) => e.id)),
    )
    if (problem) return tell(problem)
    edit(next, list.map((e) => e.id))
    markGuide('built')
    if (tool === 'move' || (!moving && !keepTool && !['pipe', 'belt'].includes(tool))) choose('select')
  }

  function rotate() {
    if (tool !== 'select' && tool !== 'box') return rotateTool((turn + 90) % 360)
    if (chosen.length) place(rotated(chosen), true)
  }

  function remove() {
    const ids = selected.filter((id) => !isBaseLayer() || !isCore(doc.entities[id]))
    if (ids.length) edit(put(doc, [], ids), [])
    if (ids.length < selected.length) tell('协议核心已保留，可移动或旋转')
  }

  function copy() {
    if (!chosen.length) return
    const part = subgraph(doc, selected)
    void writeBlueprintToSystemClipboard(part)
    deploy(part)
  }

  function pasteFromClipboard(fallback?: Blueprint) {
    void readBlueprintFromSystemClipboard(c).then((sys) => {
      const target = sys ?? fallback
      if (target) deploy(target)
    })
  }

  async function switchMode() {
    const e = chosen[0]
    const id = c.defs[tool] ? tool : e?.definitionId
    if (!id) return
    const list = c.definitions.filter((d) => baseId(d.id) === baseId(id))
    if (list.length < 2) return tell('当前设备无其他工作模式')
    const next = list[(list.findIndex((d) => d.id === id) + 1) % list.length].id
    if (c.defs[tool]) setTool(next)
    else if (chosen.length === 1) {
      if (Object.keys(e.config).length) {
        const ok = await dialog.confirm({
          title: '切换工作模式',
          message: '切换模式将重置本设备配置，是否继续？',
        })
        if (!ok) return
      }
      place([{ ...e, definitionId: next, config: {} }], true)
    }
  }

  function eyedrop(id: string) {
    const e = doc.entities[id]
    if (!e) return
    if (isWire(e.definitionId)) {
      choose(e.definitionId.startsWith('pipe') ? 'pipe' : 'belt')
      tell('已吸取 ' + (e.definitionId.startsWith('pipe') ? '管道工具' : '传送带工具'))
      return
    }
    if (!c.defs[e.definitionId]) return
    choose(e.definitionId)
    rotateTool(e.rotation % 360)
    tell(`已吸取 ${label(c, e.definitionId)}（${e.rotation % 360}°）`)
  }

  const rawStamp =
    tool === 'move'
      ? chosen
      : tool === 'paste' && clipboard
        ? clipboard.entityOrder.map((id) => clipboard.entities[id])
        : undefined
  const stamp = rawStamp && Array.from({ length: turn / 90 }).reduce<Entity[]>(rotated, rawStamp)

  return {
    doc,
    setDoc,
    past,
    setPast,
    future,
    setFuture,
    selected,
    setSelected,
    dirty,
    setDirty,
    es,
    chosen,
    clipboard,
    hot,
    stamp,
    apply,
    edit,
    undo,
    redo,
    pin,
    deploy,
    place,
    rotate,
    remove,
    copy,
    pasteFromClipboard,
    switchMode,
    eyedrop,
  }
}
