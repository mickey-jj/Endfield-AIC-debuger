import { z } from 'zod'
import { covered, pump } from './resources.ts'
import { inferTopologicalRecipes } from './blueprints.ts'
import {
  blueprintSchema,
  type Blueprint,
  type Catalog,
  type Entity,
  type Frame,
  type Point,
} from '../../api/model.ts'
import {
  add,
  steps,
  occupancy,
  ports,
  key,
  bounds,
  rect,
  create,
  put,
  subgraph,
  overlap,
} from './geometry.ts'

export type PortIsolationOverride = {
  itemId?: string
  ratePerMin: number
  offsetConflict?: boolean
}

export type PortIsolationOverrides = Record<string, PortIsolationOverride>

export type PortIsolationConfig = {
  portKey: string
  entityId: string
  portId: string
  direction: 'input' | 'output'
  medium: 'belt' | 'pipe'
  itemId?: string
  candidateItems: string[]
  ratePerMin: number
  conflict: boolean
  conflictReason?: string
  offsetApplied?: boolean
  cell: Point
  dir: number
}

function resolveOverride(
  overrides: PortIsolationOverrides | undefined,
  portKey: string,
  ownerId: string,
  portId: string,
  cellKey: string,
): PortIsolationOverride | undefined {
  if (!overrides) return undefined
  return (
    overrides[portKey] ??
    overrides[`${ownerId}:${portId}`] ??
    overrides[`${ownerId}/${portId}`] ??
    overrides[cellKey]
  )
}

function clampPerMin(rate: number): number {
  if (!Number.isFinite(rate)) return 0
  return Math.max(0, Math.min(480, Math.round(rate)))
}

function collectCrossings(c: Catalog, doc: Blueprint, ids: string[], defaultRate = 120) {
  const members = new Set(ids)
  const entities = ids.map((id) => doc.entities[id]).filter(Boolean)
  const grid = occupancy(c, Object.values(doc.entities))
  const inference = inferTopologicalRecipes(c, doc)

  function items(e: Entity, input: boolean, pipe: boolean): string[] {
    const cfg = e.config
    const explicitIds = Object.values((cfg.channelRecipes ?? {}) as Record<string, string>)
    const inferredIds = (inference.machines[e.id] ?? [])
      .map((m) => m.recipeId)
      .filter((rid): rid is string => typeof rid === 'string' && rid.length > 0)
    const recipeIds = explicitIds.length ? explicitIds : inferredIds
    const recipes = recipeIds.map((id) => c.recipeDefinitions.find((r) => r.id === id))
    const required = recipes.flatMap((r) => (input ? r?.inputs : r?.outputs) ?? []).map((t) => t.itemId)
    const preset = Object.entries(cfg).flatMap(([k, v]) =>
      k.endsWith('initialItemType') && typeof v === 'string' ? [v] : [],
    )
    const reached = input ? (inference.reachableByEntity[e.id] ?? []) : []
    const combined = [...new Set([...required, ...preset])]
    const list = combined.length ? combined : reached
    return [...new Set(list.filter((id) => (pipe ? c.itemDomains[id] > 1 : c.itemDomains[id] === 1)))]
  }

  function adjacent(e: Entity, input: boolean, pipe: boolean, visited = new Set<string>()): string[] {
    if (visited.has(e.id) || visited.size > 128) return []
    visited.add(e.id)
    const known = items(e, !input, pipe)
    if (known.length) return known
    return ports(c, e)
      .filter((t) => t.input === input && t.pipe === pipe)
      .flatMap((p) =>
        (grid.get(key(p.neighbor)) ?? [])
          .filter((next) =>
            ports(c, next).some(
              (t) =>
                t.pipe === pipe &&
                t.input !== input &&
                key(t.neighbor) === key(p.cell) &&
                key(t.cell) === key(p.neighbor),
            ),
          )
          .flatMap((next) => adjacent(next, input, pipe, visited)),
      )
  }

  const crossings: {
    portKey: string
    portId: string
    input: boolean
    pipe: boolean
    item?: string
    candidateItems: string[]
    cell: Point
    dir: number
    owner: string
    defaultRate: number
  }[] = []

  for (const e of entities) {
    for (const p of ports(c, e)) {
      const other = grid
        .get(key(p.neighbor))
        ?.find(
          (x) =>
            !members.has(x.id) &&
            ports(c, x).some(
              (t) =>
                t.pipe === p.pipe &&
                t.input !== p.input &&
                key(t.cell) === key(p.neighbor) &&
                key(t.neighbor) === key(p.cell),
            ),
        )
      if (!other) continue
      const candidates = [...new Set(adjacent(other, p.input, p.pipe))]
      const fallback = items(e, p.input, p.pipe)
      const item =
        candidates.length === 1
          ? candidates[0]
          : !candidates.length && fallback.length === 1
            ? fallback[0]
            : undefined
      const portId = p.port.id
      const portKey = `${e.id}:${portId}:${p.cell.x},${p.cell.y}`
      crossings.push({
        portKey,
        portId,
        input: p.input,
        pipe: p.pipe,
        item,
        candidateItems: candidates.length ? candidates : fallback,
        cell: p.neighbor,
        dir: p.dir,
        owner: e.id,
        defaultRate,
      })
    }
  }

  return { entities, members, crossings, inference }
}

