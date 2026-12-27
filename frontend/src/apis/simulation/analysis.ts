import type { Blueprint, Catalog, Definition, Entity, Frame, Replay } from '../../api/model.ts'
import { classifyDeviceTick, readSlotCapacity } from './deviceState.ts'
import { faultMaterials, MaterialMeter, owner, type MaterialEvidence, type MaterialFlows } from './materialTrace.ts'
export { owner } from './materialTrace.ts'

type Counts = Record<string, number>
export type FaultKind = 'power' | 'starved' | 'blocked'
export type Fault = { tick: number; path: string[]; materials?: MaterialEvidence[] }
export type MajorEventKind =
  | 'first-output'
  | 'warehouse-full'
  | 'warehouse-empty'
  | 'power-loss'
  | 'power-restore'
  | 'grid-blackout'
  | 'grid-backup'
  | 'block-start'
  | 'storage-full'

export type MajorEvent = {
  tick: number
  endTick?: number
  occurrences?: number
  kind: MajorEventKind
  entityId?: string
  itemId?: string
  count?: number
  mixed?: boolean
}

export type WarehouseSample = { tick: number; stock: Record<string, number> }

export type Performance = {
  active: number
  powered: number
  power: number
  starved: number
  blocked: number
  faults: Partial<Record<FaultKind, Fault>>
  produced: Counts
  consumed: Counts
  recipes: Counts
  transport: number
  capacity?: number
  energy: number
  producer: boolean
}

// Active and a fault can overlap on different channels of the same machine.
export type MachineTicks = Pick<Performance, 'active' | 'power' | 'starved' | 'blocked'>
type MachineSeries = Record<string, MachineTicks>

function accumulateTicks(out: MachineSeries, id: string, ticks: MachineTicks, weight = 1) {
  const row = (out[id] ??= { active: 0, power: 0, starved: 0, blocked: 0 })
  row.active += ticks.active * weight
  row.power += ticks.power * weight
  row.starved += ticks.starved * weight
  row.blocked += ticks.blocked * weight
}

export type TimeBucket = {
  startTick: number
  endTick: number
  produced: Counts
  consumed: Counts
  powerKw: number
  blockedMachines: number
  starvedMachines: number
  warehouseStock: Record<string, number>
  segmentMoves: Record<string, number>
  machineTicks?: MachineSeries
  stalledCells?: Counts
}

export type LogisticsSegment = {
  id: string
  cells: string[]
  pipe: boolean
  capacityPerMin: number
  totalMoved: number
  avgLoadPct: number
  peakLoadPct: number
  bottleneckCellId: string
  // A location is retained for navigation even if no prolonged dwell was observed.
  stallTicks?: number
}

export type AreaSummary = {
  name: string
  entityCount: number
  produced: Counts
  consumed: Counts
  energy: number
  powerKw: number
  powerFaultTicks: number
  blockedTicks: number
  starvedTicks: number
  activeTicks: number
}

export type RunSummary = {
  materialFlows?: MaterialFlows
  ticks: number
  rate: number
  machines: Record<string, Performance>
  produced: Counts
  consumed: Counts
  energy: number
  warehouse: Record<string, { start: number; count: number; infinite: boolean; cap?: number }>
  events: MajorEvent[]
  warehouseHistory: WarehouseSample[]
  buckets: TimeBucket[]
  segments: LogisticsSegment[]
  byArea: Record<string, AreaSummary>
  droppedEventsCount: number
}

export type WindowWarehouseForecast = {
  startCount: number
  endCount: number
  infinite: boolean
  cap?: number
  netPerMin: number
  r2?: number
  etaSeconds?: number
  text: string
}

export type WindowSummary = {
  estimated: boolean
  machineTicks?: MachineSeries
  startTick: number
  endTick: number
  durationSeconds: number
  produced: Counts
  consumed: Counts
  netPerMin: Record<string, number>
  avgPowerKw: number
  energyKwh: number
  avgBlockedMachines: number
  avgStarvedMachines: number
  segments: LogisticsSegment[]
  warehouseForecast: Record<string, WindowWarehouseForecast>
}

const counts = (): Counts => Object.create(null)
function add(row: Counts, id: string, n: number) {
  row[id] = (row[id] ?? 0) + n
}
function mergeCounts(a: Counts, b: Counts): Counts {
  const out = counts()
  for (const [k, v] of Object.entries(a)) out[k] = v
  for (const [k, v] of Object.entries(b)) out[k] = (out[k] ?? 0) + v
  return out
}

export function forecast(w: RunSummary['warehouse'][string], seconds: number) {
  if (w.infinite) return { text: '无限库存' }
  if (seconds < 60) return { text: '观察不足 60 秒' }
  const net = ((w.count - w.start) * 60) / seconds
  if (!net) return { net, text: '净变化为零' }
  if (net > 0 && w.cap === undefined) return { net, text: '未设置仓库上限' }
  const eta = Math.max(0, net < 0 ? (-60 * w.count) / net : (60 * (w.cap! - w.count)) / net)
  return {
    net,
    eta,
    text:
      eta === 0 ? (net < 0 ? '已耗尽' : '已满载') : Math.ceil(eta) + ' 秒后' + (net < 0 ? '耗尽' : '满载'),
  }
}

export function theoreticalTotals(
  c: Catalog,
  doc: Blueprint,
): { producedPerMin: Counts; consumedPerMin: Counts } {
  const producedPerMin = counts()
  const consumedPerMin = counts()
  const consumptionTag = c.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'
  const ents = Object.values(doc.entities)

  for (const id of doc.entityOrder) {
    const e = doc.entities[id]
    if (!e) continue
    const def = c.defs[e.definitionId]
    if (!def || !def.tags.includes('Producer')) continue

    if (def.id === 'gas_pump_1') {
      const w = e.rotation % 180 ? def.footprint.height : def.footprint.width
      const h = e.rotation % 180 ? def.footprint.width : def.footprint.height
      for (const node of ents) {
        if (
          node.definitionId === 'aic_gas_vent' &&
          node.position.x >= e.position.x &&
          node.position.x < e.position.x + w &&
          node.position.y >= e.position.y &&
          node.position.y < e.position.y + h
        ) {
          const itemId = String(node.config.itemId ?? 'item_gas_inert')
          const rate = Number(node.config.ratePerMin ?? 20)
          if (rate > 0) add(producedPerMin, itemId, rate)
        }
      }
      continue
    }

    const cfgRecipes =
      e.config.channelRecipes && typeof e.config.channelRecipes === 'object'
        ? (e.config.channelRecipes as Record<string, unknown>)
        : undefined
    for (const ch of def.recipeChannels) {
      if (ch.type === 'consumption-channel' || ch.id.startsWith('consumption_')) continue
      const recipeId = cfgRecipes?.[ch.id]
      if (typeof recipeId !== 'string' || !recipeId) continue
      const r = c.recipeDefinitions.find(
        (x) =>
          x.id === recipeId &&
          (x.ownerDeviceId ?? x.machineId) === def.id &&
          !x.tags?.includes(consumptionTag) &&
          x.durationSeconds > 0,
      )
      if (!r) continue
      for (const out of r.outputs) add(producedPerMin, out.itemId, (60 * out.amount) / r.durationSeconds)
      for (const inp of r.inputs) add(consumedPerMin, inp.itemId, (60 * inp.amount) / r.durationSeconds)
    }
  }
  return { producedPerMin, consumedPerMin }
}

