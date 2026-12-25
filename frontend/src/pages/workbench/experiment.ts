import type { Blueprint, Catalog, Entity, Frame, Point, Replay } from '../../api/model.ts'
import { owner } from '../../apis/simulation/analysis.ts'
import { label } from './catalog.ts'
import { put, overlap } from './geometry.ts'

export type ExperimentMode = 'strict' | 'free'

export type Trial = {
  original: Blueprint
  members: string[]
  reference: Replay
  strict: boolean
  mode?: ExperimentMode
}

const FIXED_CONFIG_PATTERN =
  /initial|ignoreStock|^aic|^cheatSource|^supplyRatePerMin|^ratePerMin|^itemId/
const CONTROL_CONFIG_PATTERN =
  /initial|ignoreStock|^aic|^cheatSource|^supplyRatePerMin|^ratePerMin|^itemId|^recipeChannelAutomaticModeEnabled|^channelRecipes/

function stableValue(val: unknown): unknown {
  if (val === null || typeof val !== 'object') return val
  if (Array.isArray(val)) return val.map(stableValue)
  const obj = val as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(obj).sort((a, b) => a.localeCompare(b))) {
    out[k] = stableValue(obj[k])
  }
  return out
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false
    }
    return true
  }
  const objA = a as Record<string, unknown>
  const objB = b as Record<string, unknown>
  const keysA = Object.keys(objA)
  const keysB = Object.keys(objB)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) {
    if (!Object.hasOwn(objB, k) || !deepEqual(objA[k], objB[k])) return false
  }
  return true
}

function fixed(e?: Entity) {
  const entries = Object.entries(e?.config ?? {})
    .filter(([k]) => FIXED_CONFIG_PATTERN.test(k))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [k, stableValue(v)] as const)
  return entries
}

// Recompute the whole environment. Preserve the original entity order even if the editor selection order differs.
export function compose(c: Catalog, { original, members, mode }: Trial, part: Blueprint) {
  const selected = new Set(members)
  const removed = members.filter((id) => !Object.hasOwn(part.entities, id))
  const isFree = mode === 'free'
  for (const id of new Set([...members, ...part.entityOrder])) {
    if (!selected.has(id) && Object.hasOwn(original.entities, id)) throw Error('实体 ID 与外部环境冲突')
    if (!isFree && !deepEqual(fixed(original.entities[id]), fixed(part.entities[id])))
      throw Error('对比需保留初始库存、供料和供电计划 · ' + id)
  }
  const next = put(
    original,
    part.entityOrder.map((id) => part.entities[id]),
    removed,
  )
  const issue = overlap(
    c,
    next.entityOrder.map((id) => next.entities[id]),
    new Set(part.entityOrder),
  )
  if (issue) throw Error(issue)
  const internal = (l: Blueprint['slotLinks'][number]) =>
    selected.has(l.source.entityId) &&
    (selected.has(l.target.entityId) || !Object.hasOwn(original.entities, l.target.entityId))
  const links = part.slotLinks.slice()
  next.slotLinks = next.slotLinks.flatMap((l) => (internal(l) ? links.splice(0, 1) : [l])).concat(links)
  return next
}

function safeLabel(c: Catalog, id: string): string {
  return c.names ? label(c, id) : id
}

export function formatBoundaryEntity(c: Catalog, doc: Blueprint, idOrSlot: string): string {
  if (!idOrSlot) return '未知设备'
  if (idOrSlot === 'warehouse' || idOrSlot.startsWith('warehouse/')) {
    const parts = idOrSlot.split('/')
    const item = parts[1]
    return item ? `协议仓库（${safeLabel(c, item)}）` : '协议仓库'
  }
  let entityId = idOrSlot
  const deviceMatch = /^device:([^/]+)/.exec(idOrSlot)
  if (deviceMatch) {
    entityId = deviceMatch[1]
  } else if (idOrSlot.includes('/')) {
    entityId = idOrSlot.split('/')[0]
  }
  const entity = doc.entities[entityId]
  if (entity) {
    const name = safeLabel(c, entity.definitionId)
    return `${name} (${entity.position.x}, ${entity.position.y})`
  }
  const cleanId = entityId.replace(/^device:/, '').split('/')[0]
  if (c.defs[cleanId]) return safeLabel(c, cleanId)
  return cleanId
}