/**
 * Returns all cross-boundary ports for a selection with conflict detection and
 * forward-topological item inference, ready for per-port isolation UI (`0-480`/min).
 */
export function analyzeBoundaryPorts(
  c: Catalog,
  doc: Blueprint,
  ids: string[],
  defaultRate = 120,
): PortIsolationConfig[] {
  const { entities, crossings } = collectCrossings(c, doc, ids, defaultRate)
  const cellCounts = new Map<string, number>()
  for (const edge of crossings) {
    const at = key(edge.cell)
    cellCounts.set(at, (cellCounts.get(at) ?? 0) + 1)
  }
  const baseOccupancy = occupancy(c, entities)
  return crossings.map((edge) => {
    const at = key(edge.cell)
    const sharedCell = (cellCounts.get(at) ?? 0) > 1
    const unknownInput = edge.input && !edge.item
    const occupied = baseOccupancy.has(at)
    const conflict = sharedCell || unknownInput || occupied
    const conflictReason = sharedCell
      ? '边界共格冲突'
      : unknownInput
        ? '入料无法唯一确定'
        : occupied
          ? '端点占格冲突'
          : undefined
    return {
      portKey: edge.portKey,
      entityId: edge.owner,
      portId: edge.portId,
      direction: edge.input ? 'input' : 'output',
      medium: edge.pipe ? 'pipe' : 'belt',
      itemId: edge.item,
      candidateItems: edge.candidateItems,
      ratePerMin: edge.input ? defaultRate : 0,
      conflict,
      conflictReason,
      cell: edge.cell,
      dir: edge.dir,
    }
  })
}