function olsWarehouseForecast(
  w: RunSummary['warehouse'][string],
  points: Array<{ t: number; y: number }>,
  durationSec: number,
): WindowWarehouseForecast {
  const startCount = points[0]?.y ?? w.start
  const endCount = points.at(-1)?.y ?? w.count
  if (w.infinite) {
    return {
      startCount,
      endCount,
      infinite: true,
      cap: w.cap,
      netPerMin: 0,
      text: '无限库存',
    }
  }
  if (durationSec <= 0 || points.length < 2) {
    return {
      startCount,
      endCount,
      infinite: false,
      cap: w.cap,
      netPerMin: 0,
      text: '观察区间过短',
    }
  }

  const n = points.length
  let sumT = 0
  let sumY = 0
  for (const p of points) {
    sumT += p.t
    sumY += p.y
  }
  const meanT = sumT / n
  const meanY = sumY / n
  let varT = 0
  let covTY = 0
  for (const p of points) {
    const dt = p.t - meanT
    varT += dt * dt
    covTY += dt * (p.y - meanY)
  }
  const slopePerSec = varT > 1e-9 ? covTY / varT : (endCount - startCount) / durationSec
  const intercept = meanY - slopePerSec * meanT
  let ssTot = 0
  let ssRes = 0
  for (const p of points) {
    const dy = p.y - meanY
    const err = p.y - (intercept + slopePerSec * p.t)
    ssTot += dy * dy
    ssRes += err * err
  }
  const r2 = ssTot > 1e-9 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 1
  const netPerMin = slopePerSec * 60

  if (durationSec < 60) {
    return {
      startCount, endCount, infinite: false, cap: w.cap, netPerMin, r2,
      text: '观察不足 60 秒',
    }
  }

  if (Math.abs(netPerMin) < 1e-6) {
    return {
      startCount,
      endCount,
      infinite: false,
      cap: w.cap,
      netPerMin: 0,
      r2,
      text: '净变化为零',
    }
  }
  if (netPerMin > 0 && w.cap === undefined) {
    return {
      startCount,
      endCount,
      infinite: false,
      cap: undefined,
      netPerMin,
      r2,
      text: '未设置仓库上限',
    }
  }
  const etaSeconds = Math.max(
    0,
    slopePerSec < 0 ? -endCount / slopePerSec : (w.cap! - endCount) / slopePerSec,
  )
  const text =
    etaSeconds === 0
      ? slopePerSec < 0
        ? '已耗尽'
        : '已满载'
      : Math.ceil(etaSeconds) + ' 秒后' + (slopePerSec < 0 ? '耗尽' : '满载')
  return {
    startCount,
    endCount,
    infinite: false,
    cap: w.cap,
    netPerMin,
    r2,
    etaSeconds,
    text,
  }
}

type Interval = { bucket: TimeBucket; ticks: number; fraction: number }

// Keep a fixed 15-second span (or the entire shorter selection). A moving
// average over piecewise constant buckets can peak at either edge of a bucket.
function windowPeak(intervals: Interval[], segmentId: string, spanTicks: number) {
  if (spanTicks <= 0) return 0
  const edges = [0]
  const prefix = [0]
  for (const { bucket, ticks, fraction } of intervals) {
    edges.push(edges.at(-1)! + ticks)
    prefix.push(prefix.at(-1)! + (bucket.segmentMoves[segmentId] ?? 0) * fraction)
  }
  let max = 0
  let left = 0
  let right = 0
  const cumulative = (x: number, i: number) =>
    prefix[i] + ((prefix[i + 1] - prefix[i]) * (x - edges[i])) / (edges[i + 1] - edges[i])
  for (let i = 0; i < edges.length; i++) {
    const start = edges[i] - spanTicks
    const end = edges[i] + spanTicks
    if (start >= 0) {
      while (edges[left + 1] < start) left++
      max = Math.max(max, prefix[i] - cumulative(start, left))
    }
    if (end <= edges.at(-1)!) {
      while (edges[right + 1] < end) right++
      max = Math.max(max, cumulative(end, right) - prefix[i])
    }
  }
  return max
}

function loadPercent(amount: number, seconds: number, capacity: number) {
  return seconds > 0 && capacity > 0
    ? Math.min(100, Number(((6000 * amount) / (seconds * capacity)).toFixed(2)))
    : 0
}

function hottestCell(seg: LogisticsSegment, stalled: Counts) {
  let stallTicks = 0
  let bottleneckCellId = seg.cells[0]
  for (const id of seg.cells) {
    if (stalled[id] > 0 && stalled[id] >= stallTicks) {
      stallTicks = stalled[id]
      bottleneckCellId = id
    }
  }
  return { stallTicks, bottleneckCellId }
}

