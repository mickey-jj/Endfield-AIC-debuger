import type { Blueprint, Catalog } from '../../api/model.ts'
import { Meter, type RunSummary } from './analysis.ts'
import { ReplayIndustrialMessage } from './messages.ts'

export type ScenarioOption =
  | { id: string; title: string; kind: 'submit' | 'power'; entityId: string; itemId?: never }
  | { id: string; title: string; kind: 'stock'; itemId: string; count: number; entityId?: never }

type MachineMetrics = {
  produced: number
  blockedSeconds: number
  starvedSeconds: number
  powerLossSeconds: number
}

export type ScenarioMetrics = MachineMetrics & {
  perMinute: number
  energyKwh: number
  transfers: number
  outputs: Record<string, number>
  machines: Record<string, MachineMetrics>
}

export type ScenarioRequest = {
  c: Catalog
  doc: Blueprint
  baseline: RunSummary
  strictBase: boolean
  optionId: string
  itemId: string
  signal: AbortSignal
  onProgress?: (stage: 'A' | 'B', fraction: number) => void
}

export type ScenarioBatchRequest = Omit<ScenarioRequest, 'optionId'> & {
  optionIds: string[]
  onOption?: (id: string) => void
}

export function scenarioOptions(doc: Blueprint, baseline: RunSummary): ScenarioOption[] {
  const options: ScenarioOption[] = []
  const full = new Set(baseline.events.filter(e => e.kind === 'storage-full').map(e => e.entityId))
  const others: ScenarioOption[] = []
  for (const id of doc.entityOrder) {
    const { definitionId, config } = doc.entities[id]
    const channels = config.channelRecipes as Record<string, unknown> | undefined
    if (definitionId === 'storager_1' && !channels?.warehouse_submit) {
      const label = full.has(id) ? '满箱' : '储存箱'
      const list = full.has(id) ? options : others
      list.push({ id: 'submit/' + id, kind: 'submit', entityId: id, title: label + '开启转仓 · ' + id })
    }
    const scheduled = typeof config.aicPowerOffAt === 'number' ||
      (Array.isArray(config.aicSchedule) && config.aicSchedule.some(t => t?.powered === false))
    if (scheduled && baseline.machines[id]?.power > 0) {
      options.push({ id: 'power/' + id, kind: 'power', entityId: id, title: '取消计划停电 · ' + id })
    }
  }
  // Only change stock in an already finite warehouse. Introducing a warehouse
  // profile in a sandbox would silently change the conditions for other items.
  const wh = doc.aicWarehouse
  const preset = doc.entityOrder.some(id => Array.isArray(doc.entities[id].config.aicWarehouse90000))
  if (preset || (wh && (Object.keys(wh.stock).length || Object.keys(wh.rates).length))) {
    const inputs = new Set(doc.slotLinks.filter(l => l.target.entityId === 'warehouse').map(l => l.target.slotId))
    const items = new Set([...inputs, ...Object.keys(baseline.warehouse)])
    for (const itemId of items) {
      const w = baseline.warehouse[itemId]
      if (w?.infinite) continue
      const start = w?.start ?? wh?.stock[itemId] ?? 0
      const cap = Math.min(90000, w?.cap ?? 90000)
      const empty = inputs.has(itemId) && !w?.count && start < cap
      const filled = w?.count >= cap && start > 0
      if (!empty && !filled) continue
      const count = empty ? cap : 0
      options.push({ id: 'stock/' + itemId, kind: 'stock', itemId, count,
        title: '期初库存 ' + start + ' → ' + count + ' · ' + itemId })
    }
  }
  return options.concat(others)
}

function changeCopy(doc: Blueprint, option: ScenarioOption) {
  const copy = structuredClone(doc)
  if (option.kind === 'stock') {
    const wh = copy.aicWarehouse ?? { stock: {}, rates: {} }
    copy.aicWarehouse = { ...wh, stock: { ...wh.stock, [option.itemId]: option.count } }
  } else {
    const cfg = copy.entities[option.entityId].config
    if (option.kind === 'submit') {
      cfg.channelRecipes = { ...(cfg.channelRecipes as object), warehouse_submit: 'r_warehouse_submit' }
    } else {
      delete cfg.aicPowerOffAt
      delete cfg.aicRestoreAt
      delete cfg.aicSchedule
    }
  }
  return copy
}