export type ControlVariableDiff = {
  id: string
  scope: 'entity' | 'warehouse' | 'duration'
  entityId?: string
  entityLabel: string
  field: string
  fieldLabel: string
  before: string | number | boolean | null
  after: string | number | boolean | null
}

function formatConfigFieldLabel(field: string): string {
  if (field === 'ratePerMin' || field === 'supplyRatePerMin') return '产速（件/分）'
  if (field === 'cheatSource.itemsPerMinute') return '供货速率（件/分）'
  if (field === 'itemId') return '物种/气种'
  if (field === 'aicPowerOffAt') return '断电时刻（秒）'
  if (field === 'aicRestoreAt') return '复电时刻（秒）'
  if (field === 'channelRecipes') return '加工配方'
  if (field === 'recipeChannelAutomaticModeEnabled') return '自动匹配模式'
  if (field.endsWith('initialItemType')) return '初始物品'
  if (field.endsWith('initialCount')) return '初始数量'
  if (field.endsWith('ignoreStock')) return '无限供货标记'
  return field
}

function normalizeDiffValue(val: unknown): string | number | boolean | null {
  if (val === undefined || val === null) return null
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>
    return Object.keys(obj)
      .sort()
      .map((k) => `${k}=${String(obj[k])}`)
      .join(', ')
  }
  return String(val)
}

export function diffControlVariables(
  c: Catalog,
  baseDoc: Blueprint,
  variantDoc: Blueprint,
  baseSeconds: number,
  variantSeconds: number,
): ControlVariableDiff[] {
  const diffs: ControlVariableDiff[] = []

  if (baseSeconds !== variantSeconds) {
    diffs.push({
      id: 'duration',
      scope: 'duration',
      entityLabel: '仿真时钟',
      field: 'durationSeconds',
      fieldLabel: '仿真时长（秒）',
      before: baseSeconds,
      after: variantSeconds,
    })
  }

  const baseWhStock = baseDoc.aicWarehouse?.stock ?? {}
  const varWhStock = variantDoc.aicWarehouse?.stock ?? {}
  for (const itemId of new Set([...Object.keys(baseWhStock), ...Object.keys(varWhStock)])) {
    const a = baseWhStock[itemId] ?? 0
    const b = varWhStock[itemId] ?? 0
    if (a !== b) {
      diffs.push({
        id: `wh-stock:${itemId}`,
        scope: 'warehouse',
        entityLabel: '协议仓库',
        field: `stock.${itemId}`,
        fieldLabel: `${safeLabel(c, itemId)} · 初始库存`,
        before: a,
        after: b,
      })
    }
  }

  const baseWhRates = baseDoc.aicWarehouse?.rates ?? {}
  const varWhRates = variantDoc.aicWarehouse?.rates ?? {}
  for (const itemId of new Set([...Object.keys(baseWhRates), ...Object.keys(varWhRates)])) {
    const a = baseWhRates[itemId] ?? 0
    const b = varWhRates[itemId] ?? 0
    if (a !== b) {
      diffs.push({
        id: `wh-rate:${itemId}`,
        scope: 'warehouse',
        entityLabel: '协议仓库',
        field: `rates.${itemId}`,
        fieldLabel: `${safeLabel(c, itemId)} · 外部补货（件/分）`,
        before: a,
        after: b,
      })
    }
  }

  const allEntityIds = new Set([...baseDoc.entityOrder, ...variantDoc.entityOrder])
  for (const id of allEntityIds) {
    const ea = baseDoc.entities[id]
    const eb = variantDoc.entities[id]
    if (!ea || !eb) continue
    const cfgA = ea.config ?? {}
    const cfgB = eb.config ?? {}
    const keys = new Set(
      [...Object.keys(cfgA), ...Object.keys(cfgB)].filter((k) => CONTROL_CONFIG_PATTERN.test(k)),
    )
    for (const k of [...keys].sort()) {
      if (deepEqual(cfgA[k], cfgB[k])) continue
      diffs.push({
        id: `entity:${id}:${k}`,
        scope: 'entity',
        entityId: id,
        entityLabel: formatBoundaryEntity(c, variantDoc, id),
        field: k,
        fieldLabel: formatConfigFieldLabel(k),
        before: normalizeDiffValue(cfgA[k]),
        after: normalizeDiffValue(cfgB[k]),
      })
    }
  }

  return diffs
}

