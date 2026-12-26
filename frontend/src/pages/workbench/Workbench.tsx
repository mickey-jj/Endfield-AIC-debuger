import { WarehouseEditor } from './WarehouseEditor'
import { compose, type Trial } from './experiment'
import { Comparison } from './Comparison'
import { vent } from './resources'
import { useFrames } from './useFrames'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BoxSelect,
  Cable,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Hexagon,
  PanelTopOpen,
  Layers,
  Plus,
  Play,
  Redo2,
  RotateCw,
  Route,
  Save,
  Square,
  Trash2,
  Undo2,
  X,
  Zap,
} from 'lucide-react'
import { blueprintSchema, type Catalog, type Entity, type Blueprint, type Replay } from '../../api/model'
import {
  NormalizeIndustrialBlueprintMessage,
  ImportLayoutMessage,
  ReplayIndustrialMessage,
} from '../../apis/simulation/messages'
import { bounds, duplicate, overlap, put, subgraph } from './geometry.ts'
import { isCore, baseDoc, basesKey, readBases, diagnose } from './bases'
import { combine } from './cases'
import { inspectSelection } from './debug.ts'
import { baseId, humanBase, isWire, label } from './catalog'
import { Board } from './Board'
import { Inspector, Report, Art } from './Inspector'
import { CatalogPanel, Library } from './Library'
import { Player } from './Player'
import { Experiments } from './Experiments'
import { ParallelStudio } from './ParallelStudio'
import type { BlueprintGroup } from './blueprints'
import {
  GuidePanel,
  ShortcutHelp,
  readGuideMode,
  writeGuideMode,
  type GuideMode,
  type GuideSignals,
} from './Onboarding'

type Run =
  | { kind: 'idle' }
  | { kind: 'busy'; result?: Replay; isolated: boolean; seconds: number }
  | { kind: 'error'; issues: string[] }
  | { kind: 'ready'; result: Replay; isolated: boolean }