function metrics(doc: Blueprint, s: RunSummary, itemId: string, transfers: number): ScenarioMetrics {
  const produced = s.produced[itemId] ?? 0
  const machines: Record<string, MachineMetrics> = Object.create(null)
  let blocked = 0, starved = 0, power = 0
  for (const [id, m] of Object.entries(s.machines)) {
    blocked += m.blocked
    starved += m.starved
    power += m.power
    machines[id] = {
      // Pump collections are inventory operations and excluded from global recipe commits.
      produced: doc.entities[id]?.definitionId === 'gas_pump_1' ? 0 : m.produced[itemId] ?? 0,
      blockedSeconds: m.blocked / s.rate,
      starvedSeconds: m.starved / s.rate,
      powerLossSeconds: m.power / s.rate,
    }
  }
  return {
    produced, outputs: s.produced, machines, transfers,
    perMinute: produced * 60 * s.rate / s.ticks,
    blockedSeconds: blocked / s.rate,
    starvedSeconds: starved / s.rate,
    powerLossSeconds: power / s.rate,
    energyKwh: s.energy,
  }
}

// Compare all observed counts and time bins, without relying on JSON property order.
function equivalent(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const lhs = a as Record<string, unknown>, rhs = b as Record<string, unknown>
  return Object.keys(lhs).length === Object.keys(rhs).length &&
    Object.keys(lhs).every(k => Object.hasOwn(rhs, k) && equivalent(lhs[k], rhs[k]))
}

async function measure(doc: Blueprint, revision: number, request: ScenarioBatchRequest) {
  const { c, baseline, strictBase, itemId, signal, onProgress } = request
  const seconds = baseline.ticks / baseline.rate
  const stage = revision === 1 ? 'A' : 'B'
  const msg = new ReplayIndustrialMessage(doc, seconds, revision, strictBase, c)
  const check = (s: RunSummary | undefined, transfers: number) => {
    signal.throwIfAborted()
    if (!s || s.ticks !== baseline.ticks || s.rate !== baseline.rate) throw Error('复算缺少完整终帧')
    if (stage === 'A' && !equivalent(baseline, s)) throw Error('原图复算与当前回放不一致，请重新运行后再比较')
    return metrics(doc, s, itemId, transfers)
  }
  const progress = (tick: number) => onProgress?.(stage, tick / baseline.ticks)
  progress(0)
  signal.throwIfAborted()
  if (typeof Worker === 'undefined') {
    // Headless tests have no replay worker. Stream complete frames through the same meter.
    let meter: Meter | undefined
    for await (const r of msg.records(signal)) {
      signal.throwIfAborted()
      if (r.type === 'rejected') throw Error(r.issues.join('；') || '复算被拒绝')
      if (r.type === 'prepared') meter = new Meter(doc, c, r.links, r.rate)
      if (r.type === 'frame') {
        meter!.push(r.frame)
        progress(r.frame.tickNumber)
      }
      if (r.type === 'complete') return check(meter?.summary, r.transfers)
    }
    throw Error('缺少复算结果')
  }
  // ReplayIndustrialMessage normally keeps its archive worker alive for seeking.
  // These temporary runs do not need a cursor, so release each one before the next.
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    const result = await msg.send(controller.signal, partial => progress(partial.latest?.tickNumber ?? 0))
    if (result.verdict === 'Rejected') throw Error(result.issues.join('；') || '复算被拒绝')
    progress(baseline.ticks)
    return check(result.summary, result.transfers)
  } finally {
    signal.removeEventListener('abort', abort)
    controller.abort()
  }
}

export async function runScenarios(request: ScenarioBatchRequest) {
  const { doc, baseline, itemId, optionIds, signal, onOption } = request
  signal.throwIfAborted()
  const duration = baseline.ticks / baseline.rate
  if (!Number.isSafeInteger(duration) || duration <= 0 || !itemId) throw Error('请选择目标物料并运行完整仿真')
  const available = new Map(scenarioOptions(doc, baseline).map(o => [o.id, o]))
  if (!optionIds.length) throw Error('请先选择复算方案')
  const options = [...new Set(optionIds)].map(id => {
    const option = available.get(id)
    if (!option) throw Error('当前回放不支持此方案')
    return option
  })
  const a = structuredClone(doc)
  const before = await measure(a, 1, request)
  const variants: { optionId: string; after: ScenarioMetrics }[] = []
  for (const option of options) {
    signal.throwIfAborted()
    onOption?.(option.id)
    const after = await measure(changeCopy(a, option), variants.length + 2, request)
    variants.push({ optionId: option.id, after })
  }
  signal.throwIfAborted()
  return { before, variants }
}

export async function runScenario({ optionId, ...request }: ScenarioRequest) {
  const { before, variants } = await runScenarios({ ...request, optionIds: [optionId] })
  return { before, after: variants[0].after }
}