export function computeWindowSummary(
  summary: RunSummary,
  startSec: number,
  endSec: number,
): WindowSummary {
  const rate = summary.rate || 4
  const clamp = (sec: number) => Math.min(summary.ticks, Math.max(0, Math.round(sec * rate)))
  const startTick = clamp(Math.min(startSec, endSec))
  const endTick = clamp(Math.max(startSec, endSec))
  const durationSeconds = Math.max(0, (endTick - startTick) / rate)

  const isFullRun = startTick === 0 && endTick === summary.ticks
  const intervals: Interval[] = []
  const machineTicks: MachineSeries = Object.create(null)
  const stalled = counts()
  let estimated = false
  const produced = counts()
  const consumed = counts()
  const segMoves = counts()
  let weightedPower = 0
  let weightedBlocked = 0
  let weightedStarved = 0
  let totalOverlapTicks = 0

  for (const b of summary.buckets ?? []) {
    // A tick represents production during (t-1,t]. Adjacent windows never share a tick.
    const ovStart = Math.max(b.startTick, startTick + 1)
    const ovEnd = Math.min(b.endTick, endTick)
    if (ovEnd < ovStart) continue
    const ovTicks = ovEnd - ovStart + 1
    const bTicks = Math.max(1, b.endTick - b.startTick + 1)
    const frac = ovTicks / bTicks
    totalOverlapTicks += ovTicks
    weightedPower += b.powerKw * ovTicks
    weightedBlocked += b.blockedMachines * ovTicks
    weightedStarved += b.starvedMachines * ovTicks
    if (!isFullRun) {
      intervals.push({ bucket: b, ticks: ovTicks, fraction: frac })
      if (ovTicks !== bTicks) estimated = true
      for (const [k, v] of Object.entries(b.produced)) add(produced, k, v * frac)
      for (const [k, v] of Object.entries(b.consumed)) add(consumed, k, v * frac)
      for (const [k, v] of Object.entries(b.segmentMoves)) add(segMoves, k, v * frac)
      for (const [k, v] of Object.entries(b.stalledCells ?? {})) add(stalled, k, v * frac)
      for (const [k, v] of Object.entries(b.machineTicks ?? {})) accumulateTicks(machineTicks, k, v, frac)
    }
  }

  if (isFullRun) {
    for (const [k, v] of Object.entries(summary.produced)) produced[k] = v
    for (const [k, v] of Object.entries(summary.consumed)) consumed[k] = v
    for (const [id, m] of Object.entries(summary.machines ?? {})) {
      if (m.producer || m.powered || m.power || m.active || m.starved || m.blocked) {
        accumulateTicks(machineTicks, id, m)
      }
    }
  } else if (totalOverlapTicks !== endTick - startTick) {
    // Legacy server summaries do not contain time bins.
    estimated = true
  }

  const netPerMin: Record<string, number> = Object.create(null)
  const allItems = new Set([...Object.keys(produced), ...Object.keys(consumed)])
  for (const id of allItems) {
    const diff = (produced[id] ?? 0) - (consumed[id] ?? 0)
    netPerMin[id] = durationSeconds > 0 ? (diff * 60) / durationSeconds : 0
  }

  const denom = Math.max(1, totalOverlapTicks)
  const avgPowerKw = totalOverlapTicks > 0 ? weightedPower / denom :
    isFullRun && durationSeconds > 0 ? (3600 * summary.energy) / durationSeconds : 0
  const energyKwh = isFullRun ? summary.energy : (avgPowerKw * durationSeconds) / 3600
  const avgBlockedMachines = totalOverlapTicks > 0 ? weightedBlocked / denom : 0
  const avgStarvedMachines = totalOverlapTicks > 0 ? weightedStarved / denom : 0

  const segments: LogisticsSegment[] = (summary.segments ?? []).map((seg) => {
    if (isFullRun) return seg
    const moved = segMoves[seg.id] ?? 0
    const span = Math.min(Math.max(1, Math.round(rate * 15)), totalOverlapTicks)
    const peak = windowPeak(intervals, seg.id, span)
    return {
      ...seg,
      ...hottestCell(seg, stalled),
      totalMoved: moved,
      avgLoadPct: loadPercent(moved, durationSeconds, seg.capacityPerMin),
      peakLoadPct: loadPercent(peak, span / rate, seg.capacityPerMin),
    }
  })

  const warehouseForecast: Record<string, WindowWarehouseForecast> = Object.create(null)
  for (const [itemId, w] of Object.entries(summary.warehouse)) {
    // Include the exact initial/final stocks. Interpolate only window endpoints
    // between samples, so the full-run end can never replace a selection's end.
    const samples = new Map<number, number>()
    for (const h of summary.warehouseHistory ?? []) {
      samples.set(h.tick, h.stock[itemId] ?? 0)
    }
    for (const b of summary.buckets ?? []) {
      samples.set(b.endTick, b.warehouseStock[itemId] ?? 0)
    }
    samples.set(0, w.start)
    samples.set(summary.ticks, w.count)
    const ticks = [...samples.keys()].sort((a, b) => a - b)
    const at = (tick: number) => {
      if (samples.has(tick)) return samples.get(tick)!
      const hi = ticks.findIndex((t) => t > tick)
      const prev = ticks[hi - 1]
      const next = ticks[hi]
      if (!w.infinite) estimated = true
      return samples.get(prev)! + ((samples.get(next)! - samples.get(prev)!) * (tick - prev)) / (next - prev)
    }
    const points = [{ t: startTick / rate, y: at(startTick) }]
    for (const tick of ticks) {
      if (tick > startTick && tick < endTick) points.push({ t: tick / rate, y: samples.get(tick)! })
    }
    if (endTick !== startTick) points.push({ t: endTick / rate, y: at(endTick) })
    warehouseForecast[itemId] = olsWarehouseForecast(w, points, durationSeconds)
  }

  return {
    estimated,
    machineTicks: Object.keys(machineTicks).length > 0 ? machineTicks : undefined,
    startTick,
    endTick,
    durationSeconds,
    produced,
    consumed,
    netPerMin,
    avgPowerKw,
    energyKwh,
    avgBlockedMachines,
    avgStarvedMachines,
    segments,
    warehouseForecast,
  }
}