export type EntityDiff = {
  added: Entity[]
  deleted: Entity[]
  moved: {
    id: string
    definitionId: string
    entityA: Entity
    entityB: Entity
    from: Point
    to: Point
    fromRotation: number
    toRotation: number
    positionChanged: boolean
    rotationChanged: boolean
  }[]
  modified: {
    id: string
    definitionId: string
    entityA: Entity
    entityB: Entity
    changedKeys: string[]
  }[]
}

/**
 * Pure structural diff between two blueprints for the Ghost Diff canvas overlay.
 */
export function computeEntityDiff(_c: Catalog, docA: Blueprint, docB: Blueprint): EntityDiff {
  const added: Entity[] = []
  const deleted: Entity[] = []
  const moved: EntityDiff['moved'] = []
  const modified: EntityDiff['modified'] = []

  const idsA = new Set(docA.entityOrder)
  const idsB = new Set(docB.entityOrder)

  for (const id of docA.entityOrder) {
    const ea = docA.entities[id]
    if (!ea) continue
    if (!idsB.has(id)) {
      deleted.push(ea)
      continue
    }
    const eb = docB.entities[id]
    const positionChanged = ea.position.x !== eb.position.x || ea.position.y !== eb.position.y
    const rotationChanged = ea.rotation !== eb.rotation
    if (positionChanged || rotationChanged) {
      moved.push({
        id,
        definitionId: eb.definitionId,
        entityA: ea,
        entityB: eb,
        from: { ...ea.position },
        to: { ...eb.position },
        fromRotation: ea.rotation,
        toRotation: eb.rotation,
        positionChanged,
        rotationChanged,
      })
    }
    const cfgA = ea.config ?? {}
    const cfgB = eb.config ?? {}
    const allKeys = new Set([...Object.keys(cfgA), ...Object.keys(cfgB)])
    const changedKeys: string[] = []
    if (ea.definitionId !== eb.definitionId) changedKeys.push('definitionId')
    for (const k of allKeys) {
      if (!deepEqual(cfgA[k], cfgB[k])) changedKeys.push(k)
    }
    if (changedKeys.length > 0) {
      modified.push({
        id,
        definitionId: eb.definitionId,
        entityA: ea,
        entityB: eb,
        changedKeys: changedKeys.sort(),
      })
    }
  }

  for (const id of docB.entityOrder) {
    if (!idsA.has(id) && docB.entities[id]) {
      added.push(docB.entities[id])
    }
  }

  return { added, deleted, moved, modified }
}

type Amounts = Record<string, number>
const empty = (): Amounts => Object.create(null)
function count(row: Amounts, id: string, n: number) {
  row[id] = (row[id] ?? 0) + n
}

export function totals(r: Replay, ids: string[]) {
  const s = r.summary!
  let energy = 0,
    active = 0,
    productive = 0,
    blocked = 0,
    transport = 0
  const produced = empty()
  for (const id of ids) {
    const m = s.machines[id]
    if (!m) continue
    energy += m.energy
    if (m.producer) {
      active += m.active
      productive++
    }
    blocked += m.blocked
    transport += m.transport
    for (const [k, n] of Object.entries(m.produced)) count(produced, k, n)
  }
  return {
    produced,
    energy,
    transport,
    blocked: blocked / s.rate,
    utilisation: productive ? (100 * active) / (s.ticks * productive) : undefined,
  }
}