type Session = {
  trial?: Trial
  doc: Blueprint
  past: Blueprint[]
  future: Blueprint[]
  run: Run
  index: number
  controller: AbortController | null
  seconds: number
  selected: string[]
  dirty: boolean
  yaw: number
  layer: number
  watch: boolean
}
function session(doc: Blueprint): Session {
  return {
    doc,
    past: [],
    future: [],
    run: { kind: 'idle' },
    index: 0,
    controller: null,
    seconds: 30,
    selected: [],
    dirty: false,
    yaw: 0,
    layer: 0,
    watch: false,
  }
}
const storage = 'aic.workbench.v7'
function drafts() {
  try {
    const value = JSON.parse(localStorage.getItem(storage) ?? '[]')
    return blueprintSchema.array().parse(Array.isArray(value) ? value : [value])
  } catch {
    return []
  }
}
function download(doc: Blueprint) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = doc.name + '.json'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
export function Workbench({ c }: { c: Catalog }) {
  const [saved, setSaved] = useState(drafts)
  const [bases, setBases] = useState(() => readBases(c))
  const root = bases.find((d) => d.baseId === localStorage.getItem('aic.base')) ?? bases[0]
  const [stack, setStack] = useState<Session[]>(() =>
    saved[0] && localStorage.getItem('aic.last') !== 'base' ? [session(root)] : [],
  )
  const base = !stack.length
  const trial = stack.at(-1)?.trial
  const [rate, setRate] = useState(120)
  const [doc, setDoc] = useState(() => (base ? root : saved[0])),
    [past, undoStack] = useState<Blueprint[]>([]),
    [future, redoStack] = useState<Blueprint[]>([])
  const [catalog, showCatalog] = useState(false),
    [layer, setLayer] = useState(0),
    [yaw, setYaw] = useState(0)
  const [speed, setSpeed] = useState(5),
    [watch, setWatch] = useState(false)
  const [hot, pinHot] = useState<string[]>(() => {
    try {
      const x = JSON.parse(localStorage.getItem('aic.hot') ?? 'null')
      if (Array.isArray(x) && x.length === 6) return x.map((k) => (c.defs[k] ? k : ''))
    } catch {}
    return ['furnance_1', 'grinder_1', 'storager_1', 'power_diffuser_1', 'unloader_1', 'loader_1']
  })
  const [clipboard, setClipboard] = useState<Blueprint>()
  const [outside, remember] = useState<{ run: Run; index: number; controller: AbortController | null }>()
  const [analysis, analyze] = useState(false)
  const [selected, select] = useState<string[]>([]),
    [tool, setTool] = useState('select'),
    [turn, rotateTool] = useState(0)
  const [focus, center] = useState<{ id?: string }>({}),
    [power, togglePower] = useState(false),
    [overlayIcons, setOverlayIcons] = useState(() => localStorage.getItem('aic.overlay') !== '0'),
    [library, showLibrary] = useState(false)
  const [seconds, duration] = useState(30),
    [run, setRun] = useState<Run>({ kind: 'idle' }),
    [index, seek] = useState(0),
    [playing, play] = useState(false)
  const [report, showReport] = useState(false),
    [notice, tell] = useState(''),
    [dirty, setDirty] = useState(false)
  const [warehouseOpen, showWarehouse] = useState(false)
  const [labs, showLabs] = useState(false)
  const [parallelOpen, setParallelOpen] = useState(false)
  const [parallelGroup, setParallelGroup] = useState<BlueprintGroup | undefined>()
  const [pending, setPending] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [guideMode, setGuideMode] = useState<GuideMode>(readGuideMode)
  const [guideStep, setGuideStep] = useState(0)
  const [guideSignals, setGuideSignals] = useState<GuideSignals>({
    simulated: false,
    scrubbed: false,
    inspected: false,
    built: false,
    visualized: false,
    analyzed: false,
  })
  const [interiorOpen, setInteriorOpen] = useState<{ id: string; seq: number }>({ id: '', seq: 0 })
  const hoveredId = useRef<string | undefined>(undefined)
  const altSolo = useRef(false)
  const revision = useRef(0),
    active = useRef<AbortController | null>(null),
    file = useRef<HTMLInputElement>(null)
  function markGuide(k: keyof GuideSignals) {
    setGuideSignals((prev) => (prev[k] ? prev : { ...prev, [k]: true }))
  }
  function toggleOverlay() {
    setOverlayIcons((prev) => {
      const next = !prev
      try {
        localStorage.setItem('aic.overlay', next ? '1' : '0')
      } catch {}
      tell(next ? '画布信息透视已开启（显示配方与物品图标）' : '画布信息透视已关闭')
      return next
    })
    markGuide('visualized')
  }
  const es = useMemo(() => doc.entityOrder.map((k) => doc.entities[k]), [doc])
  const issues = useMemo(() => {
    if (!trial) return diagnose(c, doc, base)
    try {
      return diagnose(c, compose(c, trial, doc), trial.strict)
    } catch (err) {
      return [{ id: undefined, message: (err as Error).message }]
    }
  }, [c, doc, base, trial])
  const [checks, showChecks] = useState(false)
  const region = base ? c.baseDefinitions.find((b) => b.id === doc.baseId) : undefined
  const allBases = useMemo(
    () => (base ? bases.map((d) => (d.baseId === doc.baseId ? doc : d)) : bases),
    [doc, bases, base],
  )
  useEffect(() => {
    if (!base) return
    try {
      localStorage.setItem(basesKey, JSON.stringify(allBases))
      localStorage.setItem('aic.base', doc.baseId)
      localStorage.setItem('aic.last', 'base')
    } catch {
      tell('基地保存失败，存储空间不足，请导出蓝图')
    }
  }, [base, allBases])
  const chosen = selected.map((k) => doc.entities[k]).filter(Boolean)
  const desktop = (window as Window & { chrome?: { webview?: { postMessage: (s: string) => void } } }).chrome
    ?.webview
  useEffect(() => {
    desktop?.postMessage(dirty || stack.some((s) => s.dirty) ? 'dirty' : 'clean')
  }, [dirty, stack])
  const stats = useMemo(
    () => (analysis && selected.length ? inspectSelection(c, doc, selected) : undefined),
    [analysis, selected, doc],
  )
  const follow = useRef(false)
  const result = run.kind === 'ready' || run.kind === 'busy' ? run.result : undefined,
    latest = result?.latest
  const { frame, frames } = useFrames(result, index)
  const busy = run.kind === 'busy'
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => tell(''), 4900)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (!dirty && !stack.some((s) => s.dirty)) return
    const leave = (ev: BeforeUnloadEvent) => ev.preventDefault()
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [dirty, stack])
  const workers = useRef(new Set<AbortController>())
  useEffect(() => () => workers.current.forEach((w) => w.abort()), [])
  function invalidate(keep = false) {
    if (!keep) outside?.controller?.abort()
    active.current?.abort()
    active.current = null
    revision.current++
    play(false)
    seek(0)
    setRun({ kind: 'idle' })
    remember(undefined)
    setWatch(false)
    showReport(false)
    showChecks(false)
    tell('')
  }
  function choose(id: string) {
    showCatalog(false)
    if (id !== 'select' && id !== 'move' && id !== 'paste') {
      pick([])
    }
    if (id !== 'select' && id !== 'box') setWatch(false)
    if (id === 'belt' || id === 'pipe') markGuide('visualized')
    else if (id !== 'select' && id !== 'box') markGuide('built')
    setTool(id)
    if (base && c.defs[id]?.tags.includes('InnerRingNotAllowed')) center({ id: '@ring' })
    rotateTool(0)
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
    tell('已吸取 ' + label(c, e.definitionId) + '（' + (e.rotation % 360) + '°）')
  }
  function openDeviceInterior(id: string) {
    pick([id])
    choose('select')
    markGuide('inspected')
    setInteriorOpen((prev) => ({ id, seq: prev.seq + 1 }))
  }
  function pick(ids: string[]) {
    analyze(false)
    select(ids)
    showReport(false)
    showChecks(false)
    if (ids.length) markGuide('inspected')
  }
  function apply(next: Blueprint, ids = selected) {
    invalidate()
    setDoc(next)
    if (base) {
      const changed = diagnose(c, next, true).find((p) => p.id && ids.includes(p.id))
      if (changed) tell(changed.message)
    }
    setDirty(true)
    select(ids.filter((id) => Object.hasOwn(next.entities, id)))
  }
  function edit(next: Blueprint, ids = selected) {
    if (base && Object.values(next.entities).filter(isCore).length !== 1)
      return tell('每个基地只能且必须有一个协议核心，可移动或旋转')
    undoStack([...past.slice(-49), doc])
    redoStack([])
    apply({ ...next, updatedAt: new Date().toISOString() }, ids)
  }
  function undo() {
    if (!past.length) return
    redoStack([doc, ...future])
    undoStack(past.slice(0, -1))
    apply(past.at(-1)!)
  }
  function redo() {
    if (!future.length) return
    undoStack([...past, doc])
    redoStack(future.slice(1))
    apply(future[0])
  }
  function pin(id: string, n?: number) {
    const next = hot.slice()
    const index = n ?? (next.includes('') ? next.indexOf('') : 5)
    next[index] = id
    pinHot(next)
    localStorage.setItem('aic.hot', JSON.stringify(next))
    tell(id ? label(c, id) + ' · 快捷键 ' + (index + 1) : '快捷槽已清空')
  }
  function save(part = false) {
    const entry =
      part && selected.length
        ? { ...subgraph(doc, selected), name: doc.name + ' · 选区', blueprintId: crypto.randomUUID() }
        : doc
    if (!doc.name.trim()) {
      tell('请先填写蓝图名称')
      return
    }
    const existing = saved.find((d) => d.name === entry.name)
    if (existing && existing.blueprintId !== entry.blueprintId && !confirm('已存在同名草稿，覆盖它？')) return
    const next = [entry, ...saved.filter((d) => d.name !== entry.name)]
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setSaved(next)
      if (!base && !part) localStorage.setItem('aic.last', 'draft')
      if (entry === doc) setDirty(false)
      tell('已保存到本机蓝图库')
    } catch {
      tell('本地存储空间不足，请导出蓝图')
    }
  }
  function deleteDraft(blueprintId: string) {
    const next = saved.filter((d) => String(d.blueprintId ?? d.name) !== blueprintId)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setSaved(next)
      tell('已删除草稿')
    } catch {}
  }
  function renameDraft(blueprintId: string, name: string) {
    const next = saved.map((d) => (String(d.blueprintId ?? d.name) === blueprintId ? { ...d, name } : d))
    try {
      localStorage.setItem(storage, JSON.stringify(next))
      setSaved(next)
      tell('草稿已重命名为 ' + name)
    } catch {}
  }
  function switchBase(id: string) {
    if (!base || !id) return
    if (id === 'joint') {
      if (allBases.some((b) => diagnose(c, b, true).length)) return tell('请先处理各基地的合规问题')
      open(combine(c, allBases))
      return
    }
    const next = allBases.find((d) => d.baseId === id) ?? baseDoc(id)
    setBases(allBases.includes(next) ? allBases : [...allBases, next])
    resetDoc(next)
  }
  function resume(stamp = false) {
    const parent = stack.at(-1)
    if (!parent || (!stamp && dirty && !confirm('返回会丢弃本层未保存的编辑，继续？'))) return
    invalidate()
    active.current = parent.controller
    setStack(stack.slice(0, -1))
    setDoc(parent.doc)
    undoStack(parent.past)
    redoStack(parent.future)
    setDirty(parent.dirty)
    setYaw(parent.yaw)
    setLayer(parent.layer)
    duration(parent.seconds)
    setRun(parent.run)
    seek(parent.index)
    setWatch(parent.watch)
    center({})
    pick(parent.selected)
    choose('select')
    showChecks(false)
    if (stamp) deploy(doc, stack.length === 1)
  }
  function open(next: Blueprint, warnings: string[] = [], nested = true, experiment?: Trial) {
    const unknown = next.entityOrder.find((k) => !Object.hasOwn(c.defs, next.entities[k].definitionId))
    if (unknown) {
      tell('未知设备 ' + next.entities[unknown].definitionId)
      showLibrary(false)
      showLabs(false)
      return
    }
    if (base || nested || trial) {
      if (stack.length >= 8) {
        showLibrary(false)
        showLabs(false)
        tell('独立调试最多 8 层，请先返回上层')
        return
      }
      const retain = run.kind === 'ready' && !outside
      setStack([
        ...stack,
        {
          trial: experiment,
          doc,
          past,
          future,
          run: retain ? run : { kind: 'idle' },
          controller: retain ? active.current : null,
          index: retain ? index : 0,
          dirty,
          selected,
          yaw,
          layer,
          seconds,
          watch: retain && watch,
        },
      ])
      if (retain) active.current = null
      if (base) setBases(allBases)
    } else if (dirty && !confirm('导入会替换本层未保存的编辑，继续？')) return
    resetDoc(next)
    if (warnings.length) alert(warnings.join('\n'))
    return true
  }
  function resetDoc(next: Blueprint) {
    if (typeof next.aicRunSeconds === 'number' && [150, 240, 360, 630].includes(next.aicRunSeconds))
      duration(next.aicRunSeconds)
    showChecks(false)
    apply(next, [])
    undoStack([])
    redoStack([])
    center({})
    setYaw(0)
    setLayer(0)
    choose('select')
    showLibrary(false)
    setDirty(false)
    showLabs(false)
    setGuideMode((m) => (m === 'open' ? 'minimized' : m))
  }
  function deploy(part: Blueprint, targetBase = base) {
    if (targetBase && Object.values(part.entities).some(isCore))
      part = subgraph(
        part,
        part.entityOrder.filter((k) => !isCore(part.entities[k])),
      )
    setWatch(false)
    play(false)
    showLibrary(false)
    showLabs(false)
    pick([])
    if (!part.entityOrder.length) return tell('没有可摆放的实体')
    setClipboard(part)
    choose('paste')
    tell('移动到放置位置，单击部署 · 右键取消')
  }
  useEffect(() => {
    if (pending) {
      setPending(false)
      void simulate()
    }
  }, [pending])
  async function load(source: File | string, placeIt = false, fullOutput?: string) {
    const version = revision.current
    try {
      const data =
        typeof source === 'string'
          ? await (await fetch('/' + source)).json()
          : JSON.parse((await source.text()).replace(/^\uFEFF/, ''))
      const reply = await (
        data.schema === 1
          ? new ImportLayoutMessage(data)
          : new NormalizeIndustrialBlueprintMessage(data, version)
      ).send()
      if (version === revision.current) {
        if (fullOutput) {
          const branch = c.library.find((e) => e.url === source && e.mainOutputs[0] === fullOutput)?.terminal?.branch
          if (!branch) throw Error('蓝图缺少满仓转产配置')
          const copy = reply.blueprint
          const { stock, rates } = copy.aicWarehouse ?? { stock: {}, rates: {} }
          const opened = open({
            ...copy,
            name: copy.name + ' · 满仓转产' + label(c, branch.itemId),
            aicRunSeconds: branch.seconds,
            aicWarehouse: { ...copy.aicWarehouse, rates, stock: { ...stock, [fullOutput]: 90000 } },
          }, reply.warnings)
          if (opened) {
            duration(branch.seconds)
            setPending(true)
          }
        } else if (placeIt) deploy(reply.blueprint)
        else open(reply.blueprint, reply.warnings, typeof source === 'string')
      }
    } catch (err) {
      showLibrary(false)
      tell('导入失败 · ' + (err as Error).message)
    }
  }
  function place(list: Entity[], moving: boolean, keepTool = false) {
    if (!list.length) return
    if (tool === 'paste' && clipboard && !moving) {
      const copy = duplicate(doc, put(clipboard, list), { x: 0, y: 0 })
      const conflict = overlap(c, Object.values(copy.doc.entities), new Set(copy.ids))
      if (conflict) return tell(conflict)
      edit(copy.doc, copy.ids)
      if (!keepTool) choose('select')
      return
    }
    const next = put(doc, list)
    const problem = overlap(
      c,
      next.entityOrder.map((k) => next.entities[k]),
      new Set(list.map((e) => e.id)),
    )
    if (problem) {
      tell(problem)
      return
    }
    edit(
      next,
      list.map((e) => e.id),
    )
    markGuide('built')
    if (tool === 'move' || (!moving && !keepTool && !['pipe', 'belt'].includes(tool))) choose('select')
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
  function rotate() {
    if (tool !== 'select' && tool !== 'box') {
      rotateTool((turn + 90) % 360)
      return
    }
    if (!chosen.length) return
    place(rotated(chosen), true)
  }
  function remove() {
    const ids = selected.filter((id) => !base || !isCore(doc.entities[id]))
    if (ids.length) edit(put(doc, [], ids), [])
    if (ids.length < selected.length) tell('协议核心已保留，可移动或旋转')
  }
  function copy() {
    if (!chosen.length) return
    deploy(subgraph(doc, selected))
  }
  function mode() {
    const e = chosen[0]
    const id = c.defs[tool] ? tool : e?.definitionId
    if (!id) return
    const list = c.definitions.filter((d) => baseId(d.id) === baseId(id))
    if (list.length < 2) return tell('当前设备无其他工作模式')
    const next = list[(list.findIndex((d) => d.id === id) + 1) % list.length].id
    if (c.defs[tool]) setTool(next)
    else if (
      chosen.length === 1 &&
      (!Object.keys(e.config).length || confirm('切换模式将重置本设备配置，是否继续？'))
    )
      place([{ ...e, definitionId: next, config: {} }], true)
  }
  function restore() {
    if (!outside) return
    invalidate(true)
    active.current = outside.controller
    setRun(outside.run)
    seek(outside.index)
    setWatch(outside.run.kind === 'ready')
    analyze(false)
  }
  function locate(id: string, n?: number) {
    pick([id])
    center({ id })
    choose('select')
    if (n !== undefined) {
      play(false)
      seek(n)
    }
  }
  function startTrial(ids: string[]) {
    if (run.kind !== 'ready' || run.isolated || trial || outside || !run.result.latest) return
    const reference = run.result
    const part = subgraph(doc, ids)
    if (
      open(
        { ...part, name: doc.name + ' · 方案 B', blueprintId: crypto.randomUUID(), aicAreas: undefined },
        [],
        true,
        { reference, original: doc, members: part.entityOrder, strict: base },
      )
    ) {
      duration(run.result.latest.elapsedSimulationSeconds)
      setPending(true)
    }
  }
  async function simulate(isolated = false) {
    const scope = isolated ? inspectSelection(c, doc, selected, rate) : undefined
    let blueprint = scope?.isolated ?? doc
    if (trial && !isolated) {
      try {
        blueprint = compose(c, trial, doc)
      } catch (e) {
        tell((e as Error).message)
        return
      }
    }
    if (!isolated && (base || trial?.strict) && issues.length) {
      showChecks(true)
      showReport(true)
      tell('合规检查未通过，请定位问题')
      return
    }
    if (!isolated && outside) remember(undefined)
    if (!blueprint.entityOrder.length) {
      tell('请先放置设备')
      return
    }
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 536870911) {
      tell('时长应为 1 至 536870911 的整数秒')
      return
    }
    const parent = outside ?? { run, index, controller: active.current }
    if (isolated && !outside) active.current = null
    invalidate(isolated)
    const controller = new AbortController()
    active.current = controller
    workers.current.add(controller)
    controller.signal.addEventListener('abort', () => workers.current.delete(controller), { once: true })
    if (isolated) remember(parent)
    follow.current = false
    setWatch(true)
    showCatalog(false)
    markGuide('simulated')
    if (scope?.warnings.length) tell(scope.warnings.join(' · '))
    setRun({ kind: 'busy', isolated, seconds })
    try {
      const res = await new ReplayIndustrialMessage(
        blueprint,
        seconds,
        revision.current,
        (trial?.strict ?? base) && !isolated,
        c,
      ).send(controller.signal, (partial) => {
        if (controller.signal.aborted) return
        setRun({ kind: 'busy', result: partial, isolated, seconds })
        if (partial.latest?.tickNumber === 0) {
          play(true)
        }
        if (follow.current) seek(partial.latest!.tickNumber)
      })
      if (controller.signal.aborted) return
      if (res.verdict === 'Rejected') {
        play(false)
        seek(0)
        setRun({ kind: 'error', issues: res.issues })
        return
      }
      setRun({ kind: 'ready', result: res, isolated })
      if (trial && !isolated) showReport(true)
      if (follow.current) seek(res.latest!.tickNumber)
      if (res.issues.length) tell('有待核项，请查看产线概览')
    } catch (err) {
      if (!controller.signal.aborted) {
        play(false)
        seek(0)
        setRun({ kind: 'error', issues: [(err as Error).message] })
      }
    }
  }
  const keyHandler = useRef<(ev: KeyboardEvent) => void>(() => {})
  keyHandler.current = (ev: KeyboardEvent) => {
    if (ev.key === 'Alt' && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey) {
      altSolo.current = true
      return
    }
    altSolo.current = false
    if (warehouseOpen) {
      if (ev.key === 'Escape') showWarehouse(false)
      return
    }
    if (parallelOpen) {
      if (ev.key === 'Escape') setParallelOpen(false)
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
        restore()
        return
      }
      choose('select')
      pick([])
      return
    }
    if (
      labs ||
      library ||
      ev.target instanceof HTMLInputElement ||
      ev.target instanceof HTMLTextAreaElement ||
      ev.target instanceof HTMLSelectElement
    )
      return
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
      if (key === 's') save(!!selected.length)
      if (key === 'r') setYaw((yaw + 1) % 4)
      if (key === 'z') ev.shiftKey ? redo() : undo()
      if (key === 'y') redo()
      if (key === 'c') copy()
      if (key === 'v' && clipboard) choose('paste')
      if (key === 'a') pick(doc.entityOrder)
      return
    }
    if (['f1', 'f2', 'f9', 'f10', 'f11', 'home', 'tab', ' '].includes(key)) ev.preventDefault()
    if (key === 'z') {
      if (!catalog) markGuide('built')
      showCatalog(!catalog)
    }
    if (/^[1-6]$/.test(key)) {
      const i = Number(key) - 1,
        hovered = document.querySelector<HTMLElement>('.cards button[data-hover]')?.dataset.device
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
    if (key === 'f10') {
      showChecks(false)
      if (!report) markGuide('analyzed')
      showReport(!report)
    }
    if (key === 'f11') {
      if (desktop) desktop.postMessage('fullscreen')
      else if (document.fullscreenElement) void document.exitFullscreen()
      else void document.documentElement.requestFullscreen()
    }
    if (!stamp && (key === 'delete' || key === 'f')) remove()
    if (key === 'm' && chosen.length) choose('move')
    if (key === 'tab' && !stamp) mode()
    if (key === 'r') rotate()
    if (key === 'i') {
      const targetId = hoveredId.current ?? (chosen.length === 1 ? chosen[0].id : undefined)
      if (targetId) eyedrop(targetId)
    }
    if (key === 'home') center({})
    if (key === 'e') choose('belt')
    if (key === 'q') choose('pipe')
    if (key === 'x') choose(tool === 'box' ? 'select' : 'box')
    if (key === 'v') choose('select')
    if ((key === ',' || key === '.') && result) {
      const maxTick = latest?.tickNumber ?? 0
      follow.current = false
      play(false)
      setWatch(true)
      seek(Math.max(0, Math.min(maxTick, index + (key === '.' ? 1 : -1))))
      markGuide('scrubbed')
    }
    if (key === ' ' && result) {
      follow.current = false
      setWatch(true)
      if (index === latest?.tickNumber) seek(0)
      play(!playing)
      markGuide('scrubbed')
    }
  }
  const altUpHandler = useRef<(ev: KeyboardEvent) => void>(() => {})
  altUpHandler.current = (ev: KeyboardEvent) => {
    if (ev.key === 'Alt' && altSolo.current) {
      altSolo.current = false
      if (
        !warehouseOpen &&
        !helpOpen &&
        !labs &&
        !library &&
        !catalog &&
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
  }, [])
  const actions = [
    ['box', '框选 X', BoxSelect],
    ['belt', '传送带 E', Route],
    ['pipe', '管道 Q', Cable],
    [vent, '气矿', Hexagon],
  ] as const
  const hint =
    tool === vent
      ? '外圈放气矿 · 选中调速切气种'
      : tool === 'select'
        ? '左/右键平移 · 双击内部 · I 吸管 · Home 全图'
        : tool === 'box'
          ? '框选调试 · Shift 追加'
          : tool === 'move' || tool === 'paste'
            ? '单击放置 · Shift 连放 · 右键取消'
            : tool === 'pipe' || tool === 'belt'
              ? '拖动铺线 · 单击反向 · R 改弯'
              : label(c, tool) + ' · 单击放置 · Shift 连放 · R 旋转'
  const rawStamp =
    tool === 'move'
      ? chosen
      : tool === 'paste' && clipboard
        ? clipboard.entityOrder.map((id) => clipboard.entities[id])
        : undefined
  const stamp = rawStamp && Array.from({ length: turn / 90 }).reduce<Entity[]>(rotated, rawStamp)
  const canCompare = run.kind === 'ready' && !run.isolated && !trial && !outside
  const panel = report || (!catalog && chosen.length > 0 && !stamp)
  const canvasFaults = useMemo(() => {
    if (issues.length > 0) {
      const first = issues.find((p) => p.id && doc.entities[p.id])
      return {
        count: issues.length,
        level: 'critical' as const,
        reason: '合规异常',
        firstId: first?.id,
        firstTick: undefined as number | undefined,
      }
    }
    if (run.kind === 'ready' && result?.summary) {
      const entries = Object.entries(result.summary.machines).filter(([id]) => Boolean(doc.entities[id]))
      const powerFaults = entries
        .filter(([, m]) => m.power > 0)
        .sort((a, b) => (a[1].faults.power?.tick ?? 0) - (b[1].faults.power?.tick ?? 0))
      const blockedFaults = entries
        .filter(([, m]) => m.blocked > 0)
        .sort((a, b) => (a[1].faults.blocked?.tick ?? 0) - (b[1].faults.blocked?.tick ?? 0))
      const starvedFaults = entries
        .filter(([, m]) => m.producer && m.starved > 0)
        .sort((a, b) => (a[1].faults.starved?.tick ?? 0) - (b[1].faults.starved?.tick ?? 0))
      const uniqueIds = new Set([
        ...powerFaults.map(([id]) => id),
        ...blockedFaults.map(([id]) => id),
        ...starvedFaults.map(([id]) => id),
      ])
      if (uniqueIds.size > 0) {
        if (powerFaults.length > 0) {
          const [id, m] = powerFaults[0]
          return {
            count: uniqueIds.size,
            level: 'critical' as const,
            reason: '断电',
            firstId: id,
            firstTick: m.faults.power?.tick,
          }
        }
        if (blockedFaults.length > 0) {
          const [id, m] = blockedFaults[0]
          return {
            count: uniqueIds.size,
            level: 'warn' as const,
            reason: '输出堵塞',
            firstId: id,
            firstTick: m.faults.blocked?.tick,
          }
        }
        const [id, m] = starvedFaults[0]
        return {
          count: uniqueIds.size,
          level: 'warn' as const,
          reason: '输入缺料',
          firstId: id,
          firstTick: m.faults.starved?.tick,
        }
      }
    }
    return undefined
  }, [issues, run.kind, result, doc.entities])

  return (
    <div
      className={'app studio ' + (panel ? 'hasPanel ' : '') + (watch ? 'watch' : 'build')}
      data-run={run.kind}
      data-frames={latest ? latest.tickNumber + 1 : 0}
      data-tick={frame?.tickNumber ?? 0}
    >
      <header className="row">
        <div className="brand row">
          <Hexagon />
          <b>AIC</b>
        </div>
        <div className="title row">
          <input
            aria-label="蓝图名称"
            value={doc.name}
            onChange={(e) => edit({ ...doc, name: e.target.value })}
          />
          {dirty && <i />}
        </div>
        <button className="iconGhostBtn" title="保存草稿 Ctrl+S" onClick={() => save()}>
          <Save />
        </button>
        <button className="iconGhostBtn" title="导出蓝图" onClick={() => download(doc)}>
          <Download />
        </button>
        <div className="modeBar row">
          <button
            className={!watch && !report ? 'on' : ''}
            onClick={() => {
              setWatch(false)
              showReport(false)
              play(false)
              choose('select')
              pick([])
            }}
          >
            搭建
          </button>
          <button
            className={watch && !report ? 'on' : ''}
            onClick={() => {
              setWatch(true)
              showReport(false)
              showCatalog(false)
            }}
          >
            仿真
          </button>
          <button
            className={report ? 'on' : ''}
            title="工业简报 F10"
            onClick={() => {
              showChecks(false)
              if (!report) markGuide('analyzed')
              showReport(!report)
            }}
          >
            分析
          </button>
        </div>
        <button
          className="ghostBtn"
          onClick={() => {
            markGuide('analyzed')
            showLibrary(true)
          }}
          title="蓝图库与蓝图组 F1"
        >
          <FolderOpen />
          蓝图库
          <ChevronDown />
        </button>
        <button
          className="ghostBtn"
          onClick={() => {
            markGuide('analyzed')
            setParallelGroup(undefined)
            setParallelOpen(true)
          }}
          title="多基地并行仿真与仓储余量分析"
        >
          <Layers />
          并行
        </button>
        <button
          className="ghostBtn"
          onClick={() => {
            markGuide('analyzed')
            showLabs(true)
          }}
          title="基地与实验室 F9"
        >
          实验室
        </button>
        <button className="iconGhostBtn" title="操作指南与快捷键 ?" onClick={() => setHelpOpen(true)}>
          <CircleHelp />
        </button>
        <div className="duration row">
          <input
            aria-label="仿真秒数"
            disabled={busy || !!trial}
            type="number"
            value={seconds || ''}
            min={1}
            max={536870911}
            onChange={(e) => duration(+e.target.value)}
          />
          秒
        </div>
        <button className="primary" onClick={() => (busy ? invalidate() : simulate())}>
          {busy ? (
            <>
              <Square />
              停止仿真
            </>
          ) : (
            <>
              <Play fill="currentColor" />
              运行仿真
            </>
          )}
        </button>
        <input
          hidden
          type="file"
          accept=".json"
          ref={file}
          onChange={(e) => {
            const src = e.target.files?.[0]
            if (src) void load(src)
            e.target.value = ''
          }}
        />
      </header>

      {warehouseOpen && <WarehouseEditor c={c} doc={doc} close={() => showWarehouse(false)} apply={edit} />}
      {catalog && (
        <div className="shade catalogShade" onClick={() => showCatalog(false)}>
          <aside role="dialog" aria-label="制造目录" className="left" onClick={(ev) => ev.stopPropagation()}>
            <button className="catalogClose" title="关闭目录" onClick={() => showCatalog(false)}>
              <X />
            </button>
            <CatalogPanel c={c} tool={tool} choose={choose} pin={pin} />
          </aside>
        </div>
      )}
      <section className="stage">
        <div className="utility row">
          {base ? (
            <select aria-label="基地管理" value={doc.baseId} onChange={(e) => switchBase(e.target.value)}>
              {allBases.map((b) => (
                <option key={b.baseId} value={b.baseId}>
                  {humanBase(b.baseId)}
                </option>
              ))}
              <optgroup label="新建基地">
                {c.baseDefinitions
                  .filter((b) => !b.isDraft && !allBases.some((d) => d.baseId === b.id))
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      ＋ {humanBase(b.id)}
                    </option>
                  ))}
              </optgroup>
              {allBases.length > 1 && <option value="joint">全部联调 · {allBases.length} 基地</option>}
            </select>
          ) : (
            <>
              <button onClick={() => resume()}>返回上层 · {stack.length}/8</button>
              <button onClick={() => resume(true)}>摆放到上层</button>
            </>
          )}
          <button
            className={issues.length ? 'warn' : ''}
            title="合规检查"
            onClick={() => {
              showReport(true)
              showChecks(true)
              showCatalog(false)
            }}
          >
            合规 {issues.length || '✓'}
          </button>
          <button
            disabled={busy || !!trial || !!outside}
            title="初始库存与外部矿产量"
            onClick={() => {
              play(false)
              showWarehouse(true)
            }}
          >
            仓库
          </button>
          <button title="撤销" disabled={!past.length} onClick={undo}>
            <Undo2 />
          </button>
          <button title="重做" disabled={!future.length} onClick={redo}>
            <Redo2 />
          </button>
          <button
            title="供电覆盖"
            className={power ? 'active' : ''}
            onClick={() => {
              togglePower(!power)
              markGuide('visualized')
            }}
          >
            <Zap />
          </button>
          <button
            title="画布信息透视 Alt"
            className={overlayIcons ? 'active' : ''}
            onClick={toggleOverlay}
          >
            {overlayIcons ? <Eye /> : <EyeOff />}
          </button>
          <button
            title="物流分层 F2"
            onClick={() => {
              setLayer((layer + 1) % 3)
              markGuide('visualized')
            }}
          >
            <Layers />
            {['全部', '传送带', '管道'][layer]}
          </button>
        </div>
        {outside && (
          <button className="exitIsolation" onClick={restore}>
            退出隔离
          </button>
        )}
        {canvasFaults && !busy && (
          <button
            className={'canvasAlertPill ' + (canvasFaults.level === 'warn' ? 'warn' : '')}
            title="点击聚焦并选中首台异常设备"
            onClick={() => {
              if (canvasFaults.firstId) {
                locate(canvasFaults.firstId, canvasFaults.firstTick)
              } else {
                showChecks(true)
                showReport(true)
              }
            }}
          >
            <AlertTriangle />
            <span>
              发现 {canvasFaults.count} 处产线瓶颈（{canvasFaults.reason}）
            </span>
            <em>定位首台 →</em>
          </button>
        )}
        {watch && (
          <div className="streamInfo row" aria-live="off">
            <b>
              {run.kind === 'busy'
                ? '计算中'
                : run.kind === 'error'
                  ? '已拒绝'
                  : result
                    ? '已计算'
                    : '等待运行'}
            </b>
            {latest && (
              <>
                <span>
                  {latest.elapsedSimulationSeconds} / {seconds} s
                </span>
                <span>{latest ? latest.tickNumber + 1 : 0} 帧</span>
                <span>运输 {frame?.totalTransfers ?? 0} 次</span>
              </>
            )}
          </div>
        )}
        <Board
          c={c}
          region={region}
          warnings={issues}
          playing={playing}
          speed={speed}
          yaw={yaw}
          layer={layer}
          stamp={stamp}
          es={es}
          links={doc.slotLinks}
          selected={selected}
          tool={tool}
          turn={turn}
          frame={frame}
          power={power}
          overlayIcons={overlayIcons}
          focus={focus}
          setSelection={pick}
          place={place}
          cancel={() => choose('select')}
          notice={tell}
          inspect={openDeviceInterior}
          eyedrop={eyedrop}
          resetYaw={() => setYaw(0)}
          onHoverChange={(id) => {
            hoveredId.current = id
          }}
        />
        <GuidePanel
          mode={guideMode}
          setMode={setGuideMode}
          step={guideStep}
          setStep={setGuideStep}
          signals={guideSignals}
          suppressSpotlight={library || labs || catalog || warehouseOpen || helpOpen || parallelOpen}
          openHelp={() => setHelpOpen(true)}
          actions={{
            runSimulation: () => {
              if (!busy) void simulate()
            },
            focusSampleDevice: () => {
              const target =
                es.find((e) => e.definitionId === 'furnance_1') ??
                es.find((e) => !isWire(e.definitionId) && !isCore(e)) ??
                es[0]
              if (target) {
                if (selected.length === 1 && selected[0] === target.id) openDeviceInterior(target.id)
                else locate(target.id)
              }
            },
            openCatalog: () => {
              markGuide('built')
              setWatch(false)
              showCatalog(true)
            },
            toggleOverlay,
            openReport: () => {
              showChecks(false)
              showReport(true)
              markGuide('analyzed')
            },
          }}
        />
        <div className="status row">
          <i />{' '}
          {doc.aicAreas ? (
            <select
              className="areas"
              aria-label="切换联调基地"
              value=""
              onChange={(ev) => {
                const area = (doc.aicAreas as { ids: string[] }[])[Number(ev.target.value)]
                const id = area.ids.find((k) => doc.entities[k])
                if (id) locate(id)
              }}
            >
              <option disabled value="">
                联调基地
              </option>
              {(doc.aicAreas as { name: string }[]).map((a, i) => (
                <option key={i} value={i}>
                  {a.name}
                </option>
              ))}
            </select>
          ) : (
            humanBase(doc.baseId)
          )}{' '}
          <span>{es.length} 实体</span>
          {run.kind === 'busy' ? (
            <button
              className="ml-auto"
              onClick={() => {
                follow.current = true
                play(false)
                seek(latest?.tickNumber ?? 0)
              }}
            >
              跟随实时 · {latest?.elapsedSimulationSeconds ?? 0} / {run.seconds} s
            </button>
          ) : (
            <span className="ml-auto truncate">
              {run.kind === 'ready' && run.isolated
                ? '隔离回放 · 虚拟边界'
                : trial
                  ? '实录对比 · 只编辑选区，外部按原图运行'
                  : hint}
            </span>
          )}
        </div>
        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}
        {run.kind === 'error' && (
          <div className="toast failure" role="alert">
            <div className="row">
              <AlertTriangle />
              仿真未完成
              <button className="ml-auto" onClick={() => invalidate()}>
                <X />
              </button>
            </div>
            {run.issues.join(' · ')}
          </div>
        )}
      </section>
      {panel && (
        <aside className="right">
          <button className="closePanel" title="收起面板" onClick={() => pick([])}>
            <X />
          </button>
          <button
            className="summary row"
            onClick={() => {
              showChecks(false)
              showReport(!report)
            }}
          >
            <ChartNoAxesCombined />
            产线概览<span className="ml-auto">{report ? '收起' : '查看'}</span>
          </button>
          {!report && chosen.length > 0 && (
            <>
              <details className="trialTools shrink-0 order-last">
                <summary>选区调试</summary>
                {canCompare && (
                  <button
                    title="用原图的供电和物料条件对比选区改造前后的物流与产出"
                    className="secondary shrink-0"
                    onClick={() => startTrial(selected)}
                  >
                    实录对比
                  </button>
                )}
                <details className="shrink-0 px-3">
                  <summary>合成供料 · {rate} / 分</summary>
                  <input
                    aria-label="合成供料速度"
                    className="w-full"
                    type="range"
                    min={0}
                    max={120}
                    value={rate}
                    onChange={(e) => setRate(+e.target.value)}
                  />
                </details>
              </details>
            </>
          )}
          {report && checks && (
            <div className="scroll inspector">
              <h3>合规检查 · {issues.length}</h3>
              {!issues.length && <p>占格、存取线{base || trial?.strict ? '、边界和协议核心' : ''}检查通过</p>}
              {!base && !trial?.strict && <p>独立调试可运行局部结构，摆入基地后须通过基地检查。</p>}
              {issues.map((p, i) => (
                <button className="listEntry" key={i} onClick={() => p.id && locate(p.id)}>
                  {p.message}
                </button>
              ))}
              <button onClick={() => showChecks(false)}>查看统计</button>
            </div>
          )}
          {report && checks ? null : !report && chosen.length === 1 ? (
            <Inspector
              es={es}
              locate={locate}
              statistics={
                isCore(chosen[0])
                  ? () => {
                      showChecks(false)
                      showReport(true)
                      markGuide('analyzed')
                    }
                  : undefined
              }
              key={chosen[0].id}
              c={c}
              priority={result?.priorities?.[chosen[0].id]}
              e={chosen[0]}
              frame={frame}
              links={doc.slotLinks}
              setLinks={(slotLinks) => edit({ ...doc, slotLinks })}
              update={(e) => place([e], true)}
              remove={remove}
              rotate={rotate}
              focus={() => locate(selected[0])}
              openInteriorSeq={interiorOpen.id === chosen[0].id ? interiorOpen.seq : 0}
              onOpenInterior={() => markGuide('inspected')}
            />
          ) : (
            <div className="scroll inspector">
              {chosen.length > 1 && !report ? (
                <>
                  <h3>已选择 {chosen.length} 个实体</h3>
                  <p>
                    设备 {chosen.filter((e) => !isWire(e.definitionId)).length} · 额定需求{' '}
                    {chosen.reduce((s, e) => s + c.defs[e.definitionId].powerDemand, 0)} kW
                  </p>
                  <div className="row">
                    <button onClick={copy}>
                      <Copy />
                      复制
                    </button>
                    <button onClick={rotate}>
                      <RotateCw />
                    </button>
                    <button onClick={remove}>
                      <Trash2 />
                    </button>
                  </div>
                  <button onClick={() => analyze(!analysis)}>自动分析</button>
                  {stats && (
                    <section className="analysis">
                      <h3>选区边界</h3>
                      <p>
                        {stats.area.w} × {stats.area.h} · 紧凑度 {stats.compact}%
                      </p>
                      <p>
                        需求 {stats.power} kW · 供电设施 {stats.supplies}
                      </p>
                      <h3>配方净产耗 / 分</h3>
                      {!stats.net.length && <p>无已指定的生产配方</p>}
                      {stats.net.map(([id, n]) => (
                        <div key={id}>
                          {label(c, id)}　{n > 0 ? '+' : ''}
                          {+n.toFixed(2)}
                        </div>
                      ))}
                      <h3>跨界连接 {stats.crossings.length}</h3>
                      {stats.crossings.map((p, i) => (
                        <p key={i}>
                          ({p.cell.x},{p.cell.y}) {p.input ? '输入' : '输出'} ·{' '}
                          {p.item ? label(c, p.item) : p.pipe ? '管道' : '传送带'}
                        </p>
                      ))}
                      {stats.warnings.map((t, i) => (
                        <p className="warn" key={i}>
                          {t}
                        </p>
                      ))}
                    </section>
                  )}
                  <button disabled={busy} onClick={() => simulate(true)}>
                    隔离调试
                  </button>
                  <button onClick={() => download(subgraph(doc, selected))}>导出选区</button>
                  {chosen.map((e) => (
                    <button className="listEntry" key={e.id} onClick={() => locate(e.id)}>
                      {label(c, e.definitionId)} · {e.position.x}, {e.position.y}
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <h3>{doc.name}</h3>
                  <p>
                    {es.filter((e) => !isWire(e.definitionId)).length} 台设备 ·{' '}
                    {es.filter((e) => isWire(e.definitionId)).length} 格物流
                  </p>
                  <p>
                    {doc.slotLinks.length} 个槽位关联 · {c.standardTickRate} 拍/秒
                  </p>
                  {canCompare && <button onClick={() => startTrial(doc.entityOrder)}>全图对比</button>}
                  {trial && run.kind === 'ready' && !run.isolated && (
                    <Comparison
                      c={c}
                      trial={trial}
                      doc={doc}
                      result={run.result}
                      frame={frame ?? run.result.latest!}
                      jump={(n) => {
                        follow.current = false
                        play(false)
                        seek(n)
                      }}
                    />
                  )}
                  {result && frame && !trial ? (
                    <Report
                      c={c}
                      frame={frame}
                      replay={{ ...result, frames: frames! }}
                      locate={locate}
                      doc={doc.entities}
                    />
                  ) : (
                    <>
                      <p>
                        {trial ? '选择设备编辑，重新运行后对比。' : '点击设备定位，运行后可回看库存和堵塞。'}
                      </p>
                      {es
                        .filter((e) => !isWire(e.definitionId))
                        .map((e) => (
                          <button key={e.id} onClick={() => locate(e.id)}>
                            {label(c, e.definitionId)} · {e.id}
                          </button>
                        ))}
                    </>
                  )}
                  {chosen.length > 0 && (
                    <button className="secondary" onClick={() => showReport(false)}>
                      返回选中设备
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {!report && chosen.length === 1 && (
            <div className="bottom row">
              <button onClick={copy}>
                <Copy />
                复制
              </button>
              <button disabled={busy} onClick={() => simulate(true)}>
                单机运行
              </button>
            </div>
          )}
        </aside>
      )}
      {!watch && (
        <div className="dock row">
          <button
            onClick={() => {
              markGuide('built')
              showCatalog(true)
            }}
          >
            <PanelTopOpen />
            <span>制造 Z</span>
          </button>
          {actions.map(([id, name, Icon]) => (
            <button
              key={id}
              className={tool === id ? 'active' : ''}
              onClick={() => choose(tool === id ? 'select' : id)}
            >
              <Icon />
              <span>{name}</span>
            </button>
          ))}
          {hot.map((id, i) => (
            <button
              key={i}
              className={'hot ' + (tool === id ? 'active' : '')}
              title={id ? label(c, id) : '指定设备'}
              onClick={() => (id ? choose(id) : showCatalog(true))}
              onContextMenu={(ev) => {
                ev.preventDefault()
                pin('', i)
              }}
            >
              <small>{i + 1}</small>
              {id ? <Art c={c} id={id} /> : <Plus />}
            </button>
          ))}
        </div>
      )}
      <Player
        busy={busy}
        speed={speed}
        setSpeed={setSpeed}
        result={result}
        index={index}
        seek={(n) => {
          follow.current = false
          seek(n)
        }}
        playing={playing}
        play={(v) => {
          follow.current = false
          play(v)
        }}
        onUserControl={() => {
          if (result) markGuide('scrubbed')
        }}
      />
      {helpOpen && (
        <ShortcutHelp
          close={() => setHelpOpen(false)}
          restartGuide={() => {
            setGuideSignals({
              simulated: false,
              scrubbed: false,
              inspected: false,
              built: false,
              visualized: false,
              analyzed: false,
            })
            setGuideStep(0)
            setGuideMode('open')
            writeGuideMode('open')
          }}
        />
      )}
      {library && (
        <Library
          c={c}
          saved={saved}
          deploy={deploy}
          open={open}
          close={() => showLibrary(false)}
          upload={() => file.current?.click()}
          load={load}
          onDeleteDraft={deleteDraft}
          onRenameDraft={renameDraft}
          openParallelGroup={(g) => {
            setParallelGroup(g)
            setParallelOpen(true)
          }}
          runDemo={(next, n, v, w) => {
            if (!open(next)) return
            setSpeed(v)
            duration(n)
            setPending(true)
            if (w.length) tell(w.join(' · '))
          }}
        />
      )}
      {parallelOpen && (
        <ParallelStudio
          c={c}
          bases={allBases}
          saved={saved}
          initialGroup={parallelGroup}
          close={() => setParallelOpen(false)}
          openInCanvas={(merged, secs) => {
            if (!open(merged)) return
            duration(secs)
            setPending(true)
          }}
        />
      )}
      {labs && (
        <Experiments
          c={c}
          close={() => showLabs(false)}
          open={open}
          deploy={deploy}
          demo={(next, n, v, w) => {
            if (!open(next)) return
            setSpeed(v)
            duration(n)
            setPending(true)
            if (w.length) tell(w.join(' · '))
          }}
        />
      )}
    </div>
  )
}