export function normalizeRunSummary(raw: Record<string, unknown>): RunSummary {
  const ticks = Number(raw.ticks ?? 0)
  const rate = Number(raw.rate ?? 4) || 4
  const durationSec = ticks / rate
  const rawAreas = (raw.byArea ?? {}) as Record<string, Partial<AreaSummary>>
  const byArea: Record<string, AreaSummary> = Object.create(null)
  for (const [k, a] of Object.entries(rawAreas)) {
    const energy = Number(a.energy ?? 0)
    byArea[k] = {
      name: String(a.name ?? k),
      entityCount: Number(a.entityCount ?? 0),
      produced: (a.produced as Counts) ?? counts(),
      consumed: (a.consumed as Counts) ?? counts(),
      energy,
      powerKw: typeof a.powerKw === 'number' ? a.powerKw : durationSec > 0 ? (energy * 3600) / durationSec : 0,
      powerFaultTicks: Number(a.powerFaultTicks ?? 0),
      blockedTicks: Number(a.blockedTicks ?? 0),
      starvedTicks: Number(a.starvedTicks ?? 0),
      activeTicks: Number(a.activeTicks ?? 0),
    }
  }
  return {
    ticks,
    rate,
    machines: (raw.machines as Record<string, Performance>) ?? Object.create(null),
    materialFlows: raw.materialFlows as MaterialFlows | undefined,
    produced: (raw.produced as Counts) ?? counts(),
    consumed: (raw.consumed as Counts) ?? counts(),
    energy: Number(raw.energy ?? 0),
    warehouse:
      (raw.warehouse as Record<string, { start: number; count: number; infinite: boolean; cap?: number }>) ??
      Object.create(null),
    events: (raw.events as MajorEvent[]) ?? [],
    warehouseHistory: (raw.warehouseHistory as WarehouseSample[]) ?? [],
    buckets: (raw.buckets as TimeBucket[]) ?? [],
    segments: (raw.segments as LogisticsSegment[]) ?? [],
    byArea,
    droppedEventsCount: Number(raw.droppedEventsCount ?? 0),
  }
}

type TransportCellMeta = {
  id: string
  pipe: boolean
  capacityPerMin: number
  segmentIndex: number
}

type SlidingMoveWindow = {
  entries: Array<{ tick: number; amount: number }>
  head: number
  sum: number
  maxSum: number
}

type GasPumpVentMeta = {
  itemId: string
  ratePerMin: number
  slotCapacity: number
}

const MAX_EVENTS = 200
const MAX_BUCKETS = 240
// Bound the number of per-machine records crossing the Worker boundary on large maps.
const MAX_BUCKET_CELLS = 120_000
const LOW_PRIORITY_KINDS = new Set<MajorEventKind>(['block-start', 'storage-full'])

function buildLogisticsSegments(
  doc: Blueprint,
  c: Catalog,
  links: Replay['links'],
): {
  segments: LogisticsSegment[]
  transportCells: Map<string, TransportCellMeta>
} {
  const wireInfo = new Map<string, { pipe: boolean; capacityPerMin: number }>()
  for (const id of doc.entityOrder) {
    const e = doc.entities[id]
    if (!e) continue
    const def = c.defs[e.definitionId]
    if (!def) continue
    const tr = c.transportByDefinitionId[def.id]
    if (!tr || tr.durationSeconds <= 0) continue
    wireInfo.set(id, {
      pipe: !tr.isBelt,
      capacityPerMin: 60 / tr.durationSeconds,
    })
  }

  const outEdges = new Map<string, string[]>()
  const inEdges = new Map<string, string[]>()
  const seenEdge = new Set<string>()
  for (const [from, to] of links) {
    const k = from + '\0' + to
    if (seenEdge.has(k)) continue
    seenEdge.add(k)
    let outs = outEdges.get(from)
    if (!outs) {
      outs = []
      outEdges.set(from, outs)
    }
    outs.push(to)
    let ins = inEdges.get(to)
    if (!ins) {
      ins = []
      inEdges.set(to, ins)
    }
    ins.push(from)
  }

  const canChain = (u: string, v: string): boolean => {
    const wu = wireInfo.get(u)
    const wv = wireInfo.get(v)
    if (!wu || !wv || wu.pipe !== wv.pipe || wu.capacityPerMin !== wv.capacityPerMin) return false
    const outsU = outEdges.get(u) ?? []
    const insV = inEdges.get(v) ?? []
    const insU = inEdges.get(u) ?? []
    const outsV = outEdges.get(v) ?? []
    return outsU.length === 1 && outsU[0] === v && insV.length === 1 && insV[0] === u && insU.length <= 1 && outsV.length <= 1
  }

  const visited = new Set<string>()
  const segments: LogisticsSegment[] = []
  const transportCells = new Map<string, TransportCellMeta>()

  const buildFromHead = (start: string) => {
    const cells: string[] = []
    let cur: string | undefined = start
    while (cur && !visited.has(cur)) {
      visited.add(cur)
      cells.push(cur)
      const outs: string[] = outEdges.get(cur) ?? []
      cur = outs.length === 1 && canChain(cur, outs[0]) && !visited.has(outs[0]) ? outs[0] : undefined
    }
    const info = wireInfo.get(start)!
    const segIdx = segments.length
    const segId = cells.length === 1 ? cells[0] : `${cells[0]}..${cells[cells.length - 1]}`
    segments.push({
      id: segId,
      cells,
      pipe: info.pipe,
      capacityPerMin: info.capacityPerMin,
      totalMoved: 0,
      avgLoadPct: 0,
      peakLoadPct: 0,
      bottleneckCellId: cells[0],
      stallTicks: 0,
    })
    for (const cellId of cells) {
      transportCells.set(cellId, {
        id: cellId,
        pipe: info.pipe,
        capacityPerMin: info.capacityPerMin,
        segmentIndex: segIdx,
      })
    }
  }

  // First pass: true chain heads (no mergeable predecessor).
  for (const id of doc.entityOrder) {
    if (!wireInfo.has(id) || visited.has(id)) continue
    const ins = inEdges.get(id) ?? []
    if (ins.length === 1 && canChain(ins[0], id)) continue
    buildFromHead(id)
  }
  // Second pass: closed transport loops, if any.
  for (const id of doc.entityOrder) {
    if (!wireInfo.has(id) || visited.has(id)) continue
    buildFromHead(id)
  }

  return { segments, transportCells }
}

