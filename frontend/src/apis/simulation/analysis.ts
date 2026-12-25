import type { Blueprint, Catalog, Frame, Replay, Definition } from '../../api/model.ts'
type Counts = Record<string, number>
export type FaultKind = 'power' | 'starved' | 'blocked'
export type Fault = { tick: number; path: string[] }
export type MajorEventKind =
  | 'first-output'
  | 'warehouse-full'
  | 'warehouse-empty'
  | 'power-loss'
  | 'power-restore'
  | 'block-start'
  | 'storage-full'
export type MajorEvent = {
  tick: number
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
export type RunSummary = {
  ticks: number
  rate: number
  machines: Record<string, Performance>
  produced: Counts
  consumed: Counts
  energy: number
  warehouse: Record<string, { start: number; count: number; infinite: boolean; cap?: number }>
  events: MajorEvent[]
  warehouseHistory: WarehouseSample[]
}
export const owner = (slot: string) => slot.slice(7, slot.indexOf('/node:'))
const counts = (): Counts => Object.create(null)
function add(row: Counts, id: string, n: number) {
  row[id] = (row[id] ?? 0) + n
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

type Snapshot = Frame['devices'][string]
function missing(d: Snapshot, def: Definition, recipes: Catalog['recipeDefinitions']) {
  const groups = new Set(def.recipeChannels.flatMap((ch) => ch.ingredientStorageGroupIds ?? []))
  const slots = d.slotItems.filter((s) => groups.has(s.storageGroupId))
  if (!slots.length || !recipes.length) return false
  return recipes.every((r) =>
    r.inputs.some(
      (i) =>
        slots.reduce(
          (n, s) => (s.itemType === i.itemId ? n + (s.ignoreStock ? Infinity : s.count - s.reserved) : n),
          0,
        ) < i.amount,
    ),
  )
}

export class Meter {
  readonly summary: RunSummary
  private readonly supply: Record<string, string[]> = Object.create(null)
  private readonly demand: Record<string, string[]> = Object.create(null)
  private readonly devices: {
    id: string
    def: Definition
    record: Performance
    recipes: Catalog['recipeDefinitions']
  }[] = []
  private readonly finite: boolean
  private firstOutputRecorded = false
  private readonly warehouseFullSeen = new Set<string>()
  private readonly warehouseEmptySeen = new Set<string>()
  private readonly warehousePositiveSeen = new Set<string>()
  private readonly storageFullSeen = new Set<string>()
  private readonly prevPowerOff = new Set<string>()
  private blockEventsCount = 0
  private sampleStride = 4
  constructor(doc: Blueprint, c: Catalog, links: Replay['links'], rate: number) {
    const machines: RunSummary['machines'] = Object.create(null)
    this.summary = {
      ticks: 0,
      rate,
      machines,
      produced: counts(),
      consumed: counts(),
      energy: 0,
      warehouse: Object.create(null),
      events: [],
      warehouseHistory: [],
    }
    this.finite =
      !!doc.aicWarehouse ||
      doc.entityOrder.some((id) => Array.isArray(doc.entities[id].config.aicWarehouse90000))
    for (const [from, to] of links) {
      ;(this.supply[to] ??= []).push(from)
      ;(this.demand[from] ??= []).push(to)
    }
    for (const id of doc.entityOrder) {
      const e = doc.entities[id],
        def = c.defs[e.definitionId]
      if (!def) continue
      const transport = c.transportByDefinitionId[def.id]
      const producer = def.tags.includes('Producer') && def.id !== 'gas_pump_1'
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
        capacity: transport ? 60 / transport.durationSeconds : undefined,
      }
      machines[id] = record
      if (transport) continue
      const selection = Object.values((e.config.channelRecipes ?? {}) as Record<string, string>).filter(
        Boolean,
      )
      const recipes = producer
        ? c.recipeDefinitions.filter(
            (r) =>
              r.machineId === e.definitionId &&
              (selection.length
                ? selection.includes(r.id)
                : !def.recipeChannels.every((ch) => ch.manualRecipeOnly)),
          )
        : []
      this.devices.push({ id, def, record, recipes })
    }
  }
  private trace(id: string, kind: FaultKind, f: Frame) {
    const edges = kind === 'blocked' ? this.demand : this.supply
    const seen = new Set([id]),
      queue = [[id]]
    let path = queue[0]
    if (kind === 'power') return path
    for (let i = 0; i < queue.length && i < 2048; i++) {
      const branch = queue[i]
      for (const next of edges[branch.at(-1)!] ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        const d = f.devices[next]
        if (!d) continue
        const step = [...branch, next]
        const blocked = Object.values(d.channelRecipes).some((ch) => ch?.state === 'waiting-output')
        const stock = d.slotItems.some((s) => s.count > 0)
        if (d.powerStatus === 'out-of-power-range' || blocked) return step
        if ((kind === 'blocked') === stock || step.length === 2) {
          if (step.length > path.length) path = step
          if (step.length < 128) queue.push(step)
        }
      }
    }
    return path
  }
  private recordEvent(ev: MajorEvent) {
    if (this.summary.events.length < 80) this.summary.events.push(ev)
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
        cap: this.finite ? 90000 : undefined,
      })
      w.count = item.warehouseCount ?? 0
      w.infinite = !!item.infinite
      if (!w.infinite && w.count > 0) this.warehousePositiveSeen.add(id)
      if (!w.infinite && w.cap !== undefined && w.count >= w.cap && !this.warehouseFullSeen.has(id)) {
        this.warehouseFullSeen.add(id)
        if (t > 0) this.recordEvent({ tick: t, kind: 'warehouse-full', itemId: id, count: w.count })
      }
      if (
        !w.infinite &&
        t > 0 &&
        w.count === 0 &&
        this.warehousePositiveSeen.has(id) &&
        !this.warehouseEmptySeen.has(id)
      ) {
        this.warehouseEmptySeen.add(id)
        this.recordEvent({ tick: t, kind: 'warehouse-empty', itemId: id, count: 0 })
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
          s.warehouseHistory = s.warehouseHistory.filter((_, i) => i % 2 === 0 || i === s.warehouseHistory.length - 1)
          this.sampleStride *= 2
        }
      }
    }
    if (!t) {
      for (const { id } of this.devices) {
        if (f.devices[id]?.powerStatus === 'out-of-power-range') this.prevPowerOff.add(id)
      }
      if (this.prevPowerOff.size > 0) {
        this.recordEvent({
          tick: 0,
          kind: 'power-loss',
          entityId: [...this.prevPowerOff][0],
          count: this.prevPowerOff.size,
        })
      }
      return
    }
    for (const transfer of f.transfers) {
      const m = s.machines[owner(transfer.sourceSlotId)]
      if (m) m.transport += transfer.amount
    }
    for (const ev of f.commits ?? []) {
      const m = s.machines[ev.id]
      if (!m) continue
      if (ev.completed) add(m.recipes, ev.recipe, 1)
      for (const [id, n] of ev.output) {
        add(m.produced, id, n)
        add(s.produced, id, n)
        if (!this.firstOutputRecorded && n > 0) {
          this.firstOutputRecorded = true
          this.recordEvent({ tick: t, kind: 'first-output', entityId: ev.id, itemId: id, count: n })
        }
      }
      for (const [id, n] of ev.input) {
        add(m.consumed, id, n)
        add(s.consumed, id, n)
      }
    }
    let lostNow: string | undefined,
      lostCount = 0,
      restoredNow: string | undefined,
      restoredCount = 0
    for (const { id, def, record: m, recipes } of this.devices) {
      const d = f.devices[id]
      if (!d) continue
      const off = d.powerStatus === 'out-of-power-range'
      if (off && !this.prevPowerOff.has(id)) {
        this.prevPowerOff.add(id)
        lostNow ??= id
        lostCount++
      } else if (!off && this.prevPowerOff.has(id)) {
        this.prevPowerOff.delete(id)
        restoredNow ??= id
        restoredCount++
      }
      if (!off) {
        m.powered++
        const energy = def.powerDemand / s.rate / 3600
        s.energy += energy
        m.energy += energy
      }
      const channels = Object.values(d.channelRecipes)
      const running = channels.some((ch) => ch?.isProgressing)
      if (running && !off) m.active++
      const kind: FaultKind | undefined = off
        ? 'power'
        : channels.some((ch) => ch?.state === 'waiting-output')
          ? 'blocked'
          : !running && m.producer && !channels.some((ch) => ch?.recipeId) && missing(d, def, recipes)
            ? 'starved'
            : undefined
      if (kind) {
        m[kind]++
        const isFirst = !m.faults[kind]
        m.faults[kind] ??= { tick: t, path: this.trace(id, kind, f) }
        if (isFirst && kind === 'blocked' && this.blockEventsCount < 12) {
          this.blockEventsCount++
          const mainItem = d.slotItems.find((sl) => sl.count > 0 && sl.itemType)?.itemType ?? undefined
          this.recordEvent({ tick: t, kind: 'block-start', entityId: id, itemId: mainItem })
        }
      }
      if (def.id === 'storager_1' && !this.storageFullSeen.has(id) && d.slotItems.length >= 6) {
        const filledSlots = d.slotItems.filter((sl) => sl.count >= 50)
        if (filledSlots.length >= 6) {
          this.storageFullSeen.add(id)
          const distinct = new Set(filledSlots.map((sl) => sl.itemType).filter(Boolean))
          this.recordEvent({
            tick: t,
            kind: 'storage-full',
            entityId: id,
            itemId: [...distinct][0] ?? undefined,
            mixed: distinct.size > 1,
          })
        }
      }
    }
    if (lostCount > 0) this.recordEvent({ tick: t, kind: 'power-loss', entityId: lostNow, count: lostCount })
    if (restoredCount > 0)
      this.recordEvent({ tick: t, kind: 'power-restore', entityId: restoredNow, count: restoredCount })
  }
}