export function inspectSelection(
  c: Catalog,
  doc: Blueprint,
  ids: string[],
  rateOrOverrides: number | PortIsolationOverrides = 120,
) {
  const isOverrideMap = typeof rateOrOverrides === 'object' && rateOrOverrides !== null
  const defaultRate = typeof rateOrOverrides === 'number' ? rateOrOverrides : 120
  const overrides = isOverrideMap ? rateOrOverrides : undefined

  const { entities, members, crossings, inference } = collectCrossings(c, doc, ids, defaultRate)
  const area = bounds(c, entities)
  const net = new Map<string, number>()
  const warnings: string[] = []
  let hasInferred = false
  const ambiguous: { entityId: string; candidateCount: number; note: string }[] = []

  for (const e of entities) {
    const d = c.defs[e.definitionId]
    if (!d?.tags.includes('Producer')) continue
    const explicitIds = Object.values((e.config.channelRecipes ?? {}) as Record<string, string>)
    if (explicitIds.length > 0) {
      for (const id of explicitIds) {
        const r = c.recipeDefinitions.find((rc) => rc.id === id)
        if (!r || !r.durationSeconds) continue
        for (const [list, sign] of [
          [r.inputs, -1],
          [r.outputs, 1],
        ] as const) {
          for (const t of list) {
            net.set(t.itemId, (net.get(t.itemId) ?? 0) + (sign * t.amount * 60) / r.durationSeconds)
          }
        }
      }
      continue
    }

    // Use forward topological recipe inference for auto-match machines without explicit channelRecipes
    const recs = inference.machines[e.id] ?? []
    for (const rec of recs) {
      if (rec.status === 'ambiguous') {
        ambiguous.push({
          entityId: e.id,
          candidateCount: rec.candidateCount ?? 0,
          note: rec.note ?? '多配方候选',
        })
        continue
      }
      if (rec.inferred) hasInferred = true
      for (const inp of rec.inputs) net.set(inp.itemId, (net.get(inp.itemId) ?? 0) - inp.perMin)
      for (const out of rec.outputs) net.set(out.itemId, (net.get(out.itemId) ?? 0) + out.perMin)
    }
  }

  const vents = entities
    .filter((e) => e.definitionId === pump)
    .flatMap((e) => covered(c, e, Object.values(doc.entities)).map((n) => n.id))
  let isolated = subgraph(doc, [...ids, ...vents])
  const extra: Entity[] = []
  const used = new Set<string>()
  const portConfigs: PortIsolationConfig[] = []

  for (const edge of crossings) {
    const at = key(edge.cell)
    const ov = resolveOverride(overrides, edge.portKey, edge.owner, edge.portId, at)
    const item = ov?.itemId ?? edge.item
    const rate = ov ? clampPerMin(ov.ratePerMin) : defaultRate
    const portEntry: PortIsolationConfig = {
      portKey: edge.portKey,
      entityId: edge.owner,
      portId: edge.portId,
      direction: edge.input ? 'input' : 'output',
      medium: edge.pipe ? 'pipe' : 'belt',
      itemId: item,
      candidateItems: edge.candidateItems,
      ratePerMin: edge.input ? rate : 0,
      conflict: false,
      cell: edge.cell,
      dir: edge.dir,
    }

    if (edge.input && rate === 0) {
      portConfigs.push(portEntry)
      continue
    }
    if (edge.input && !item) {
      warnings.push(at + ' 入料无法唯一确定，保留空口')
      portEntry.conflict = true
      portEntry.conflictReason = '入料无法唯一确定'
      portConfigs.push(portEntry)
      continue
    }

    const wireDefId = (edge.pipe ? 'pipe' : 'belt') + '_straight_1x1'
    const wireRot = 90 * ((edge.dir + (edge.input ? 1 : 3)) % 4)
    const kind = edge.pipe ? (item && c.itemDomains[item] === 4 ? 'gas' : 'liquid') : 'solid'
    const owner = c.defs[doc.entities[edge.owner].definitionId]
    const extend = !['beltLogistics', 'pipeLogistics', 'hidden'].includes(owner.uiGroup)

    const makeSource = (pos: Point) => {
      const source = create('cheat_infinite_' + kind, pos, 0, 'boundary-' + crypto.randomUUID())
      if (edge.input && rate > 0) {
        source.config = {
          'storageSlotGroups[1].slots[0].initialItemType': item,
          'storageSlotGroups[1].slots[0].initialCount': 1,
          'storageSlotGroups[1].slots[0].ignoreStock': true,
          'cheatSource.itemsPerMinute': rate,
        }
      } else {
        source.config = { 'cheatSource.itemsPerMinute': 0 }
      }
      return source
    }

    const tryOffset = Boolean(ov?.offsetConflict)
    const cellOccupied = used.has(at)
    let added: Entity[] | null = null
    let offsetApplied = false

    if (!cellOccupied) {
      const wire = create(wireDefId, edge.cell, wireRot)
      const source = makeSource(extend ? add(edge.cell, steps[edge.dir]) : edge.cell)
      const candidate = extend ? [wire, source] : [source]
      if (!overlap(c, [...entities, ...extra, ...candidate], new Set(candidate.map((e) => e.id)))) {
        added = candidate
      }
    }

    // 1-cell conflict offset avoidance when requested
    if (!added && tryOffset) {
      const shifted1 = add(edge.cell, steps[edge.dir])
      const shifted2 = add(shifted1, steps[edge.dir])
      if (!used.has(key(shifted1))) {
        const w1 = create(wireDefId, shifted1, wireRot)
        const src = makeSource(shifted2)
        const candidate = [w1, src]
        if (!overlap(c, [...entities, ...extra, ...candidate], new Set(candidate.map((e) => e.id)))) {
          added = candidate
          offsetApplied = true
          used.add(key(shifted1))
        }
      }
    }

    if (!added) {
      if (cellOccupied) {
        warnings.push(at + ' 边界共格，未重复添加')
        portEntry.conflict = true
        portEntry.conflictReason = '边界共格'
      } else {
        warnings.push(at + ' 端点占格冲突')
        portEntry.conflict = true
        portEntry.conflictReason = '端点占格冲突'
      }
      portConfigs.push(portEntry)
      continue
    }

    if (!cellOccupied) used.add(at)
    if (offsetApplied) portEntry.offsetApplied = true
    extra.push(...added)
    portConfigs.push(portEntry)
  }

  const supplies = Object.values(doc.entities).filter(
    (e) =>
      !members.has(e.id) &&
      c.defs[e.definitionId].ranges.some((t) => {
        const r = t.localRect
        return (
          t.interactionKind === 'power' &&
          entities.some((dev) => {
            const b = rect(c, dev),
              x = e.position.x + r.x,
              y = e.position.y + r.y
            return (
              c.defs[dev.definitionId].powerDemand > 0 &&
              x < b.x + b.w &&
              y < b.y + b.h &&
              x + r.width > b.x &&
              y + r.height > b.y
            )
          })
        )
      }),
  )
  isolated = put(isolated, [...extra, ...supplies])

  return {
    crossings,
    ports: portConfigs,
    net: [...net].filter(([, n]) => n !== 0),
    warnings,
    isolated,
    area,
    power: entities.reduce((a, e) => a + c.defs[e.definitionId].powerDemand, 0),
    compact: Math.round((100 * occupancy(c, entities).size) / Math.max(1, area.w * area.h)),
    supplies: supplies.length,
    inferred: hasInferred,
    inferenceNote: hasInferred ? '拓扑推导理论值' : undefined,
    ambiguous,
  }
}