export class Meter {
  readonly summary: RunSummary
  private readonly materialMeter = new MaterialMeter()
  private readonly catalog: Catalog
  private readonly supply: Record<string, string[]> = Object.create(null)
  private readonly demand: Record<string, string[]> = Object.create(null)
  private readonly devices: {
    id: string
    entity: Entity
    def: Definition
    record: Performance
    gasPump?: GasPumpVentMeta
  }[] = []
  private readonly finite: boolean
  private readonly defaultWarehouseCap?: number
  private readonly itemWarehouseCaps?: Record<string, number>
  private firstOutputRecorded = false
  private readonly warehousePositiveSeen = new Set<string>()
  private readonly activeWarehouseFull = new Map<string, MajorEvent>()
  private readonly whFullOccurrences = new Map<string, number>()
  private readonly activeWarehouseEmpty = new Map<string, MajorEvent>()
  private readonly whEmptyOccurrences = new Map<string, number>()
  private readonly activeStorageFull = new Map<string, MajorEvent>()
  private readonly storageFullOccurrences = new Map<string, number>()
  private readonly activeBlock = new Map<string, MajorEvent>()
  private readonly blockOccurrences = new Map<string, number>()
  private readonly prevPowerOff = new Set<string>()
  private readonly openPowerLossByEntity = new Map<string, { ev: MajorEvent; remaining: { n: number } }>()
  private powerLossOccurrences = 0
  private powerRestoreOccurrences = 0
  private activeGridBlackout: MajorEvent | null = null
  private gridBlackoutOccurrences = 0
  private activeGridBackup: MajorEvent | null = null
  private gridBackupOccurrences = 0
  private sampleStride = 4
  private bucketTicks: number
  private readonly maxBuckets: number
  private readonly entityAreaKey = new Map<string, string>()
  private readonly transportCells: Map<string, TransportCellMeta>
  private readonly moveWindows = new Map<string, SlidingMoveWindow>()
  private readonly stalledTicks = counts()
  private readonly occupiedSince = new Map<string, number>()
  private readonly prevGasPumpCount = new Map<string, number>()

  constructor(doc: Blueprint, c: Catalog, links: Replay['links'], rate: number) {
    this.catalog = c
    this.bucketTicks = Math.max(1, Math.round(rate || 4))
    const budget = MAX_BUCKET_CELLS / Math.max(1, doc.entityOrder.length)
    this.maxBuckets = Math.max(12, Math.min(MAX_BUCKETS, Math.floor(budget / 2) * 2))
    const machines: RunSummary['machines'] = Object.create(null)
    const { segments, transportCells } = buildLogisticsSegments(doc, c, links)
    this.transportCells = transportCells

    const byArea: Record<string, AreaSummary> = Object.create(null)
    for (let idx = 0; idx < (doc.aicAreas?.length ?? 0); idx++) {
      const area = doc.aicAreas![idx]
      const key = Object.hasOwn(byArea, area.name) ? `${area.name} #${idx + 1}` : area.name
      byArea[key] = {
        name: area.name,
        entityCount: area.ids.length,
        produced: counts(),
        consumed: counts(),
        energy: 0,
        powerKw: 0,
        powerFaultTicks: 0,
        blockedTicks: 0,
        starvedTicks: 0,
        activeTicks: 0,
      }
      for (const eid of area.ids) this.entityAreaKey.set(eid, key)
    }

    this.summary = {
      materialFlows: this.materialMeter.data,
      ticks: 0,
      rate,
      machines,
      produced: counts(),
      consumed: counts(),
      energy: 0,
      warehouse: Object.create(null),
      events: [],
      warehouseHistory: [],
      buckets: [],
      segments,
      byArea,
      droppedEventsCount: 0,
    }

    let entityPresetCap: number | undefined
    for (const id of doc.entityOrder) {
      const cfg = doc.entities[id]?.config
      if (!cfg) continue
      if (typeof cfg.aicWarehouseCap === 'number' && cfg.aicWarehouseCap > 0) {
        entityPresetCap = cfg.aicWarehouseCap
      } else if (Array.isArray(cfg.aicWarehouse90000)) {
        entityPresetCap ??= 90000
      }
    }
    const rawWh = doc.aicWarehouse as
      | (NonNullable<Blueprint['aicWarehouse']> & { capacity?: unknown })
      | undefined
    const explicitCap =
      typeof rawWh?.cap === 'number' && rawWh.cap > 0
        ? rawWh.cap
        : typeof rawWh?.capacity === 'number' && rawWh.capacity > 0
          ? rawWh.capacity
          : undefined
    this.itemWarehouseCaps = rawWh?.caps
    this.finite = Boolean(doc.aicWarehouse) || entityPresetCap !== undefined
    this.defaultWarehouseCap = explicitCap ?? entityPresetCap ?? (this.finite ? 90000 : undefined)

    for (const [from, to] of links) {
      ;(this.supply[to] ??= []).push(from)
      ;(this.demand[from] ??= []).push(to)
    }

    const allEntities = Object.values(doc.entities)
    for (const id of doc.entityOrder) {
      const e = doc.entities[id]
      if (!e) continue
      const def = c.defs[e.definitionId]
      if (!def) continue
      const transport = c.transportByDefinitionId[def.id]
      const producer = def.tags.includes('Producer') && !transport
      let gasPump: GasPumpVentMeta | undefined
      if (def.id === 'gas_pump_1') {
        const w = e.rotation % 180 ? def.footprint.height : def.footprint.width
        const h = e.rotation % 180 ? def.footprint.width : def.footprint.height
        const coveredVents = allEntities.filter(
          (n) =>
            n.definitionId === 'aic_gas_vent' &&
            n.position.x >= e.position.x &&
            n.position.x < e.position.x + w &&
            n.position.y >= e.position.y &&
            n.position.y < e.position.y + h,
        )
        if (coveredVents.length > 0) {
          const itemId = String(coveredVents[0].config.itemId ?? 'item_gas_inert')
          const ratePerMin = coveredVents.reduce((acc, v) => acc + Number(v.config.ratePerMin ?? 20), 0)
          const slotCapacity = readSlotCapacity(def, 0, 0, e.config) || 50
          gasPump = { itemId, ratePerMin, slotCapacity }
        }
      }
      const record: Performance = {
        producer,
        active: 0,
        powered: 0,
        power: 0,
        starved: 0,
        blocked: 0,
        faults: {},
        produced: counts(),
        consumed: counts(),
        recipes: counts(),
        transport: 0,
        energy: 0,
        capacity: transport ? 60 / transport.durationSeconds : gasPump?.ratePerMin,
      }
      machines[id] = record
      if (transport) continue
      this.devices.push({ id, entity: e, def, record, gasPump })
    }
  }

  private resolveWarehouseCap(itemId: string): number | undefined {
    const perItem = this.itemWarehouseCaps?.[itemId]
    if (typeof perItem === 'number' && perItem > 0) return perItem
    return this.defaultWarehouseCap
  }

