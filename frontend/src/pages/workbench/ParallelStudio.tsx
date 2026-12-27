import { wulingCodes, mrNovember, mrDecember } from './wulingCodes.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Flame,
  Layers,
  Package,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import type { Blueprint, Catalog, Replay } from '../../api/model'
import {
  computeWindowSummary,
  forecast,
  type RunSummary,
} from '../../apis/simulation/analysis'
import {
  NormalizeIndustrialBlueprintMessage,
  ReplayIndustrialMessage,
} from '../../apis/simulation/messages'
import { useDialog } from '../../components/DialogHost'
import { TimeSeriesChart, type ChartSeries } from '../../components/TimeSeriesChart'
import { combine } from './cases'
import { capabilities } from './capabilities'
import { humanBase, icon, label } from './catalog'
import {
  builtinBlueprintGroups,
  quickAnalyze,
  readBlueprintGroups,
  writeBlueprintGroups,
  type BlueprintGroup,
} from './blueprints'
import { diagnoseAdvice, formatMajorEvents } from './advisor'

type Member = {
  key: string
  kind: 'base' | 'draft' | 'library'
  ref: string
  name: string
  baseId: string
  copies: number
  doc?: Blueprint
}

type StudioTab = 'compose' | 'warehouse' | 'report' | 'sweep' | 'chaos'
type SweepVar = 'mineral-rate' | 'stock-ratio' | 'gas-rate'

type SweepPoint = {
  param: number
  netRatePerMin: number
  blockedSec: number
  firstDepleteSec: number | null
  powerKw: number
  warehouseFullCount: number
  doc: Blueprint
}

type ChaosTemplateId = 'full-90k' | 'power-30s' | 'starve-60s' | 'backpressure'

type ChaosResult = {
  id: ChaosTemplateId
  name: string
  description: string
  doc: Blueprint
  seconds: number
  steadyRatePerMin: number
  postRatePerMin: number
  ttrSeconds: number | null
  recoveryLoss: number
  deadlocked: boolean
  warehouseFullCount: number
  passed: boolean
  reasons: string[]
  summary: RunSummary
}

type PassThresholds = {
  requireNoDeadlock: boolean
  maxTtrSeconds: number
  minRateRatioPct: number
  maxWarehouseFull: number
}

type Props = {
  c: Catalog
  bases: Blueprint[]
  saved: Blueprint[]
  initialGroup?: BlueprintGroup
  close: () => void
  openInCanvas: (doc: Blueprint, seconds: number) => void
  onOpenScenario?: (doc: Blueprint, seconds: number, title?: string) => void
}

function fmtDuration(sec: number) {
  if (sec <= 0) return '现在'
  if (sec < 60) return `${Math.ceil(sec)} 秒`
  if (sec < 3600) return `${Math.ceil(sec / 60)} 分钟`
  return `${(sec / 3600).toFixed(1)} 小时`
}

function fmtNum(n: number, digits = 1) {
  return Number.isFinite(n) ? Number(n.toFixed(digits)) : 0
}

function totalProducedUnits(sum: RunSummary): number {
  return Object.values(sum.produced).reduce((a, b) => a + b, 0)
}

function totalConsumedUnits(sum: RunSummary): number {
  return Object.values(sum.consumed).reduce((a, b) => a + b, 0)
}

function countWarehouseFull(sum: RunSummary): number {
  return Object.values(sum.warehouse).filter(
    (w) => !w.infinite && w.cap !== undefined && w.cap > 0 && w.count >= w.cap,
  ).length
}

function firstDepleteSeconds(sum: RunSummary): number | null {
  const rate = sum.rate || 4
  const ev = (sum.events ?? []).find((e) => e.kind === 'warehouse-empty')
  return ev ? Number((ev.tick / rate).toFixed(1)) : null
}

function computeResilienceMetrics(
  summary: RunSummary,
  recoveryTick: number,
  baselineRatePerMin: number,
): {
  steadyRatePerMin: number
  postRatePerMin: number
  ttrSeconds: number | null
  recoveryLoss: number
  deadlocked: boolean
} {
  const rate = summary.rate || 4
  const buckets = summary.buckets ?? []
  const durationSec = summary.ticks / rate
  const overallRate = durationSec > 0 ? (totalProducedUnits(summary) * 60) / durationSec : 0

  if (!buckets.length) {
    return {
      steadyRatePerMin: overallRate,
      postRatePerMin: overallRate,
      ttrSeconds: overallRate > 0 ? 0 : null,
      recoveryLoss: 0,
      deadlocked: overallRate <= 0 && durationSec >= 60,
    }
  }

  const bucketRate = (b: RunSummary['buckets'][number]) => {
    const dt = Math.max(0.25, (b.endTick - b.startTick + 1) / rate)
    const sum = Object.values(b.produced).reduce((a, v) => a + v, 0)
    return (sum * 60) / dt
  }

  const preBuckets = buckets.filter((b) => b.endTick < recoveryTick && b.startTick > 0)
  const measuredPre =
    preBuckets.length > 0
      ? preBuckets.reduce((s, b) => s + bucketRate(b), 0) / preBuckets.length
      : overallRate
  const targetRate = baselineRatePerMin > 0 ? baselineRatePerMin : measuredPre

  const postBuckets = buckets.filter((b) => b.startTick >= recoveryTick)
  const postRate =
    postBuckets.length > 0
      ? postBuckets.reduce((s, b) => s + bucketRate(b), 0) / postBuckets.length
      : overallRate

  // Deadlock: output stays strictly 0 for 60 consecutive seconds after recovery
  let zeroStreakSec = 0
  let deadlocked = false
  for (const b of postBuckets) {
    const dt = (b.endTick - b.startTick + 1) / rate
    const out = Object.values(b.produced).reduce((a, v) => a + v, 0)
    if (out <= 0) {
      zeroStreakSec += dt
      if (zeroStreakSec >= 60) {
        deadlocked = true
        break
      }
    } else {
      zeroStreakSec = 0
    }
  }

  // TTR: time from recoveryTick until bucket rate recovers to >= 80% of targetRate
  let ttrSeconds: number | null = null
  const recoverThreshold = Math.max(0.1, targetRate * 0.8)
  if (targetRate > 0) {
    for (const b of postBuckets) {
      if (bucketRate(b) >= recoverThreshold) {
        ttrSeconds = Number(Math.max(0, (b.startTick - recoveryTick) / rate).toFixed(1))
        break
      }
    }
  } else {
    ttrSeconds = 0
  }

  // Cumulative loss during recovery window
  let recoveryLoss = 0
  for (const b of postBuckets) {
    const dtMin = (b.endTick - b.startTick + 1) / rate / 60
    const expected = targetRate * dtMin
    const actual = Object.values(b.produced).reduce((a, v) => a + v, 0)
    if (actual < expected) recoveryLoss += expected - actual
  }

  return {
    steadyRatePerMin: Number(targetRate.toFixed(1)),
    postRatePerMin: Number(postRate.toFixed(1)),
    ttrSeconds,
    recoveryLoss: Math.round(recoveryLoss),
    deadlocked,
  }
}

