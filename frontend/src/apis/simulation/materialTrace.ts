import type { Catalog, Definition, Entity, Frame } from '../../api/model.ts'
import type { FaultKind, RunSummary } from './analysis.ts'

export type MaterialEdge = {
  itemId: string
  from: string
  to: string
  sourceSlotId: string
  targetSlotId: string
  edgeId?: string
  amount: number
  moves: number
  firstTick: number
  lastTick: number
}
export type MaterialFlows = { edges: MaterialEdge[]; truncated: boolean }
export type MaterialEvidence = {
  itemId: string
  basis: 'required' | 'candidate' | 'waiting-output' | 'occupant'
  channelId?: string
  required?: number
  available?: number
  slotIds: string[]
}

export const owner = (slot: string) => slot.slice(7, slot.indexOf('/node:'))

// One record per directed physical connection, slot pair and material.
// Subsequent transfers along a retained edge are always counted after saturation.
export class MaterialMeter {
  readonly data: MaterialFlows = { edges: [], truncated: false }
  private readonly byKey = new Map<string, MaterialEdge>()
  private readonly capacity: number

  constructor(capacity = 16384) {
    this.capacity = capacity
  }

  push(t: Frame['transfers'][number], tick: number, from: string) {
    const { sourceSlotId, targetSlotId, edgeId, itemType, amount } = t
    if (!itemType || !targetSlotId || !(amount > 0)) return
    const key = [itemType, sourceSlotId, targetSlotId, edgeId].join('\0')
    let edge = this.byKey.get(key)
    if (!edge) {
      if (this.byKey.size >= this.capacity) {
        this.data.truncated = true
        return
      }
      edge = {
        itemId: itemType, from, to: owner(targetSlotId), sourceSlotId, targetSlotId, edgeId,
        amount: 0, moves: 0, firstTick: tick, lastTick: tick,
      }
      this.byKey.set(key, edge)
      this.data.edges.push(edge)
    }
    edge.moves++
    edge.amount += amount
    edge.lastTick = tick
  }
}

// The dense runtime exposes input and output views of one physical belt cell.
const physicalSlot = (slot: string) =>
  slot.replace(/\.(input|output)-view\/slot:/, '/slot:').replace(/\.(in|out)-view$/, '')

/** Whole-run transfer evidence, not provenance of an individual unit. Only cross
 * a transport cell via the same physical slot, never cross a producer or store.
 * Walk each direction separately so branches cannot reverse at a junction. */
export function materialTrace(
  s: RunSummary, itemId: string, entityId?: string,
  direction: 'upstream' | 'downstream' | 'both' = 'both', limit = 64,
): { available: boolean; truncated: boolean; edges: MaterialEdge[] } {
  const flows = s.materialFlows
  if (!flows) return { available: false, truncated: false, edges: [] }
  const cap = Math.min(512, Math.max(1, Math.floor(limit) || 64))
  const matches = flows.edges.filter(e => e.itemId === itemId)
  if (!entityId) return {
    available: true, truncated: flows.truncated || matches.length > cap, edges: matches.slice(0, cap),
  }
  const transport = new Set(s.segments.flatMap(seg => seg.cells))
  const selected = new Set<MaterialEdge>()
  const steps: { edge: MaterialEdge; up: boolean; bound: number }[] = []
  const index = new Map<string, MaterialEdge[]>()
  const add = (edge: MaterialEdge, up: boolean, bound: number) => {
    if (selected.size > cap || selected.has(edge)) return
    if (up ? edge.firstTick > bound : edge.lastTick < bound) return
    selected.add(edge)
    steps.push({ edge, up, bound: up ? Math.min(edge.lastTick, bound) : Math.max(edge.firstTick, bound) })
  }
  for (const edge of matches) {
    for (const up of [true, false]) {
      if (direction !== 'both' && direction !== (up ? 'upstream' : 'downstream')) continue
      if ((up ? edge.to : edge.from) === entityId) add(edge, up, up ? Infinity : 0)
      const key = Number(up) + physicalSlot(up ? edge.targetSlotId : edge.sourceSlotId)
      const list = index.get(key)
      if (list) list.push(edge)
      else index.set(key, [edge])
    }
  }
  for (let i = 0; i < steps.length && selected.size <= cap; i++) {
    const { edge, up, bound } = steps[i]
    const via = up ? edge.from : edge.to
    if (via === entityId || !transport.has(via)) continue
    const key = Number(up) + physicalSlot(up ? edge.sourceSlotId : edge.targetSlotId)
    for (const next of index.get(key) ?? []) {
      // Even the broad first/last ranges exclude transfers in the wrong order.
      add(next, up, bound)
      if (selected.size > cap) break
    }
  }
  return {
    available: true, truncated: flows.truncated || selected.size > cap,
    edges: steps.slice(0, cap).map(x => x.edge),
  }
}