  // A topology hint only. Never choose an arbitrary branch or walk through
  // processing/storage to a different recipe. Measured flows use materialTrace.
  private trace(id: string, kind: FaultKind, f: Frame) {
    const edges = kind === 'blocked' ? this.demand : this.supply
    const path = [id]
    if (kind === 'power') return path
    while (path.length < 128) {
      const choices = new Set(edges[path.at(-1)!])
      if (choices.size !== 1) break
      const [next] = choices
      if (!f.devices[next] || path.includes(next)) break
      path.push(next)
      if (!this.transportCells.has(next)) break
    }
    return path
  }

  private recordEvent(ev: MajorEvent) {
    const events = this.summary.events
    if (events.length < MAX_EVENTS) {
      events.push(ev)
      return
    }
    if (!LOW_PRIORITY_KINDS.has(ev.kind)) {
      const dropIdx = events.findIndex((x) => LOW_PRIORITY_KINDS.has(x.kind))
      if (dropIdx >= 0) {
        events.splice(dropIdx, 1)
        this.summary.droppedEventsCount++
        events.push(ev)
        return
      }
    }
    this.summary.droppedEventsCount++
  }

  private getOrCreateBucket(tick: number): TimeBucket {
    const buckets = this.summary.buckets
    let startTick = Math.floor((tick - 1) / this.bucketTicks) * this.bucketTicks + 1
    const last = buckets.at(-1)
    if (last && last.startTick === startTick) return last
    if (buckets.length >= this.maxBuckets) {
      const merged: TimeBucket[] = []
      for (let i = 0; i < buckets.length; i += 2) {
        const a = buckets[i]
        const b = buckets[i + 1]
        if (!b) {
          merged.push(a)
          continue
        }
        const nA = Math.max(1, a.endTick - a.startTick + 1)
        const nB = Math.max(1, b.endTick - b.startTick + 1)
        const nTot = nA + nB
        const machineTicks: MachineSeries = Object.create(null)
        for (const [id, row] of Object.entries(a.machineTicks ?? {})) accumulateTicks(machineTicks, id, row)
        for (const [id, row] of Object.entries(b.machineTicks ?? {})) accumulateTicks(machineTicks, id, row)
        merged.push({
          startTick: a.startTick,
          endTick: b.endTick,
          produced: mergeCounts(a.produced, b.produced),
          consumed: mergeCounts(a.consumed, b.consumed),
          powerKw: (a.powerKw * nA + b.powerKw * nB) / nTot,
          blockedMachines: (a.blockedMachines * nA + b.blockedMachines * nB) / nTot,
          starvedMachines: (a.starvedMachines * nA + b.starvedMachines * nB) / nTot,
          warehouseStock: { ...b.warehouseStock },
          segmentMoves: mergeCounts(a.segmentMoves, b.segmentMoves),
          stalledCells: mergeCounts(a.stalledCells ?? {}, b.stalledCells ?? {}),
          machineTicks,
        })
      }
      this.summary.buckets = merged
      this.bucketTicks *= 2
      startTick = Math.floor((tick - 1) / this.bucketTicks) * this.bucketTicks + 1
    }
    const created: TimeBucket = {
      startTick,
      endTick: tick,
      produced: counts(),
      consumed: counts(),
      powerKw: 0,
      blockedMachines: 0,
      starvedMachines: 0,
      warehouseStock: Object.create(null),
      segmentMoves: Object.create(null),
      machineTicks: Object.create(null),
      stalledCells: counts(),
    }
    this.summary.buckets.push(created)
    return created
  }

  private refreshSegments(tick: number) {
    const s = this.summary
    const rate = s.rate || 4
    const durationSec = tick / rate
    const windowTicks = Math.max(1, Math.round(15 * rate))
    const effectiveWindowSec = Math.min(tick, windowTicks) / rate

    for (const seg of s.segments) {
      const head = seg.cells[0]
      seg.totalMoved = s.machines[head]?.transport ?? 0
      Object.assign(seg, hottestCell(seg, this.stalledTicks))
      seg.avgLoadPct = loadPercent(seg.totalMoved, durationSec, seg.capacityPerMin)
      seg.peakLoadPct = loadPercent(this.moveWindows.get(head)?.maxSum ?? 0, effectiveWindowSec, seg.capacityPerMin)
    }
  }