export function boundary(c: Catalog, doc: Blueprint, r: Replay, ids: string[]) {
  const members = new Set(ids)
  const adjacent = new Set<string>()
  for (const [a, b] of r.links) if (members.has(a) !== members.has(b)) adjacent.add(members.has(a) ? b : a)
  const sensors = [...ids, ...adjacent]
    .sort()
    .map((id) => {
      const def = c.defs[doc.entities[id]?.definitionId]
      const capacities = new Map(
        def?.storageSlotGroups.flatMap((g, i) =>
          g.slots.map(
            (s, j) =>
              [
                g.id + '/' + s.id,
                Number(
                  doc.entities[id]?.config['storageSlotGroups[' + i + '].slots[' + j + '].capacity'] ??
                    s.capacity,
                ),
              ] as const,
          ),
        ),
      )
      return { id, external: !members.has(id), capacities, demand: def?.powerDemand }
    })
    .filter((t) => t.external || t.demand)
  return (frame: Frame) => {
    const moves = frame.transfers.flatMap((t) => {
      const input = members.has(owner(t.targetSlotId))
      return input !== members.has(owner(t.sourceSlotId))
        ? [{ input, item: t.itemType, n: t.amount, from: t.sourceSlotId, to: t.targetSlotId }]
        : []
    })
    const power: string[] = [],
      off: string[] = [],
      waiting: string[] = [],
      full: string[] = [],
      unknown: string[] = []
    for (const { id, external, capacities, demand } of sensors) {
      const d = frame.devices[id]
      if (!d) {
        unknown.push(id)
        continue
      }
      if (demand) {
        if (d.powerStatus === 'out-of-power-range') off.push(id)
        else if (d.powerStatus === 'in-power-range') power.push(id)
        else unknown.push(id)
      }
      if (external) {
        if (Object.values(d.channelRecipes).some((ch) => ch?.state === 'waiting-output')) waiting.push(id)
        for (const slot of d.slotItems) {
          const slotKey = slot.storageGroupId + '/' + slot.slotId
          const cap = capacities.get(slotKey)
          if (cap && cap > 0 && !slot.ignoreStock && slot.count >= cap)
            full.push(id + '/' + slotKey + '/' + slot.viewRole)
        }
      }
    }
    return { tick: frame.tickNumber, moves, power, off, waiting, full, unknown }
  }
}

export type Sample = ReturnType<ReturnType<typeof boundary>>

export type SemanticFrameDiffKind = 'throughput-gain' | 'throughput-loss' | 'state-change' | 'same'

export type SemanticFrameDiff = {
  kind: SemanticFrameDiffKind
  changed: boolean
  outputDeltaByItem: Record<string, number>
  inputDeltaByItem: Record<string, number>
  netDeltaByItem: Record<string, number>
  stateDiffs: {
    offAdded: string[]
    offRemoved: string[]
    waitingAdded: string[]
    waitingRemoved: string[]
    fullAdded: string[]
    fullRemoved: string[]
    unknownAdded: string[]
    unknownRemoved: string[]
  }
}

function diffSets(a: string[], b: string[]): { added: string[]; removed: string[] } {
  const setA = new Set(a)
  const setB = new Set(b)
  const added: string[] = []
  const removed: string[] = []
  for (const x of setB) if (!setA.has(x)) added.push(x)
  for (const x of setA) if (!setB.has(x)) removed.push(x)
  added.sort()
  removed.sort()
  return { added, removed }
}

/**
 * Pure semantic frame comparison: aggregates net cross-boundary inflow/outflow per itemType
 * and set-diffs external power-off / blocked / full IDs with zero array-order noise and zero JSON.stringify.
 */