/**
 * Pure function returning a new Schema 7 copy blueprint initialized with the exact
 * device slot stocks from `frame.devices` (and warehouse stock if provided or present
 * on the frame) so the user can edit and hot-continue simulation from any paused tick.
 */
export function forkFromTick(
  c: Catalog,
  doc: Blueprint,
  frame: Frame,
  warehouseStock?: Record<string, number>,
): Blueprint {
  const entities: Record<string, Entity> = {}
  for (const id of doc.entityOrder) {
    const src = doc.entities[id]
    if (!src) continue
    const def = c.defs[src.definitionId]
    const nextConfig: Record<string, unknown> = structuredClone(src.config ?? {})
    const snap = frame.devices[id]
    if (def && snap) {
      const slotLookup = new Map<string, (typeof snap.slotItems)[number]>()
      for (const s of snap.slotItems) {
        slotLookup.set(`${s.storageGroupId}/${s.slotId}`, s)
      }
      def.storageSlotGroups.forEach((group, gi) => {
        group.slots.forEach((slot, si) => {
          const prefix = `storageSlotGroups[${gi}].slots[${si}].`
          const observed = slotLookup.get(`${group.id}/${slot.id}`)
          if (!observed) return
          const isIgnored = Boolean(observed.ignoreStock ?? nextConfig[prefix + 'ignoreStock'] ?? slot.ignoreStock)
          if (isIgnored) {
            if (observed.itemType) nextConfig[prefix + 'initialItemType'] = observed.itemType
            return
          }
          if (observed.itemType && observed.count > 0) {
            nextConfig[prefix + 'initialItemType'] = observed.itemType
            nextConfig[prefix + 'initialCount'] = Math.max(0, Math.round(observed.count))
          } else {
            delete nextConfig[prefix + 'initialItemType']
            nextConfig[prefix + 'initialCount'] = 0
          }
        })
      })
    }
    entities[id] = {
      ...src,
      position: { ...src.position },
      config: nextConfig,
      tags: Array.isArray(src.tags) ? [...src.tags] : [],
    }
  }

  let nextWarehouse = doc.aicWarehouse
    ? {
        stock: { ...doc.aicWarehouse.stock },
        rates: { ...doc.aicWarehouse.rates },
      }
    : undefined

  const infiniteSet = new Set(c.routeRules?.infiniteItems ?? [])
  const warehouseSet = new Set(c.rules?.virtualWarehouseItems ?? [])
  const isWarehouseStockItem = (itemId: string) =>
    !infiniteSet.has(itemId) && (!warehouseSet.size || warehouseSet.has(itemId))

  if (warehouseStock) {
    const clamped: Record<string, number> = {}
    for (const [itemId, n] of Object.entries(warehouseStock)) {
      if (!isWarehouseStockItem(itemId)) continue
      clamped[itemId] = Math.max(0, Math.min(90000, Math.round(n)))
    }
    nextWarehouse = {
      stock: clamped,
      rates: { ...(doc.aicWarehouse?.rates ?? {}) },
    }
  } else if (frame.warehouseStats?.items) {
    const stockFromFrame: Record<string, number> = { ...(doc.aicWarehouse?.stock ?? {}) }
    let hasCount = false
    for (const [itemId, entry] of Object.entries(frame.warehouseStats.items)) {
      if (entry.infinite === true || !isWarehouseStockItem(itemId)) continue
      if (typeof entry.warehouseCount === 'number' && Number.isFinite(entry.warehouseCount)) {
        if (entry.warehouseCount > 0 || Object.hasOwn(stockFromFrame, itemId)) {
          stockFromFrame[itemId] = Math.max(0, Math.min(90000, Math.round(entry.warehouseCount)))
          hasCount = true
        }
      }
    }
    if (hasCount) {
      nextWarehouse = {
        stock: stockFromFrame,
        rates: { ...(doc.aicWarehouse?.rates ?? {}) },
      }
    }
  }

  const now = new Date().toISOString()
  return {
    ...doc,
    blueprintId: crypto.randomUUID(),
    name: `${doc.name} · 第 ${frame.tickNumber} 拍续跑`,
    updatedAt: now,
    entities,
    entityOrder: [...doc.entityOrder],
    slotLinks: doc.slotLinks.map((l) => structuredClone(l)),
    ...(nextWarehouse ? { aicWarehouse: nextWarehouse } : {}),
  }
}