  push(f: Frame) {
    const s = this.summary,
      t = f.tickNumber
    s.ticks = t

    // The emitter omits depleted items with no recipe events in this frame.
    if (f.warehouseStats) {
      for (const id of Object.keys(s.warehouse)) {
        if (!Object.hasOwn(f.warehouseStats.items, id)) s.warehouse[id].count = 0
      }
    }
    for (const [id, item] of Object.entries(f.warehouseStats?.items ?? {})) {
      const w = (s.warehouse[id] ??= {
        start: t === 0 ? (item.warehouseCount ?? 0) : 0,
        count: 0,
        infinite: false,
        cap: this.resolveWarehouseCap(id),
      })
      w.count = item.warehouseCount ?? 0
      w.infinite = !!item.infinite
      if (!w.infinite && w.count > 0) this.warehousePositiveSeen.add(id)
    }

    for (const [id, w] of Object.entries(s.warehouse)) {
      if (w.infinite) continue
      if (w.cap !== undefined && w.count >= w.cap) {
        if (t > 0 && !this.activeWarehouseFull.has(id)) {
          const occ = (this.whFullOccurrences.get(id) ?? 0) + 1
          this.whFullOccurrences.set(id, occ)
          const ev: MajorEvent = {
            tick: t,
            kind: 'warehouse-full',
            itemId: id,
            count: w.count,
            occurrences: occ,
          }
          this.recordEvent(ev)
          this.activeWarehouseFull.set(id, ev)
        }
      } else if (this.activeWarehouseFull.has(id)) {
        this.activeWarehouseFull.get(id)!.endTick = t
        this.activeWarehouseFull.delete(id)
      }

      if (t > 0 && w.count === 0 && this.warehousePositiveSeen.has(id)) {
        if (!this.activeWarehouseEmpty.has(id)) {
          const occ = (this.whEmptyOccurrences.get(id) ?? 0) + 1
          this.whEmptyOccurrences.set(id, occ)
          const ev: MajorEvent = {
            tick: t,
            kind: 'warehouse-empty',
            itemId: id,
            count: 0,
            occurrences: occ,
          }
          this.recordEvent(ev)
          this.activeWarehouseEmpty.set(id, ev)
        }
      } else if (w.count > 0 && this.activeWarehouseEmpty.has(id)) {
        this.activeWarehouseEmpty.get(id)!.endTick = t
        this.activeWarehouseEmpty.delete(id)
      }
    }

    if (t === 0 || t % this.sampleStride === 0) {
      const snap: Record<string, number> = Object.create(null)
      for (const [id, w] of Object.entries(s.warehouse)) {
        if (!w.infinite) snap[id] = w.count
      }
      if (Object.keys(snap).length) {
        s.warehouseHistory.push({ tick: t, stock: snap })
        if (s.warehouseHistory.length > 96) {
          s.warehouseHistory = s.warehouseHistory.filter(
            (_, i) => i % 2 === 0 || i === s.warehouseHistory.length - 1,
          )
          this.sampleStride *= 2
        }
      }
    }

    if (!t) {
      for (const { id, gasPump } of this.devices) {
        if (gasPump) {
          this.prevGasPumpCount.set(id, f.devices[id]?.slotItems[0]?.count ?? 0)
        }
        if (f.devices[id]?.powerStatus === 'out-of-power-range') this.prevPowerOff.add(id)
      }
      if (this.prevPowerOff.size > 0) {
        this.powerLossOccurrences++
        const ev: MajorEvent = {
          tick: 0,
          kind: 'power-loss',
          entityId: [...this.prevPowerOff][0],
          count: this.prevPowerOff.size,
          occurrences: this.powerLossOccurrences,
        }
        this.recordEvent(ev)
        const ref = { ev, remaining: { n: this.prevPowerOff.size } }
        for (const offId of this.prevPowerOff) this.openPowerLossByEntity.set(offId, ref)
      }
      return
    }

    const bucket = this.getOrCreateBucket(t)
    const prevTicksInBucket = Math.max(0, t - bucket.startTick)
    bucket.endTick = t

    const rate = s.rate || 4
    const windowTicks = Math.max(1, Math.round(15 * rate))
    const movedOutOnTick = new Map<string, number>()

    for (const transfer of f.transfers) {
      const srcId = owner(transfer.sourceSlotId)
      this.materialMeter.push(transfer, t, srcId)
      const m = s.machines[srcId]
      if (m) m.transport += transfer.amount
      movedOutOnTick.set(srcId, (movedOutOnTick.get(srcId) ?? 0) + transfer.amount)

      const cellMeta = this.transportCells.get(srcId)
      // Always use the same cross-section. Taking the busiest cell in each
      // bucket can count a single travelling item once per bucket.
      const seg = cellMeta && s.segments[cellMeta.segmentIndex]
      if (seg && seg.cells[0] === srcId) {
        let win = this.moveWindows.get(srcId)
        if (!win) {
          win = { entries: [], head: 0, sum: 0, maxSum: 0 }
          this.moveWindows.set(srcId, win)
        }
        while (win.head < win.entries.length && win.entries[win.head].tick <= t - windowTicks) {
          win.sum -= win.entries[win.head].amount
          win.head++
        }
        if (win.head > 64 && win.head * 2 >= win.entries.length) {
          win.entries = win.entries.slice(win.head)
          win.head = 0
        }
        win.entries.push({ tick: t, amount: transfer.amount })
        win.sum += transfer.amount
        if (win.sum > win.maxSum) win.maxSum = win.sum

        add(bucket.segmentMoves, seg.id, transfer.amount)
      }
    }

    for (const [cellId, meta] of this.transportCells) {
      const snap = f.devices[cellId]
      if (!snap?.slotItems.some((sl) => sl.count > 0)) {
        this.occupiedSince.delete(cellId)
        continue
      }
      const since = this.occupiedSince.get(cellId)
      if (since === undefined || movedOutOnTick.has(cellId)) {
        this.occupiedSince.set(cellId, t)
      } else if (t - since >= Math.ceil((60 * rate) / meta.capacityPerMin)) {
        add(this.stalledTicks, cellId, 1)
        add(bucket.stalledCells!, cellId, 1)
      }
    }

    for (const ev of f.commits ?? []) {
      const m = s.machines[ev.id]
      if (!m) continue
      const areaKey = this.entityAreaKey.get(ev.id)
      const area = areaKey ? s.byArea[areaKey] : undefined
      if (ev.completed) add(m.recipes, ev.recipe, 1)
      for (const [id, n] of ev.output) {
        add(m.produced, id, n)
        add(s.produced, id, n)
        add(bucket.produced, id, n)
        if (area) add(area.produced, id, n)
        if (!this.firstOutputRecorded && n > 0) {
          this.firstOutputRecorded = true
          this.recordEvent({ tick: t, kind: 'first-output', entityId: ev.id, itemId: id, count: n })
        }
      }
      for (const [id, n] of ev.input) {
        add(m.consumed, id, n)
        add(s.consumed, id, n)
        add(bucket.consumed, id, n)
        if (area) add(area.consumed, id, n)
      }
    }

    const newlyLostIds: string[] = []
    let restoredNow: string | undefined,
      restoredCount = 0
    let tickPowerKw = 0
    let tickBlockedMachines = 0
    let tickStarvedMachines = 0

    for (const { id, entity, def, record: m, gasPump } of this.devices) {
      const d = f.devices[id]
      if (!d) continue
      const areaKey = this.entityAreaKey.get(id)
      const area = areaKey ? s.byArea[areaKey] : undefined

      const tickState = classifyDeviceTick(def, d, this.catalog, t, entity.config)
      const off = tickState.kind === 'power'
      const mt = (bucket.machineTicks![id] ??= { active: 0, power: 0, blocked: 0, starved: 0 })

      if (off && !this.prevPowerOff.has(id)) {
        this.prevPowerOff.add(id)
        newlyLostIds.push(id)
      } else if (!off && this.prevPowerOff.has(id)) {
        this.prevPowerOff.delete(id)
        restoredNow ??= id
        restoredCount++
        const openRef = this.openPowerLossByEntity.get(id)
        if (openRef) {
          this.openPowerLossByEntity.delete(id)
          openRef.remaining.n--
          if (openRef.remaining.n <= 0) openRef.ev.endTick = t
        }
      }

      if (!off) {
        m.powered++
        tickPowerKw += def.powerDemand
        const energy = def.powerDemand / rate / 3600
        s.energy += energy
        m.energy += energy
        if (area) area.energy += energy
      }

      // Non-recipe collection handling for gas_pump_1 (s.produced stays strictly equal to raw commits).
      if (gasPump) {
        const curCount = d.slotItems[0]?.count ?? 0
        const prevCount = this.prevGasPumpCount.get(id) ?? 0
        const outMoved = movedOutOnTick.get(id) ?? 0
        const collected = Math.max(0, curCount - prevCount + outMoved)
        this.prevGasPumpCount.set(id, curCount)
        const itemId = d.slotItems[0]?.itemType ?? gasPump.itemId
        if (collected > 0) {
          add(m.produced, itemId, collected)
          if (!this.firstOutputRecorded) {
            this.firstOutputRecorded = true
            this.recordEvent({ tick: t, kind: 'first-output', entityId: id, itemId, count: collected })
          }
        }
        if (!off && gasPump.ratePerMin > 0 && curCount < gasPump.slotCapacity) {
          m.active++
          mt.active++
          if (area) area.activeTicks++
        }
      } else {
        const running = Object.values(d.channelRecipes).some((ch) => ch?.isProgressing)
        if (running && !off) {
          m.active++
          mt.active++
          if (area) area.activeTicks++
        }
      }

      const kind: FaultKind | undefined =
        gasPump && !off && gasPump.ratePerMin > 0 && (d.slotItems[0]?.count ?? 0) >= gasPump.slotCapacity
          ? 'blocked'
          : tickState.fault

      if (kind) {
        m[kind]++
        mt[kind]++
        if (kind === 'blocked') {
          tickBlockedMachines++
          if (area) area.blockedTicks++
        } else if (kind === 'starved') {
          tickStarvedMachines++
          if (area) area.starvedTicks++
        } else if (kind === 'power' && area) {
          area.powerFaultTicks++
        }

        const first = !m.faults[kind]
        const newBlock = kind === 'blocked' && !this.activeBlock.has(id)
        const materials = first || newBlock
          ? faultMaterials(def, entity, d, this.catalog, kind, tickState.missingItemIds)
          : undefined
        m.faults[kind] ??= { tick: t, path: this.trace(id, kind, f), materials }
        if (newBlock) {
          const occ = (this.blockOccurrences.get(id) ?? 0) + 1
          this.blockOccurrences.set(id, occ)
          const outputs = materials?.filter(x => x.basis === 'waiting-output') ?? []
          const mainItem = outputs.length === 1 ? outputs[0].itemId : gasPump?.itemId
          const ev: MajorEvent = {
            tick: t,
            kind: 'block-start',
            entityId: id,
            itemId: mainItem,
            occurrences: occ,
          }
          this.recordEvent(ev)
          this.activeBlock.set(id, ev)
        }
      }

      if (kind !== 'blocked' && this.activeBlock.has(id)) {
        this.activeBlock.get(id)!.endTick = t
        this.activeBlock.delete(id)
      }

      if (tickState.isContainerFull) {
        if (!this.activeStorageFull.has(id)) {
          const occ = (this.storageFullOccurrences.get(id) ?? 0) + 1
          this.storageFullOccurrences.set(id, occ)
          const distinct = new Set(
            d.slotItems.filter((sl) => sl.count > 0 && sl.itemType).map((sl) => sl.itemType!),
          )
          const ev: MajorEvent = {
            tick: t,
            kind: 'storage-full',
            entityId: id,
            itemId: [...distinct][0] ?? undefined,
            mixed: distinct.size > 1,
            occurrences: occ,
          }
          this.recordEvent(ev)
          this.activeStorageFull.set(id, ev)
        }
      } else if (this.activeStorageFull.has(id)) {
        this.activeStorageFull.get(id)!.endTick = t
        this.activeStorageFull.delete(id)
      }
    }

    if (newlyLostIds.length > 0) {
      this.powerLossOccurrences++
      const ev: MajorEvent = {
        tick: t,
        kind: 'power-loss',
        entityId: newlyLostIds[0],
        count: newlyLostIds.length,
        occurrences: this.powerLossOccurrences,
      }
      this.recordEvent(ev)
      const ref = { ev, remaining: { n: newlyLostIds.length } }
      for (const offId of newlyLostIds) this.openPowerLossByEntity.set(offId, ref)
    }
    if (restoredCount > 0) {
      this.powerRestoreOccurrences++
      this.recordEvent({
        tick: t,
        kind: 'power-restore',
        entityId: restoredNow,
        count: restoredCount,
        occurrences: this.powerRestoreOccurrences,
      })
    }

    const grid = f.grid
    if (grid) {
      const deficit = Math.max(0, Math.round(grid.load - grid.supply))
      if (grid.blackout) {
        if (!this.activeGridBlackout) {
          this.gridBlackoutOccurrences++
          const ev: MajorEvent = {
            tick: t,
            kind: 'grid-blackout',
            count: deficit,
            occurrences: this.gridBlackoutOccurrences,
          }
          this.recordEvent(ev)
          this.activeGridBlackout = ev
        }
      } else if (this.activeGridBlackout) {
        this.activeGridBlackout.endTick = t
        this.activeGridBlackout = null
      }

      if (grid.backupSeconds > 0 && !grid.blackout) {
        if (!this.activeGridBackup) {
          this.gridBackupOccurrences++
          const ev: MajorEvent = {
            tick: t,
            kind: 'grid-backup',
            count: deficit,
            occurrences: this.gridBackupOccurrences,
          }
          this.recordEvent(ev)
          this.activeGridBackup = ev
        }
      } else if (this.activeGridBackup) {
        this.activeGridBackup.endTick = t
        this.activeGridBackup = null
      }
    }

    const nextTicksInBucket = prevTicksInBucket + 1
    bucket.powerKw = (bucket.powerKw * prevTicksInBucket + tickPowerKw) / nextTicksInBucket
    bucket.blockedMachines =
      (bucket.blockedMachines * prevTicksInBucket + tickBlockedMachines) / nextTicksInBucket
    bucket.starvedMachines =
      (bucket.starvedMachines * prevTicksInBucket + tickStarvedMachines) / nextTicksInBucket
    for (const [id, w] of Object.entries(s.warehouse)) {
      if (!w.infinite) bucket.warehouseStock[id] = w.count
    }

    const durationSec = t / rate
    for (const area of Object.values(s.byArea)) {
      area.powerKw = durationSec > 0 ? (area.energy * 3600) / durationSec : 0
    }

    this.refreshSegments(t)
  }
}