// Preserve the exact first-fault snapshot evidence. An automatic channel with
// no resolved recipe only gives a candidate set, never a proven missing item.
export function faultMaterials(
  def: Definition, entity: Entity, device: Frame['devices'][string], c: Catalog,
  kind: FaultKind, missing: string[],
): MaterialEvidence[] {
  if (kind === 'power') return []
  const out: MaterialEvidence[] = []
  const config = entity.config.channelRecipes as Record<string, unknown> | undefined
  const slotId = (sl: typeof device.slotItems[number]) => sl.storageGroupId + '/' + sl.slotId
  for (const ch of def.recipeChannels) {
    const channelId = ch.id
    const rt = device.channelRecipes[channelId]
    const blocked = rt?.state === 'waiting-output'
    if (kind === 'blocked' ? !blocked : blocked || rt?.isProgressing) continue
    const recipeId = blocked ? rt?.recipeId : config?.[channelId] || rt?.recipeId
    const recipe = recipeId && typeof recipeId === 'string' ? c.recipeDefinitions.find(r =>
      r.id === recipeId && (r.ownerDeviceId ?? r.machineId) === def.id) : undefined
    if (blocked) {
      const slots = device.slotItems.filter(sl => ch.productStorageGroupIds?.includes(sl.storageGroupId))
      for (const item of recipe?.outputs ?? []) {
        out.push({ basis: 'waiting-output', channelId, itemId: item.itemId, slotIds: slots.map(slotId) })
      }
      for (const sl of slots) {
        if (sl.count > 0 && sl.itemType) {
          out.push({ basis: 'occupant', channelId, itemId: sl.itemType, slotIds: [slotId(sl)] })
        }
      }
      continue
    }
    if (!ch.ingredientStorageGroupIds?.length || ch.type === 'consumption-channel' ||
        channelId.startsWith('consumption_') || ch.startPolicy === 'environment-demand' || ch.startPolicy === 'state') continue
    const slots = device.slotItems.filter(sl => ch.ingredientStorageGroupIds?.includes(sl.storageGroupId))
    for (const {itemId, amount} of recipe?.inputs ?? []) {
      if (!missing.includes(itemId)) continue
      const available = slots.reduce((sum, sl) => sl.itemType !== itemId ? sum
        : sl.ignoreStock ? Infinity : sum + Math.max(0, sl.count - sl.reserved), 0)
      if (available < amount) out.push({
        basis: 'required', channelId, itemId, required: amount, available, slotIds: slots.map(slotId),
      })
    }
  }
  if (kind === 'starved') {
    for (const itemId of missing) {
      if (out.length >= 16) break
      if (!out.some(e => e.itemId === itemId)) out.push({ basis: 'candidate', itemId, slotIds: [] })
    }
  } else if (def.id === 'gas_pump_1') {
    const slot = device.slotItems[0]
    if (slot?.itemType && slot.count > 0) {
      out.push({ basis: 'occupant', itemId: slot.itemType, slotIds: [slotId(slot)] })
    }
  }
  return out
}