export const breakpointRuleSchema = z.object({
  id: z.string(),
  enabled: z.boolean(),
  kind: z.enum([
    'device-blocked',
    'device-power-loss',
    'slot-full',
    'slot-empty',
    'item-passes',
    'warehouse-threshold',
  ]),
  entityId: z.string().optional(),
  itemId: z.string().optional(),
  op: z.enum(['<', '<=', '>=', '>']).optional(),
  threshold: z.number().optional(),
  label: z.string().optional(),
})

export const watchTargetSchema = z.object({
  id: z.string(),
  entityId: z.string(),
  storageGroupId: z.string().optional(),
  slotId: z.string().optional(),
  label: z.string().optional(),
})

export const debugSessionSchema = z.object({
  format: z.literal('aic-debug-session'),
  version: z.literal(1),
  timestamp: z.string(),
  tick: z.number().int().min(0),
  blueprint: blueprintSchema,
  warehouse: z
    .object({
      stock: z.record(z.string(), z.number().int().min(0).max(90000)),
      rates: z.record(z.string(), z.number().int().min(0).max(100000)),
    })
    .optional(),
  breakpoints: z.array(breakpointRuleSchema).default([]),
  watchList: z.array(watchTargetSchema).default([]),
})

export type DebugSession = z.infer<typeof debugSessionSchema>

export function exportDebugSession(input: {
  blueprint: Blueprint
  warehouse?: { stock: Record<string, number>; rates: Record<string, number> }
  breakpoints?: z.infer<typeof breakpointRuleSchema>[]
  watchList?: z.infer<typeof watchTargetSchema>[]
  tick: number
  timestamp?: string
}): string {
  const payload = debugSessionSchema.parse({
    format: 'aic-debug-session',
    version: 1,
    timestamp: input.timestamp ?? new Date().toISOString(),
    tick: Math.max(0, Math.round(input.tick)),
    blueprint: input.blueprint,
    warehouse: input.warehouse ?? input.blueprint.aicWarehouse,
    breakpoints: input.breakpoints ?? [],
    watchList: input.watchList ?? [],
  })
  return JSON.stringify(payload, null, 2)
}

export function importDebugSession(raw: string | unknown): DebugSession {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
  return debugSessionSchema.parse(parsed)
}