export function compareFramesSemantic(va: Sample, vb: Sample): SemanticFrameDiff {
  const inA = new Map<string, number>()
  const outA = new Map<string, number>()
  const inB = new Map<string, number>()
  const outB = new Map<string, number>()
  const allItems = new Set<string>()

  for (const m of va.moves) {
    allItems.add(m.item)
    const map = m.input ? inA : outA
    map.set(m.item, (map.get(m.item) ?? 0) + m.n)
  }
  for (const m of vb.moves) {
    allItems.add(m.item)
    const map = m.input ? inB : outB
    map.set(m.item, (map.get(m.item) ?? 0) + m.n)
  }

  const outputDeltaByItem: Record<string, number> = {}
  const inputDeltaByItem: Record<string, number> = {}
  const netDeltaByItem: Record<string, number> = {}
  let totalOutDelta = 0
  let totalInDelta = 0
  let hasFlowChange = false

  for (const item of [...allItems].sort()) {
    const dOut = (outB.get(item) ?? 0) - (outA.get(item) ?? 0)
    const dIn = (inB.get(item) ?? 0) - (inA.get(item) ?? 0)
    const dNet = dOut - dIn
    if (dOut !== 0) {
      outputDeltaByItem[item] = dOut
      totalOutDelta += dOut
      hasFlowChange = true
    }
    if (dIn !== 0) {
      inputDeltaByItem[item] = dIn
      totalInDelta += dIn
      hasFlowChange = true
    }
    if (dNet !== 0) {
      netDeltaByItem[item] = dNet
    }
  }

  const offDiff = diffSets(va.off, vb.off)
  const waitDiff = diffSets(va.waiting, vb.waiting)
  const fullDiff = diffSets(va.full, vb.full)
  const unkDiff = diffSets(va.unknown, vb.unknown)

  const hasStateChange =
    offDiff.added.length > 0 ||
    offDiff.removed.length > 0 ||
    waitDiff.added.length > 0 ||
    waitDiff.removed.length > 0 ||
    fullDiff.added.length > 0 ||
    fullDiff.removed.length > 0 ||
    unkDiff.added.length > 0 ||
    unkDiff.removed.length > 0

  let kind: SemanticFrameDiffKind = 'same'
  if (totalOutDelta > 0) kind = 'throughput-gain'
  else if (totalOutDelta < 0) kind = 'throughput-loss'
  else if (totalInDelta !== 0 || hasFlowChange || hasStateChange) kind = 'state-change'

  return {
    kind,
    changed: kind !== 'same',
    outputDeltaByItem,
    inputDeltaByItem,
    netDeltaByItem,
    stateDiffs: {
      offAdded: offDiff.added,
      offRemoved: offDiff.removed,
      waitingAdded: waitDiff.added,
      waitingRemoved: waitDiff.removed,
      fullAdded: fullDiff.added,
      fullRemoved: fullDiff.removed,
      unknownAdded: unkDiff.added,
      unknownRemoved: unkDiff.removed,
    },
  }
}

function accumulator() {
  return {
    input: empty(),
    output: empty(),
    events: 0,
    off: 0,
    waiting: 0,
    full: 0,
    unknown: 0,
    first: undefined as number | undefined,
  }
}

function record(t: ReturnType<typeof accumulator>, v: Sample) {
  for (const m of v.moves) {
    t.first ??= v.tick
    t.events++
    count(m.input ? t.input : t.output, m.item, m.n)
  }
  if (!v.tick) return
  for (const k of ['off', 'waiting', 'full', 'unknown'] as const) if (v[k].length) t[k]++
}

function reader(r: Replay) {
  let frames = r.frames
  return async (t: number) => {
    if (t < frames[0]?.tickNumber || t > (frames.at(-1)?.tickNumber ?? -1) || !frames.length)
      frames = await r.read!(t)
    const f = frames[t - frames[0]?.tickNumber]
    if (!f || f.tickNumber !== t) throw Error('边界实录缺少第 ' + t + ' 拍')
    return f
  }
}

export async function compare(
  c: Catalog,
  trial: Trial,
  part: Blueprint,
  result: Replay,
  signal: AbortSignal,
  onProgress?: (pct: number, tick: number, end: number) => void,
) {
  const { reference, original, members } = trial
  const a = boundary(c, original, reference, members),
    b = boundary(c, compose(c, trial, part), result, part.entityOrder)
  const A = accumulator(),
    B = accumulator(),
    readA = reader(reference),
    readB = reader(result)
  const end = reference.summary!.ticks
  if (result.summary!.ticks !== end || result.rate !== reference.rate) throw Error('两次运行的时钟或时长不同')
  let changes = 0,
    gainFrames = 0,
    lossFrames = 0,
    stateFrames = 0,
    first: number | undefined
  for (let tick = 0; tick <= end; tick++) {
    signal.throwIfAborted()
    const [fa, fb] = await Promise.all([readA(tick), readB(tick)])
    const va = a(fa),
      vb = b(fb)
    record(A, va)
    record(B, vb)
    const sem = compareFramesSemantic(va, vb)
    if (sem.changed) {
      changes++
      first ??= tick
      if (sem.kind === 'throughput-gain') gainFrames++
      else if (sem.kind === 'throughput-loss') lossFrames++
      else stateFrames++
    }
    if (tick % 256 === 255) {
      onProgress?.(Math.min(99, Math.round((tick * 100) / Math.max(1, end))), tick, end)
      await new Promise((done) => setTimeout(done, 0))
    }
  }
  onProgress?.(100, end, end)
  return { A, B, changes, gainFrames, lossFrames, stateFrames, first, end }
}