export function ParallelStudio({
  c,
  bases,
  saved,
  initialGroup,
  close,
  openInCanvas,
  onOpenScenario,
}: Props) {
  const dialog = useDialog()
  const [tab, setTab] = useState<StudioTab>('compose')
  const [members, setMembers] = useState<Member[]>(() =>
    bases.map((b) => ({
      key: 'base:' + b.baseId,
      kind: 'base',
      ref: b.baseId,
      name: b.name || humanBase(b.baseId),
      baseId: b.baseId,
      copies: 1,
      doc: b,
    })),
  )
  const [groups, setGroups] = useState<BlueprintGroup[]>(readBlueprintGroups)
  const [groupName, setGroupName] = useState('')
  const [seconds, setSeconds] = useState(300)
  const [bindPorts, setBindPorts] = useState(true)
  const [stock, setStock] = useState<Record<string, number>>({})
  const [rates, setRates] = useState<Record<string, number>>({})
  const [itemFilter, setItemFilter] = useState<'used' | 'minerals' | 'edited' | 'all'>('used')
  const [itemQuery, setItemQuery] = useState('')
  const [pickerQuery, setPickerQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ replay: Replay; merged: Blueprint }>()
  const [chartItem, setChartItem] = useState('')

  // Parameter Sweep state
  const [sweepVar, setSweepVar] = useState<SweepVar>('mineral-rate')
  const [sweepItem, setSweepItem] = useState('')
  const [sweepStart, setSweepStart] = useState(30)
  const [sweepEnd, setSweepEnd] = useState(180)
  const [sweepStep, setSweepStep] = useState(30)
  const [sweepSeconds, setSweepSeconds] = useState(120)
  const [sweepBusy, setSweepBusy] = useState(false)
  const [sweepProgress, setSweepProgress] = useState('')
  const [sweepPoints, setSweepPoints] = useState<SweepPoint[]>([])

  // Chaos Suite state
  const [chaosSeconds, setChaosSeconds] = useState(180)
  const [chaosBusy, setChaosBusy] = useState(false)
  const [chaosProgress, setChaosProgress] = useState('')
  const [chaosResults, setChaosResults] = useState<ChaosResult[]>([])
  const [thresholds, setThresholds] = useState<PassThresholds>({
    requireNoDeadlock: true,
    maxTtrSeconds: 60,
    minRateRatioPct: 95,
    maxWarehouseFull: 0,
  })

  const abortRef = useRef<AbortController | null>(null)
  const docCache = useRef(new Map<string, Blueprint>())

  const builtinGroups = useMemo(() => builtinBlueprintGroups(c), [c])
  const minerals = useMemo(
    () => new Set(c.itemDefinitions.filter((i) => i.tags.includes('矿石')).map((i) => i.id)),
    [c],
  )
  const allItems = useMemo(
    () => c.rules.virtualWarehouseItems.filter((id) => !c.routeRules.infiniteItems.includes(id)),
    [c],
  )

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  function stopAll() {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setSweepBusy(false)
    setChaosBusy(false)
    setProgress('已停止')
    setSweepProgress('已停止')
    setChaosProgress('已停止')
  }

  function launchScenario(doc: Blueprint, secs: number, title?: string) {
    if (onOpenScenario) onOpenScenario(doc, secs, title)
    else openInCanvas(doc, secs)
    close()
  }

  async function resolveDoc(m: Member): Promise<Blueprint> {
    if (m.doc) return m.doc
    if (m.kind === 'base') {
      const found = bases.find((b) => b.baseId === m.ref)
      if (found) return found
    }
    if (m.kind === 'draft') {
      const found = saved.find((d) => d.blueprintId === m.ref || d.name === m.ref)
      if (found) return found
    }
    const cached = docCache.current.get(m.ref)
    if (cached) return cached
    const raw = await (await fetch('/' + m.ref)).json()
    const reply = await new NormalizeIndustrialBlueprintMessage(raw, 1).send()
    docCache.current.set(m.ref, reply.blueprint)
    return reply.blueprint
  }

  function applyGroup(g: BlueprintGroup) {
    const next: Member[] = []
    for (const s of g.sources) {
      if (s.kind === 'base') {
        const found = bases.find((b) => b.baseId === s.ref)
        if (found)
          next.push({
            key: 'base:' + found.baseId,
            kind: 'base',
            ref: found.baseId,
            name: found.name || humanBase(found.baseId),
            baseId: found.baseId,
            copies: s.copies ?? 1,
            doc: found,
          })
      } else if (s.kind === 'draft') {
        const found = saved.find((d) => String(d.blueprintId ?? d.name) === s.ref || d.name === s.ref)
        if (found) {
          const ref = String(found.blueprintId ?? found.name)
          next.push({
            key: 'draft:' + ref,
            kind: 'draft',
            ref,
            name: found.name,
            baseId: found.baseId,
            copies: s.copies ?? 1,
            doc: found,
          })
        }
      } else {
        const found = c.library.find((e) => e.url === s.ref || e.name === s.label)
        if (found)
          next.push({
            key: 'lib:' + found.url,
            kind: 'library',
            ref: found.url,
            name: found.name,
            baseId: found.baseId,
            copies: s.copies ?? 1,
          })
      }
    }
    if (next.length) {
      setMembers(next)
      setResult(undefined)
      setError('')
    }
  }

  useEffect(() => {
    if (initialGroup) applyGroup(initialGroup)
  }, [initialGroup])

  const usedItems = useMemo(() => {
    const set = new Set<string>()
    for (const m of members) {
      const doc = m.doc ?? docCache.current.get(m.ref)
      if (!doc) continue
      for (const id of quickAnalyze(c, doc).usedItems) {
        if (allItems.includes(id)) set.add(id)
      }
    }
    return set
  }, [members, c, allItems, result])

  const visibleItems = useMemo(() => {
    const q = itemQuery.trim().toLowerCase()
    return allItems
      .filter((id) => {
        if (q && !(label(c, id) + id).toLowerCase().includes(q)) return false
        if (itemFilter === 'used') return usedItems.size > 0 ? usedItems.has(id) || minerals.has(id) : minerals.has(id)
        if (itemFilter === 'minerals') return minerals.has(id)
        if (itemFilter === 'edited') return (stock[id] ?? 0) > 0 || (rates[id] ?? 0) > 0
        return true
      })
      .sort((a, b) => Number(usedItems.has(b)) - Number(usedItems.has(a)) || Number(minerals.has(b)) - Number(minerals.has(a)))
  }, [allItems, itemQuery, itemFilter, usedItems, minerals, stock, rates, c])

  function addCandidate(candidate: Omit<Member, 'copies'>) {
    setMembers((prev) => {
      const idx = prev.findIndex((m) => m.key === candidate.key)
      if (idx >= 0) return prev.map((m, i) => (i === idx ? { ...m, copies: Math.min(8, m.copies + 1) } : m))
      return [...prev, { ...candidate, copies: 1 }]
    })
    setResult(undefined)
  }

  function saveCurrentGroup() {
    const name = groupName.trim()
    if (!name || !members.length) return
    const next: BlueprintGroup = {
      id: 'grp-' + crypto.randomUUID(),
      name,
      description: `${members.length} 项蓝图 · 共 ${members.reduce((s, m) => s + m.copies, 0)} 份副本`,
      sources: members.map((m) => ({ kind: m.kind, ref: m.ref, label: m.name, copies: m.copies })),
    }
    const list = [next, ...groups.filter((g) => g.name !== name)]
    writeBlueprintGroups(list)
    setGroups(list)
    setGroupName('')
    dialog.toast(`已保存蓝图组「${name}」`, 'success')
  }

  async function removeGroup(id: string, name: string) {
    const ok = await dialog.confirm({
      title: '删除蓝图组',
      message: `确定要删除蓝图组「${name}」吗？`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    const list = groups.filter((g) => g.id !== id)
    writeBlueprintGroups(list)
    setGroups(list)
    dialog.toast(`已删除「${name}」`, 'info')
  }

  async function buildCombined(): Promise<Blueprint> {
    const docs: Blueprint[] = []
    for (const m of members) {
      const resolved = await resolveDoc(m)
      for (let i = 0; i < m.copies; i++) {
        docs.push(m.copies > 1 ? { ...resolved, name: `${m.name} #${i + 1}` } : resolved)
      }
    }
    if (!docs.length) throw Error('请至少选择一张蓝图或基地')
    const merged = docs.length === 1 ? { ...docs[0], blueprintId: crypto.randomUUID() } : combine(c, docs)

    const entities = { ...merged.entities }
    const slotLinks = merged.slotLinks.slice()
    if (bindPorts) {
      for (const id of merged.entityOrder) {
        const e = entities[id]
        const def = c.defs[e.definitionId]
        if (!def || !def.inspectors.some((i) => i.type === 'warehouse-item-link')) continue
        for (const s of capabilities(def).slots) {
          if (!s.warehouse) continue
          const link = slotLinks.find(
            (l) =>
              l.source.entityId === e.id &&
              l.source.storageSlotGroupId === s.group &&
              l.source.slotId === s.id &&
              l.target.entityId === 'warehouse',
          )
          const itemId = String(
            e.config[s.prefix + 'initialItemType'] ?? link?.target.slotId ?? s.initialItemType ?? '',
          )
          if (!allItems.includes(itemId)) continue
          entities[id] = {
            ...entities[id],
            config: {
              ...entities[id].config,
              [s.prefix + 'ignoreStock']: false,
              [s.prefix + 'initialCount']: 0,
            },
          }
          if (link) {
            slotLinks[slotLinks.indexOf(link)] = { ...link, target: { ...link.target, slotId: itemId } }
          } else {
            slotLinks.push({
              id: crypto.randomUUID(),
              linkType: 'share-all',
              source: { entityId: e.id, storageSlotGroupId: s.group, slotId: s.id },
              target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: itemId },
            })
          }
        }
      }
    }

    const customStock = Object.fromEntries(Object.entries(stock).filter(([, n]) => n > 0))
    const customRates = Object.fromEntries(Object.entries(rates).filter(([, n]) => n > 0))
    const mergedStock = { ...(merged.aicWarehouse?.stock ?? {}), ...customStock }
    const mergedRates = { ...(merged.aicWarehouse?.rates ?? {}), ...customRates }

    return {
      ...merged,
      name: `多基地并行 · ${members.length} 项`,
      entities,
      slotLinks,
      aicWarehouse: {
        stock: mergedStock,
        rates: mergedRates,
      },
    }
  }

  async function runParallel() {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 536870911) {
      setError('仿真时长需为 1 至 536870911 的整数秒')
      return
    }
    stopAll()
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError('')
    setProgress('正在合并蓝图与初始化共享仓…')
    setTab('report')
    try {
      const merged = await buildCombined()
      const res = await new ReplayIndustrialMessage(merged, seconds, 1, false, c).send(
        controller.signal,
        (partial) => {
          if (controller.signal.aborted) return
          const sec = partial.latest?.elapsedSimulationSeconds ?? 0
          setProgress(`并行计算中 ${sec} / ${seconds} s · 运输 ${partial.transfers} 次`)
        },
      )
      if (controller.signal.aborted) return
      if (res.verdict === 'Rejected') {
        setError('仿真被拒绝：' + res.issues.join(' · '))
      } else {
        setResult({ replay: res, merged })
        setProgress('')
        const keys = Object.keys(res.summary?.warehouse ?? {}).filter((k) => !res.summary?.warehouse[k]?.infinite)
        if (keys.length && !keys.includes(chartItem)) setChartItem(keys[0])
      }
    } catch (err) {
      if (!controller.signal.aborted) setError((err as Error).message)
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function applySweepVariant(base: Blueprint, param: number): Blueprint {
    const nextStock = { ...(base.aicWarehouse?.stock ?? {}) }
    const nextRates = { ...(base.aicWarehouse?.rates ?? {}) }
    const entities = { ...base.entities }

    if (sweepVar === 'mineral-rate') {
      const targets = sweepItem ? [sweepItem] : Array.from(minerals)
      for (const id of targets) nextRates[id] = Math.max(0, Math.round(param))
    } else if (sweepVar === 'stock-ratio') {
      const ratio = Math.max(0, param) / 100
      for (const id of allItems) {
        const cur = nextStock[id] ?? 1000
        if (cur > 0 || usedItems.has(id) || minerals.has(id)) {
          nextStock[id] = Math.min(90000, Math.max(0, Math.round((cur || 1000) * ratio)))
        }
      }
    } else if (sweepVar === 'gas-rate') {
      for (const id of base.entityOrder) {
        const e = entities[id]
        if (e.definitionId === 'aic_gas_vent') {
          entities[id] = {
            ...e,
            config: { ...e.config, ratePerMin: Math.max(0, Math.round(param)) },
          }
        }
      }
    }

    return {
      ...base,
      name: `${base.name} [扫描=${param}]`,
      entities,
      aicWarehouse: { stock: nextStock, rates: nextRates },
    }
  }

  async function runSweep() {
    if (!Number.isFinite(sweepStep) || sweepStep <= 0 || sweepEnd < sweepStart) {
      setError('参数扫描区间需满足 步长 > 0 且 终点 >= 起点')
      return
    }
    const values: number[] = []
    for (let v = sweepStart; v <= sweepEnd + 1e-6 && values.length < 24; v += sweepStep) {
      values.push(Number(v.toFixed(2)))
    }
    if (values.length < 2) {
      setError('参数扫描至少需要 2 个梯度点（推荐 >= 6 个）')
      return
    }
    stopAll()
    const controller = new AbortController()
    abortRef.current = controller
    setSweepBusy(true)
    setError('')
    setSweepPoints([])
    setTab('sweep')
    try {
      const base = await buildCombined()
      const pts: SweepPoint[] = []
      for (let i = 0; i < values.length; i++) {
        controller.signal.throwIfAborted()
        const p = values[i]
        const variant = applySweepVariant(base, p)
        setSweepProgress(`扫描进度 ${i + 1} / ${values.length}（参数值 ${p}）…`)
        const res = await new ReplayIndustrialMessage(variant, sweepSeconds, 1, false, c, {
          summaryOnly: true,
        }).send(controller.signal)
        controller.signal.throwIfAborted()
        if (res.verdict === 'Rejected' || !res.summary) {
          throw Error(`参数=${p} 被拒绝：${res.verdict === 'Rejected' ? res.issues.join(' · ') : '缺少汇总'}`)
        }
        const sum = res.summary
        const dur = sum.ticks / (sum.rate || 4)
        const netTotal = totalProducedUnits(sum) - totalConsumedUnits(sum)
        const steady = computeWindowSummary(sum, dur * 0.3, dur)
        const steadyOut = Object.values(steady.produced).reduce((a, b) => a + b, 0)
        const steadyRate = steady.durationSeconds > 0 ? (steadyOut * 60) / steady.durationSeconds : (netTotal * 60) / (dur || 1)
        const blockedSec = Object.values(sum.machines).reduce((s, m) => s + m.blocked, 0) / (sum.rate || 4)
        const lastPowerKw = sum.buckets?.at(-1)?.powerKw ?? 0
        pts.push({
          param: p,
          netRatePerMin: Number(steadyRate.toFixed(1)),
          blockedSec: Number(blockedSec.toFixed(1)),
          firstDepleteSec: firstDepleteSeconds(sum),
          powerKw: Number(lastPowerKw.toFixed(1)),
          warehouseFullCount: countWarehouseFull(sum),
          doc: variant,
        })
        setSweepPoints([...pts])
      }
      setSweepProgress(`扫描完成（共 ${pts.length} 组 · summaryOnly 轻量模式）`)
    } catch (err) {
      if (!controller.signal.aborted) setError((err as Error).message)
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (!controller.signal.aborted) setSweepBusy(false)
    }
  }

  const criticalSweepPoint = useMemo(() => {
    if (sweepPoints.length < 2) return null
    const maxRate = Math.max(...sweepPoints.map((p) => p.netRatePerMin))
    if (maxRate <= 0) return null
    const plateau = sweepPoints.find((p) => p.netRatePerMin >= maxRate * 0.95)
    let biggestDrop: { pt: SweepPoint; drop: number } | null = null
    for (let i = 1; i < sweepPoints.length; i++) {
      const drop = sweepPoints[i - 1].netRatePerMin - sweepPoints[i].netRatePerMin
      if (drop > (biggestDrop?.drop ?? maxRate * 0.25)) {
        biggestDrop = { pt: sweepPoints[i], drop }
      }
    }
    return {
      kind: biggestDrop ? 'collapse' : 'saturation',
      point: biggestDrop ? biggestDrop.pt : plateau!,
      label: biggestDrop ? '崩盘临界点' : '满产临界点',
    }
  }, [sweepPoints])

  const chaosTemplates: Array<{
    id: ChaosTemplateId
    name: string
    description: string
    recoverySec: number
    build: (base: Blueprint) => Blueprint
  }> = useMemo(
    () => [
      {
        id: 'full-90k',
        name: '全仓 90,000 满载冲击',
        description: '将主要有限仓库存瞬间置满 90,000，检测是否触发反堵死锁与爆仓。',
        recoverySec: 0,
        build: (base) => {
          const nextStock = { ...(base.aicWarehouse?.stock ?? {}) }
          for (const id of allItems) {
            if (usedItems.has(id) || minerals.has(id)) nextStock[id] = 90000
          }
          return {
            ...base,
            name: `${base.name} · 90k满载冲击`,
            aicWarehouse: { stock: nextStock, rates: { ...(base.aicWarehouse?.rates ?? {}) } },
          }
        },
      },
      {
        id: 'power-30s',
        name: '随机断电 30s 后复电',
        description: '在第 30s 对核心生产设备断电 30s，第 60s 复电并测定 TTR。',
        recoverySec: 60,
        build: (base) => {
          const entities = { ...base.entities }
          const producers = base.entityOrder.filter((id) => c.defs[entities[id]?.definitionId]?.tags.includes('Producer'))
          const targetId = producers[0]
          if (targetId) {
            entities[targetId] = {
              ...entities[targetId],
              config: { ...entities[targetId].config, aicPowerOffAt: 30, aicRestoreAt: 60 },
            }
          }
          return { ...base, name: `${base.name} · 断电30s复电`, entities }
        },
      },
      {
        id: 'starve-60s',
        name: '核心原料断供 60s 后恢复',
        description: '压低矿石初始库存与补给速率，验证断供后复产与死锁判定。',
        recoverySec: 60,
        build: (base) => {
          const nextStock = { ...(base.aicWarehouse?.stock ?? {}) }
          const nextRates = { ...(base.aicWarehouse?.rates ?? {}) }
          for (const id of minerals) {
            nextStock[id] = 0
            nextRates[id] = Math.max(0, Math.round((nextRates[id] ?? 0) * 0.2))
          }
          return {
            ...base,
            name: `${base.name} · 原料断供冲击`,
            aicWarehouse: { stock: nextStock, rates: nextRates },
          }
        },
      },
      {
        id: 'backpressure',
        name: '下游堵塞后泄压',
        description: '对下游存货口/储存设备注入高压反堵，检验泄压后恢复耗时。',
        recoverySec: 45,
        build: (base) => {
          const entities = { ...base.entities }
          const nextStock = { ...(base.aicWarehouse?.stock ?? {}) }
          for (const id of allItems) {
            if (usedItems.has(id) && !minerals.has(id)) nextStock[id] = 90000
          }
          return {
            ...base,
            name: `${base.name} · 下游反堵泄压`,
            entities,
            aicWarehouse: { stock: nextStock, rates: { ...(base.aicWarehouse?.rates ?? {}) } },
          }
        },
      },
    ],
    [allItems, usedItems, minerals, c],
  )

  function evaluateThresholds(
    metrics: ReturnType<typeof computeResilienceMetrics>,
    warehouseFullCount: number,
  ): { passed: boolean; reasons: string[] } {
    const reasons: string[] = []
    if (thresholds.requireNoDeadlock && metrics.deadlocked) reasons.push('发生永久死锁')
    if (metrics.ttrSeconds !== null && metrics.ttrSeconds > thresholds.maxTtrSeconds) {
      reasons.push(`TTR ${metrics.ttrSeconds}s > ${thresholds.maxTtrSeconds}s`)
    }
    const minRate = metrics.steadyRatePerMin * (thresholds.minRateRatioPct / 100)
    if (metrics.steadyRatePerMin > 0 && metrics.postRatePerMin < minRate) {
      reasons.push(`净产速 ${fmtNum(metrics.postRatePerMin)} < 目标 ${thresholds.minRateRatioPct}%`)
    }
    if (warehouseFullCount > thresholds.maxWarehouseFull) {
      reasons.push(`爆仓项 ${warehouseFullCount} > ${thresholds.maxWarehouseFull}`)
    }
    return { passed: reasons.length === 0, reasons }
  }

  async function runChaos(onlyId?: ChaosTemplateId) {
    const list = onlyId ? chaosTemplates.filter((t) => t.id === onlyId) : chaosTemplates
    stopAll()
    const controller = new AbortController()
    abortRef.current = controller
    setChaosBusy(true)
    setError('')
    setTab('chaos')
    try {
      const base = await buildCombined()
      setChaosProgress('正在测算稳态基线…')
      const baseRes = await new ReplayIndustrialMessage(base, Math.max(60, chaosSeconds), 1, false, c, {
        summaryOnly: true,
      }).send(controller.signal)
      controller.signal.throwIfAborted()
      const baselineRate =
        baseRes.verdict !== 'Rejected' && baseRes.summary
          ? (totalProducedUnits(baseRes.summary) * 60) / Math.max(1, baseRes.summary.ticks / (baseRes.summary.rate || 4))
          : 0

      const nextResults: ChaosResult[] = onlyId ? chaosResults.filter((r) => r.id !== onlyId) : []
      for (let i = 0; i < list.length; i++) {
        controller.signal.throwIfAborted()
        const tpl = list[i]
        setChaosProgress(`混沌注入 ${i + 1} / ${list.length}：${tpl.name}…`)
        const variant = tpl.build(base)
        const res = await new ReplayIndustrialMessage(variant, chaosSeconds, 1, false, c, {
          summaryOnly: true,
        }).send(controller.signal)
        controller.signal.throwIfAborted()
        if (res.verdict === 'Rejected' || !res.summary) {
          throw Error(`${tpl.name} 被拒绝：${res.verdict === 'Rejected' ? res.issues.join(' · ') : '缺少汇总'}`)
        }
        const sum = res.summary
        const recTick = Math.round(tpl.recoverySec * (sum.rate || 4))
        const metrics = computeResilienceMetrics(sum, recTick, baselineRate)
        const fullCount = countWarehouseFull(sum)
        const verdict = evaluateThresholds(metrics, fullCount)
        nextResults.push({
          id: tpl.id,
          name: tpl.name,
          description: tpl.description,
          doc: variant,
          seconds: chaosSeconds,
          ...metrics,
          warehouseFullCount: fullCount,
          passed: verdict.passed,
          reasons: verdict.reasons,
          summary: sum,
        })
        setChaosResults([...nextResults])
      }
      setChaosProgress(`混沌套件完成（${nextResults.filter((r) => r.passed).length} / ${nextResults.length} 通过）`)
    } catch (err) {
      if (!controller.signal.aborted) setError((err as Error).message)
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (!controller.signal.aborted) setChaosBusy(false)
    }
  }

  const summary = result?.replay.summary
  const areaRows = useMemo(() => {
    if (!summary?.byArea) return []
    const dur = summary.ticks / (summary.rate || 4)
    return Object.entries(summary.byArea).map(([areaId, a]) => {
      const prod = Object.values(a.produced).reduce((s, n) => s + n, 0)
      const cons = Object.values(a.consumed).reduce((s, n) => s + n, 0)
      return {
        areaId,
        name: a.name || humanBase(areaId),
        entityCount: a.entityCount,
        produced: prod,
        consumed: cons,
        netPerMin: dur > 0 ? ((prod - cons) * 60) / dur : 0,
        powerKw: a.powerKw,
        blockedSec: a.blockedTicks / (summary.rate || 4),
      }
    })
  }, [summary])

  const warehouseRows = useMemo(() => {
    if (!summary) return []
    const dur = summary.ticks / (summary.rate || 4)
    return Object.entries(summary.warehouse)
      .filter(([, w]) => !w.infinite)
      .map(([id, w]) => {
        const pr = forecast(w, dur)
        const netPerMin = dur > 0 ? ((w.count - w.start) * 60) / dur : 0
        const risk: 'full' | 'empty' | 'ok' =
          netPerMin > 0 && w.cap && (w.count >= w.cap || (pr.eta !== undefined && pr.eta < 7200))
            ? 'full'
            : netPerMin < 0 && (w.count === 0 || (pr.eta !== undefined && pr.eta < 7200))
              ? 'empty'
              : 'ok'
        return { id, w, pr, netPerMin, risk }
      })
      .sort((a, b) => {
        const score = (r: 'full' | 'empty' | 'ok') => (r === 'empty' ? 0 : r === 'full' ? 1 : 2)
        return score(a.risk) - score(b.risk) || Math.abs(b.netPerMin) - Math.abs(a.netPerMin)
      })
  }, [summary])

  const advice = useMemo(
    () => (summary && result ? diagnoseAdvice(c, result.merged.entities, summary) : []),
    [c, result, summary],
  )
  const majorEvents = useMemo(
    () => (summary && result ? formatMajorEvents(c, result.merged.entities, summary) : []),
    [c, result, summary],
  )

  const candidates = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    const list: Omit<Member, 'copies'>[] = [
      ...bases.map((b) => ({
        key: 'base:' + b.baseId,
        kind: 'base' as const,
        ref: b.baseId,
        name: b.name || humanBase(b.baseId),
        baseId: b.baseId,
        doc: b,
      })),
      ...saved.map((d) => {
        const ref = String(d.blueprintId ?? d.name)
        return {
          key: 'draft:' + ref,
          kind: 'draft' as const,
          ref,
          name: d.name,
          baseId: d.baseId,
          doc: d,
        }
      }),
      ...c.library
        .filter((e) => !e.fixture)
        .map((e) => ({
          key: 'lib:' + e.url,
          kind: 'library' as const,
          ref: e.url,
          name: e.name,
          baseId: e.baseId,
        })),
    ]
    return q ? list.filter((x) => (x.name + humanBase(x.baseId)).toLowerCase().includes(q)) : list
  }, [bases, saved, c.library, pickerQuery])

  const activeChartKey = chartItem || warehouseRows[0]?.id || ''
  const warehouseChartSeries = useMemo<ChartSeries[]>(() => {
    const history = summary?.warehouseHistory ?? []
    if (!history.length || !activeChartKey) return []
    const rate = summary?.rate || 4
    return [
      {
        id: activeChartKey,
        label: label(c, activeChartKey),
        color: '#ffe43b',
        points: history.map((h) => ({
          x: Number((h.tick / rate).toFixed(1)),
          y: h.stock[activeChartKey] ?? 0,
        })),
      },
    ]
  }, [summary, activeChartKey, c])

  const sweepChartSeries = useMemo<ChartSeries[]>(() => {
    if (!sweepPoints.length) return []
    return [
      {
        id: 'netRate',
        label: '稳态净产速 (/分)',
        color: '#ffe43b',
        points: sweepPoints.map((p) => ({ x: p.param, y: p.netRatePerMin })),
      },
      {
        id: 'blocked',
        label: '累计堵塞 (s)',
        color: '#fb7185',
        dashed: true,
        points: sweepPoints.map((p) => ({ x: p.param, y: p.blockedSec })),
      },
      {
        id: 'deplete',
        label: '首次断供 (s)',
        color: '#38bdf8',
        dashed: true,
        points: sweepPoints
          .filter((p) => p.firstDepleteSec !== null)
          .map((p) => ({ x: p.param, y: p.firstDepleteSec! })),
      },
    ].filter((s) => s.points.length > 0)
  }, [sweepPoints])

  const anyBusy = busy || sweepBusy || chaosBusy

  return (
    <div className="shade" onClick={close}>
      <div
        className="dialog parallelDialog"
        role="dialog"
        aria-modal="true"
        aria-label="多基地并行与仓储余量分析"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="head row">
          <Layers />
          <b>多基地并行 · 压力测试平台</b>
          <div className="row parallelRunBar">
            {[60, 300, 600, 3600].map((n, i) => (
              <button
                type="button"
                key={n}
                className={seconds === n ? 'activeChip' : 'chipBtn'}
                disabled={anyBusy}
                onClick={() => setSeconds(n)}
              >
                {['1 分', '5 分', '10 分', '1 小时'][i]}
              </button>
            ))}
            <input
              type="number"
              aria-label="并行仿真秒数"
              disabled={anyBusy}
              min={1}
              max={536870911}
              value={seconds || ''}
              onChange={(e) => setSeconds(+e.target.value)}
            />
            <span>秒</span>
            <button
              type="button"
              className="primary"
              onClick={() => (anyBusy ? stopAll() : void runParallel())}
            >
              {anyBusy ? (
                <>
                  <Square />
                  停止
                </>
              ) : (
                <>
                  <Play fill="currentColor" />
                  运行并行分析
                </>
              )}
            </button>
          </div>
          <button type="button" title="关闭" onClick={close}>
            <X />
          </button>
        </div>

        <div className="tabs row parallelTabs flex-wrap">
          <button type="button" className={tab === 'compose' ? 'on' : ''} onClick={() => setTab('compose')}>
            1. 蓝图组编排（{members.reduce((s, m) => s + m.copies, 0)}）
          </button>
          <button type="button" className={tab === 'warehouse' ? 'on' : ''} onClick={() => setTab('warehouse')}>
            2. 初始库存与外界产速
          </button>
          <button type="button" className={tab === 'report' ? 'on' : ''} onClick={() => setTab('report')}>
            3. 仓储余量与分基地归因
          </button>
          <button type="button" className={tab === 'sweep' ? 'on' : ''} onClick={() => setTab('sweep')}>
            4. 参数扫描
          </button>
          <button type="button" className={tab === 'chaos' ? 'on' : ''} onClick={() => setTab('chaos')}>
            5. 混沌压测与红线
          </button>
        </div>

        {error && (
          <div className="parallelAlert row" role="alert">
            <AlertTriangle />
            <span>{error}</span>
          </div>
        )}

        {tab === 'compose' && (
          <div className="parallelGrid">
            <section className="parallelCol">
              <h3>快捷套装与我的蓝图组</h3>
              <div className="scroll parallelList">
                <div className="groupCard">
                  <div className="row justify-between">
                    <b>当前本机全部基地（{bases.length} 座）</b>
                    <button
                      type="button"
                      onClick={() =>
                        setMembers(
                          bases.map((b) => ({
                            key: 'base:' + b.baseId,
                            kind: 'base',
                            ref: b.baseId,
                            name: b.name || humanBase(b.baseId),
                            baseId: b.baseId,
                            copies: 1,
                            doc: b,
                          })),
                        )
                      }
                    >
                      一键载入
                    </button>
                  </div>
                </div>
                {builtinGroups.map((g) => (
                  <div className="groupCard" key={g.id}>
                    <div className="row justify-between">
                      <b>{g.name}</b>
                      <button type="button" className="primary" onClick={() => applyGroup(g)}>
                        载入套装
                      </button>
                    </div>
                    <small>{g.description}</small>
                    {(g.id === 'builtin-bio-wuling'
                      ? [['一图流 · 1.7 国服分享码与独立模块', wulingCodes]] as const
                      : [['12 月 2 日优化版 · 游戏分享码', mrDecember],
                         ['11 月 26 日版（含防爆仓修订）· 独立五基地分享码', mrNovember]] as const
                    ).map(([title, codes]) => (
                      <details key={title}>
                        <summary>{title}</summary>
                        {codes.map(([label, code]) => (
                          <div key={code}>{label} <code className="select-all">{code}</code></div>
                        ))}
                      </details>
                    ))}
                  </div>
                ))}
                {groups.map((g) => (
                  <div className="groupCard" key={g.id}>
                    <div className="row justify-between">
                      <b>{g.name}</b>
                      <div className="row">
                        <button type="button" onClick={() => applyGroup(g)}>载入</button>
                        <button type="button" title="删除蓝图组" onClick={() => void removeGroup(g.id, g.name)}>
                          <Trash2 />
                        </button>
                      </div>
                    </div>
                    <small>{g.description}</small>
                  </div>
                ))}

                <h3>添加单张蓝图</h3>
                <input
                  type="search"
                  placeholder="搜索本机基地、草稿或公开蓝图"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                />
                {candidates.slice(0, 30).map((cand) => (
                  <div className="row blockrow justify-between" key={cand.key}>
                    <div className="truncate">
                      <b>{cand.name}</b> <small>{humanBase(cand.baseId)}</small>
                    </div>
                    <button type="button" onClick={() => addCandidate(cand)}>
                      <Plus />
                      加入
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="parallelCol">
              <h3>已选并行蓝图（共 {members.reduce((s, m) => s + m.copies, 0)} 份）</h3>
              <div className="scroll parallelList">
                {!members.length && <p>请从左侧载入套装或添加蓝图。</p>}
                {members.map((m) => (
                  <div className="row blockrow justify-between" key={m.key}>
                    <div className="truncate">
                      <b>{m.name}</b>
                      <small> · {humanBase(m.baseId)}</small>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        disabled={m.copies <= 1}
                        onClick={() =>
                          setMembers((prev) =>
                            prev.map((x) => (x.key === m.key ? { ...x, copies: x.copies - 1 } : x)),
                          )
                        }
                      >
                        -
                      </button>
                      <span>× {m.copies}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setMembers((prev) =>
                            prev.map((x) => (x.key === m.key ? { ...x, copies: Math.min(8, x.copies + 1) } : x)),
                          )
                        }
                      >
                        +
                      </button>
                      <button
                        type="button"
                        title="移除"
                        onClick={() => setMembers((prev) => prev.filter((x) => x.key !== m.key))}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row parallelSaveRow">
                <input
                  placeholder="输入蓝图组名称（保存以便复用）"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                />
                <button type="button" disabled={!groupName.trim() || !members.length} onClick={saveCurrentGroup}>
                  <BookmarkPlus />
                  保存蓝图组
                </button>
              </div>
            </section>
          </div>
        )}

        {tab === 'warehouse' && (
          <div className="parallelWarehouse">
            <div className="row flex-wrap">
              {(
                [
                  ['used', '本组用到 / 矿石'],
                  ['minerals', '全部矿石'],
                  ['edited', '已配置'],
                  ['all', '全部物品'],
                ] as const
              ).map(([k, title]) => (
                <button
                  type="button"
                  key={k}
                  className={itemFilter === k ? 'activeChip' : 'chipBtn'}
                  onClick={() => setItemFilter(k)}
                >
                  {title}
                </button>
              ))}
              <input
                type="search"
                className="ml-auto"
                placeholder="搜索物品名称或 ID"
                value={itemQuery}
                onChange={(e) => setItemQuery(e.target.value)}
              />
            </div>
            <div className="row flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const next = { ...stock }
                  for (const id of minerals) next[id] = 90000
                  setStock(next)
                }}
              >
                全部矿石置满 90,000
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = { ...rates }
                  for (const id of minerals) next[id] = 120
                  setRates(next)
                }}
              >
                矿石外界产速设为 120/分
              </button>
              <button
                type="button"
                onClick={() => {
                  setStock({})
                  setRates({})
                }}
              >
                清空自定义
              </button>
              <label className="row ml-auto">
                <input type="checkbox" checked={bindPorts} onChange={(e) => setBindPorts(e.target.checked)} />
                自动绑定取货口至共享仓库（真实库存消耗）
              </label>
            </div>
            <div className="stockLine stockLineHead">
              <b>物品（{visibleItems.length}）</b>
              <b>初始库存（0–90,000）</b>
              <b>外界产速 / 分（0–100,000）</b>
            </div>
            <div className="scroll">
              {visibleItems.map((id) => (
                <div key={id} className="stockLine">
                  <span className="row" title={id}>
                    <img width="26" height="26" alt="" src={icon(c, id)} />
                    {label(c, id)}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={90000}
                    aria-label={'并行初始库存 ' + id}
                    value={stock[id] ?? 0}
                    onChange={(ev) =>
                      setStock({
                        ...stock,
                        [id]: Math.min(90000, Math.max(0, Math.trunc(+ev.target.value || 0))),
                      })
                    }
                  />
                  {minerals.has(id) ? (
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      aria-label={'并行外界产速 ' + id}
                      value={rates[id] ?? 0}
                      onChange={(ev) =>
                        setRates({
                          ...rates,
                          [id]: Math.min(100000, Math.max(0, Math.trunc(+ev.target.value || 0))),
                        })
                      }
                    />
                  ) : (
                    <span className="muted">—</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'report' && (
          <div className="parallelReportWrap">
            {busy && <p className="good">{progress || '正在并行仿真…'}</p>}
            {!busy && !result && (
              <div className="parallelEmpty">
                <Package />
                <p>先编排蓝图组并配置初始库存与外界产速，再点击右上角「运行并行分析」。</p>
              </div>
            )}
            {result && summary && (
              <>
                <div className="parallelKpis">
                  <div className="kpiCard">
                    <small>总功耗</small>
                    <strong>{result.replay.latest?.totalPowerDemand ?? Math.round(summary.buckets?.at(-1)?.powerKw ?? 0)} kW</strong>
                  </div>
                  <div className="kpiCard">
                    <small>断供风险</small>
                    <strong className={warehouseRows.some((r) => r.risk === 'empty') ? 'warn' : 'good'}>
                      {warehouseRows.filter((r) => r.risk === 'empty').length} 项
                    </strong>
                  </div>
                  <div className="kpiCard">
                    <small>爆仓风险</small>
                    <strong className={warehouseRows.some((r) => r.risk === 'full') ? 'warn' : 'good'}>
                      {warehouseRows.filter((r) => r.risk === 'full').length} 项
                    </strong>
                  </div>
                  <div className="kpiCard">
                    <small>大事件</small>
                    <strong>{majorEvents.length} 条</strong>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => launchScenario(result.merged, seconds, '并行实况')}
                  >
                    <Activity />
                    在主画布查看并行实况
                  </button>
                </div>

                {areaRows.length > 0 && (
                  <div className="mb-2 rounded border border-slate-700/80 bg-slate-900/70 p-2.5 text-xs">
                    <b className="mb-1.5 block text-slate-200">各基地独立贡献明细（{areaRows.length} 座）</b>
                    <div className="grid grid-cols-[1.4fr_0.7fr_0.8fr_0.8fr_0.9fr_0.8fr_0.8fr] gap-1 border-b border-slate-700 pb-1 text-[11px] font-semibold text-slate-400">
                      <span>基地</span>
                      <span className="text-right">实体数</span>
                      <span className="text-right">总产出</span>
                      <span className="text-right">总消耗</span>
                      <span className="text-right">净速率/分</span>
                      <span className="text-right">功耗 kW</span>
                      <span className="text-right">堵塞 s</span>
                    </div>
                    {areaRows.map((a) => (
                      <div
                        key={a.areaId}
                        className="grid grid-cols-[1.4fr_0.7fr_0.8fr_0.8fr_0.9fr_0.8fr_0.8fr] gap-1 border-b border-slate-800/70 py-1 last:border-b-0"
                      >
                        <span className="truncate font-medium text-slate-100">{a.name}</span>
                        <span className="text-right tabular-nums text-slate-300">{a.entityCount}</span>
                        <span className="text-right tabular-nums text-emerald-300">{fmtNum(a.produced, 0)}</span>
                        <span className="text-right tabular-nums text-slate-300">{fmtNum(a.consumed, 0)}</span>
                        <span
                          className={
                            'text-right tabular-nums font-medium ' +
                            (a.netPerMin > 0 ? 'text-emerald-400' : a.netPerMin < 0 ? 'text-rose-400' : 'text-slate-400')
                          }
                        >
                          {a.netPerMin > 0 ? '+' : ''}
                          {fmtNum(a.netPerMin, 1)}
                        </span>
                        <span className="text-right tabular-nums text-amber-300">{fmtNum(a.powerKw, 1)}</span>
                        <span className="text-right tabular-nums text-rose-300">{fmtNum(a.blockedSec, 1)}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="parallelReportSplit">
                  <section className="parallelMaster">
                    <div className="row justify-between parallelMasterHead">
                      <span>仓储余量明细（{warehouseRows.length} 种）</span>
                      <small>点击任意行联动右侧曲线</small>
                    </div>
                    <div className="whTableHeader">
                      <span>物品</span>
                      <span>起 → 终库存</span>
                      <span>净速率</span>
                      <span>仓容占比</span>
                      <span>余量预测</span>
                    </div>
                    <div className="scroll warehouseTable">
                      {!warehouseRows.length && (
                        <p className="p-4">
                          本次仿真未记录有限仓储物品变动，可勾选「自动绑定取货口至共享仓库」后重跑。
                        </p>
                      )}
                      {warehouseRows.map(({ id, w, pr, netPerMin, risk }) => {
                        const cap = w.cap ?? 90000
                        const pct = Math.min(100, Math.round((w.count * 100) / cap))
                        return (
                          <button
                            key={id}
                            type="button"
                            className={'whRow ' + (activeChartKey === id ? 'selected ' : '') + risk}
                            onClick={() => setChartItem(id)}
                          >
                            <span className="row truncate">
                              <img width="24" height="24" alt="" src={icon(c, id)} />
                              <b className="truncate">{label(c, id)}</b>
                            </span>
                            <span>
                              {w.start} → <b>{w.count}</b>
                            </span>
                            <span className={netPerMin < 0 ? 'warn' : netPerMin > 0 ? 'good' : 'muted'}>
                              {netPerMin > 0 ? '+' : ''}
                              {fmtNum(netPerMin, 1)} / 分
                            </span>
                            <div className="whBar">
                              <div style={{ width: pct + '%' }} className={risk} />
                            </div>
                            <span className={risk === 'ok' ? 'muted' : 'warn'}>
                              {pr.eta !== undefined
                                ? `${fmtDuration(pr.eta)}后${netPerMin < 0 ? '耗尽' : '爆仓'}`
                                : pr.text}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  <aside className="scroll parallelDetail">
                    {activeChartKey && warehouseChartSeries.length > 0 && (
                      <div className="parallelChartBox p-2">
                        <div className="row justify-between mb-1">
                          <b>仓储趋势 · {label(c, activeChartKey)}</b>
                          <small>
                            {summary.warehouse[activeChartKey]?.start ?? 0} →{' '}
                            {summary.warehouse[activeChartKey]?.count ?? 0}
                          </small>
                        </div>
                        <TimeSeriesChart
                          series={warehouseChartSeries}
                          height={180}
                          unit="件"
                          ariaLabel="并行仓储趋势图"
                        />
                      </div>
                    )}

                    {advice.length > 0 && (
                      <div className="parallelAdviceList">
                        {advice.slice(0, 4).map((a) => (
                          <div key={a.id} className={'adviceCard ' + a.level}>
                            <b>{a.title}</b>
                            <p>{a.cause}</p>
                            <small className="adviceFix">建议：{a.fix}</small>
                          </div>
                        ))}
                      </div>
                    )}

                    {majorEvents.length > 0 && (
                      <div className="parallelTimeline">
                        <h4>并行大事件时间轴（{majorEvents.length}）</h4>
                        {majorEvents.slice(0, 10).map((ev, i) => (
                          <div key={i} className={'blockrow eventRow ' + ev.level}>
                            <div className="row">
                              <span className={'eventBadge ' + ev.level}>{ev.badge}</span>
                              <b>{ev.seconds} s</b>
                              <strong className="truncate">{ev.title}</strong>
                            </div>
                            <small>{ev.detail}</small>
                          </div>
                        ))}
                      </div>
                    )}
                  </aside>
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'sweep' && (
          <div className="grid gap-3 overflow-y-auto p-3 text-xs text-slate-100">
            <div className="flex flex-wrap items-end gap-2 rounded border border-slate-700 bg-slate-900/70 p-3">
              <label className="grid gap-1">
                <span className="text-slate-400">扫描变量</span>
                <select
                  aria-label="扫描变量"
                  value={sweepVar}
                  onChange={(e) => setSweepVar(e.target.value as SweepVar)}
                  className="rounded border border-slate-600 bg-slate-950 px-2 py-1 text-slate-100"
                >
                  <option value="mineral-rate">矿石外界产速 (/分)</option>
                  <option value="stock-ratio">全局库存比例 (%)</option>
                  <option value="gas-rate">气矿速率 (/分)</option>
                </select>
              </label>
              {sweepVar === 'mineral-rate' && (
                <label className="grid gap-1">
                  <span className="text-slate-400">目标矿石</span>
                  <select
                    aria-label="扫描目标矿石"
                    value={sweepItem}
                    onChange={(e) => setSweepItem(e.target.value)}
                    className="rounded border border-slate-600 bg-slate-950 px-2 py-1 text-slate-100"
                  >
                    <option value="">全部矿石同步</option>
                    {Array.from(minerals).map((id) => (
                      <option key={id} value={id}>
                        {label(c, id)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="grid gap-1">
                <span className="text-slate-400">起点</span>
                <input
                  type="number"
                  aria-label="扫描起点"
                  value={sweepStart}
                  onChange={(e) => setSweepStart(Number(e.target.value))}
                  className="w-20 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-right"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-slate-400">终点</span>
                <input
                  type="number"
                  aria-label="扫描终点"
                  value={sweepEnd}
                  onChange={(e) => setSweepEnd(Number(e.target.value))}
                  className="w-20 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-right"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-slate-400">步长</span>
                <input
                  type="number"
                  aria-label="扫描步长"
                  value={sweepStep}
                  onChange={(e) => setSweepStep(Number(e.target.value))}
                  className="w-20 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-right"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-slate-400">单组秒数</span>
                <input
                  type="number"
                  aria-label="扫描单组秒数"
                  value={sweepSeconds}
                  min={10}
                  max={3600}
                  onChange={(e) => setSweepSeconds(Number(e.target.value) || 60)}
                  className="w-20 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-right"
                />
              </label>
              <button
                type="button"
                className="primary inline-flex items-center gap-1 px-3 py-1.5"
                onClick={() => (sweepBusy ? stopAll() : void runSweep())}
              >
                {sweepBusy ? <Square className="h-3.5 w-3.5" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
                {sweepBusy ? '停止扫描' : '启动参数扫描'}
              </button>
              {sweepProgress && <span className="text-sky-300">{sweepProgress}</span>}
            </div>

            {criticalSweepPoint && (
              <div className="flex items-center gap-2 rounded border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-amber-200">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <span>
                  自动探测到<b>{criticalSweepPoint.label}</b>：参数值{' '}
                  <b>{criticalSweepPoint.point.param}</b>（稳态净产速{' '}
                  {criticalSweepPoint.point.netRatePerMin} / 分，累计堵塞{' '}
                  {criticalSweepPoint.point.blockedSec}s）
                </span>
              </div>
            )}

            {sweepChartSeries.length > 0 && (
              <div className="rounded border border-slate-700 bg-slate-900/70 p-2.5">
                <TimeSeriesChart
                  series={sweepChartSeries}
                  height={220}
                  xLabel="扫描参数值"
                  formatX={(x) => String(x)}
                  ariaLabel="参数扫描临界点曲线"
                />
              </div>
            )}

            {sweepPoints.length > 0 && (
              <div className="overflow-x-auto rounded border border-slate-700 bg-slate-900/70">
                <div className="grid min-w-[540px] grid-cols-[0.8fr_1fr_0.9fr_0.9fr_0.8fr_0.8fr_0.9fr] gap-2 border-b border-slate-700 bg-slate-800/80 px-3 py-1.5 font-semibold text-slate-300">
                  <span>参数值</span>
                  <span className="text-right">稳态净产速/分</span>
                  <span className="text-right">累计堵塞(s)</span>
                  <span className="text-right">首次断供(s)</span>
                  <span className="text-right">功耗 kW</span>
                  <span className="text-right">爆仓项</span>
                  <span className="text-right">操作</span>
                </div>
                {sweepPoints.map((pt) => {
                  const isCrit = criticalSweepPoint?.point.param === pt.param
                  return (
                    <div
                      key={pt.param}
                      className={
                        'grid min-w-[540px] grid-cols-[0.8fr_1fr_0.9fr_0.9fr_0.8fr_0.8fr_0.9fr] items-center gap-2 border-b border-slate-800/70 px-3 py-1.5 last:border-b-0 ' +
                        (isCrit ? 'bg-amber-500/10' : '')
                      }
                    >
                      <span className="font-medium text-slate-100">
                        {pt.param} {isCrit && <span className="text-amber-300">★临界</span>}
                      </span>
                      <span className="text-right tabular-nums text-emerald-300">{pt.netRatePerMin}</span>
                      <span className="text-right tabular-nums text-rose-300">{pt.blockedSec}</span>
                      <span className="text-right tabular-nums text-sky-300">
                        {pt.firstDepleteSec !== null ? pt.firstDepleteSec : '未断供'}
                      </span>
                      <span className="text-right tabular-nums text-amber-300">{pt.powerKw}</span>
                      <span className="text-right tabular-nums">{pt.warehouseFullCount}</span>
                      <button
                        type="button"
                        onClick={() => launchScenario(pt.doc, sweepSeconds, `扫描参数=${pt.param}`)}
                        className="ml-auto rounded border border-slate-600 px-2 py-0.5 text-[11px] hover:border-amber-400 hover:text-amber-300"
                      >
                        主画布复现
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'chaos' && (
          <div className="grid gap-3 overflow-y-auto p-3 text-xs text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-700 bg-slate-900/70 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <b className="text-slate-200">Pass/Fail 验收红线</b>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={thresholds.requireNoDeadlock}
                    onChange={(e) => setThresholds((t) => ({ ...t, requireNoDeadlock: e.target.checked }))}
                  />
                  无死锁
                </label>
                <label className="inline-flex items-center gap-1">
                  TTR ≤
                  <input
                    type="number"
                    min={0}
                    value={thresholds.maxTtrSeconds}
                    onChange={(e) => setThresholds((t) => ({ ...t, maxTtrSeconds: Number(e.target.value) || 0 }))}
                    className="w-14 rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-right"
                  />
                  s
                </label>
                <label className="inline-flex items-center gap-1">
                  净产速 ≥ 目标
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={thresholds.minRateRatioPct}
                    onChange={(e) =>
                      setThresholds((t) => ({ ...t, minRateRatioPct: Number(e.target.value) || 0 }))
                    }
                    className="w-14 rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-right"
                  />
                  %
                </label>
                <label className="inline-flex items-center gap-1">
                  爆仓项 ≤
                  <input
                    type="number"
                    min={0}
                    value={thresholds.maxWarehouseFull}
                    onChange={(e) =>
                      setThresholds((t) => ({ ...t, maxWarehouseFull: Number(e.target.value) || 0 }))
                    }
                    className="w-12 rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-right"
                  />
                </label>
                <label className="inline-flex items-center gap-1">
                  时长
                  <input
                    type="number"
                    min={60}
                    max={3600}
                    value={chaosSeconds}
                    onChange={(e) => setChaosSeconds(Number(e.target.value) || 180)}
                    className="w-16 rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-right"
                  />
                  s
                </label>
              </div>
              <button
                type="button"
                className="primary inline-flex items-center gap-1 px-3 py-1.5"
                onClick={() => (chaosBusy ? stopAll() : void runChaos())}
              >
                {chaosBusy ? <Square className="h-3.5 w-3.5" /> : <Flame className="h-3.5 w-3.5" />}
                {chaosBusy ? '停止压测' : '一键执行全部混沌场景'}
              </button>
            </div>

            {chaosProgress && <p className="text-sky-300">{chaosProgress}</p>}

            <div className="grid gap-2 md:grid-cols-2">
              {chaosTemplates.map((tpl) => {
                const res = chaosResults.find((r) => r.id === tpl.id)
                return (
                  <div
                    key={tpl.id}
                    className={
                      'grid gap-2 rounded border p-3 ' +
                      (!res
                        ? 'border-slate-700 bg-slate-900/60'
                        : res.passed
                          ? 'border-emerald-500/60 bg-emerald-950/20'
                          : 'border-rose-500/60 bg-rose-950/20')
                    }
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <b className="text-sm text-slate-100">{tpl.name}</b>
                        <p className="text-[11px] text-slate-400">{tpl.description}</p>
                      </div>
                      <button
                        type="button"
                        disabled={chaosBusy}
                        onClick={() => void runChaos(tpl.id)}
                        className="shrink-0 rounded border border-slate-600 px-2 py-1 hover:border-amber-400 hover:text-amber-300"
                      >
                        单项注入
                      </button>
                    </div>
                    {res && (
                      <div className="grid gap-1.5 border-t border-slate-700/70 pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={
                              'inline-flex items-center gap-1 font-semibold ' +
                              (res.passed ? 'text-emerald-400' : 'text-rose-400')
                            }
                          >
                            {res.passed ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                            {res.passed ? 'PASS 通过' : 'FAIL 未达标'}
                          </span>
                          <button
                            type="button"
                            onClick={() => launchScenario(res.doc, res.seconds, res.name)}
                            className="rounded border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/25"
                          >
                            在主画布复现
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1 text-[11px] text-slate-200">
                          <span>
                            TTR：<b>{res.ttrSeconds !== null ? `${res.ttrSeconds}s` : '未恢复'}</b>
                          </span>
                          <span>
                            恢复期损失：<b>{res.recoveryLoss} 件</b>
                          </span>
                          <span>
                            死锁：<b className={res.deadlocked ? 'text-rose-400' : 'text-emerald-400'}>{res.deadlocked ? '是' : '否'}</b>
                          </span>
                          <span>
                            基线产速：<b>{res.steadyRatePerMin}/分</b>
                          </span>
                          <span>
                            恢复后产速：<b>{res.postRatePerMin}/分</b>
                          </span>
                          <span>
                            爆仓项：<b>{res.warehouseFullCount}</b>
                          </span>
                        </div>
                        {res.reasons.length > 0 && (
                          <p className="text-[11px] text-rose-300">未达标原因：{res.reasons.join(' · ')}</p>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
