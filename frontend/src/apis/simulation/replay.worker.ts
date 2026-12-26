import { Meter, owner } from './analysis.ts'
import { readSlotCapacity } from './deviceState.ts'
import {
  ReplayIndustrialMessage,
  type WorkerBreakpointHit,
  type WorkerBreakpointRule,
  type WorkerCompareResult,
  type WorkerCompareSummarySide,
  type WorkerSemanticFrameDiff,
} from './messages.ts'
import type { Blueprint, Catalog, Frame, Replay } from '../../api/model.ts'

// Intern shared snapshots per page so immutable twins stay shared on seek and postMessage.
type Snapshot = Frame['devices'][string]
function pack(frames: Frame[]) {
  const indexes = new Map<Snapshot, number>()
  const rows = frames.map((f) => {
    const devices: Record<string, number> = Object.create(null)
    for (const id in f.devices) {
      const value = f.devices[id]
      let index = indexes.get(value)
      if (index === undefined) {
        index = indexes.size
        indexes.set(value, index)
      }
      devices[id] = index
    }
    return { ...f, devices }
  })
  return { rows, values: [...indexes.keys()] }
}
function unpack({ rows, values }: ReturnType<typeof pack>): Frame[] {
  return rows.map((r) => {
    const devices: Frame['devices'] = Object.create(null)
    for (const id in r.devices) devices[id] = values[r.devices[id]]
    return { ...r, devices }
  })
}
const archive: Promise<Blob>[] = []
let current: Frame[] = [],
  pageSize = 128,
  activeBreakpoints: WorkerBreakpointRule[] = []
const send = (message: unknown) => self.postMessage(message)

function expand(frames: Frame[]) {
  return frames.reduce<Frame[]>((out, frame) => {
    out.push(out.length ? { ...frame, devices: { ...out.at(-1)!.devices, ...frame.devices } } : frame)
    return out
  }, [])
}

async function read(tick: number) {
  const page = Math.floor(tick / pageSize)
  const block = archive[page]
  if (!block) return expand(current)
  const json = await new Response((await block).stream().pipeThrough(new DecompressionStream('gzip'))).json()
  return expand(Array.isArray(json) ? json : unpack(json))
}

function compareOp(val: number, op: WorkerBreakpointRule['op'], threshold: number): boolean {
  switch (op ?? '>=') {
    case '<':
      return val < threshold
    case '<=':
      return val <= threshold
    case '>':
      return val > threshold
    case '>=':
    default:
      return val >= threshold
  }
}

function evaluateWorkerBreakpoints(
  rules: WorkerBreakpointRule[],
  frame: Frame,
  prevFrame: Frame | undefined,
  catalog: Catalog | undefined,
  doc: Blueprint,
): WorkerBreakpointHit | undefined {
  if (!rules.length) return undefined
  const t = frame.tickNumber
  for (const rule of rules) {
    if (!rule.enabled) continue
    switch (rule.kind) {
      case 'device-blocked': {
        const targets = rule.entityId ? [rule.entityId] : doc.entityOrder
        for (const id of targets) {
          const cur = frame.devices[id]
          if (!cur) continue
          const nowBlocked = Object.values(cur.channelRecipes).some((ch) => ch?.state === 'waiting-output')
          if (!nowBlocked) continue
          const prev = prevFrame?.devices[id]
          const wasBlocked = prev
            ? Object.values(prev.channelRecipes).some((ch) => ch?.state === 'waiting-output')
            : false
          if (!wasBlocked) {
            return { rule, tick: t, entityId: id, message: `设备 ${id} 输出受阻` }
          }
        }
        break
      }
      case 'device-power-loss': {
        const targets = rule.entityId ? [rule.entityId] : doc.entityOrder
        for (const id of targets) {
          const cur = frame.devices[id]
          if (!cur || cur.powerStatus !== 'out-of-power-range') continue
          const wasOff = prevFrame?.devices[id]?.powerStatus === 'out-of-power-range'
          if (!wasOff) {
            return { rule, tick: t, entityId: id, message: `设备 ${id} 失去供电` }
          }
        }
        break
      }
      case 'slot-full':
      case 'slot-empty': {
        if (!catalog) break
        const targets = rule.entityId ? [rule.entityId] : doc.entityOrder
        for (const id of targets) {
          const e = doc.entities[id]
          const def = e ? catalog.defs[e.definitionId] : undefined
          const cur = frame.devices[id]
          if (!e || !def || !cur) continue
          const prev = prevFrame?.devices[id]
          for (let gi = 0; gi < def.storageSlotGroups.length; gi++) {
            const g = def.storageSlotGroups[gi]
            for (let si = 0; si < g.slots.length; si++) {
              const sDef = g.slots[si]
              const cap = readSlotCapacity(def, gi, si, e.config)
              if (cap <= 0) continue
              const rt = cur.slotItems.find((x) => x.storageGroupId === g.id && x.slotId === sDef.id)
              if (!rt || rt.ignoreStock) continue
              if (rule.itemId && rt.itemType !== rule.itemId) continue
              const prevRt = prev?.slotItems.find((x) => x.storageGroupId === g.id && x.slotId === sDef.id)
              if (rule.kind === 'slot-full') {
                const nowFull = rt.count >= cap
                const wasFull = prevRt ? prevRt.count >= cap : false
                if (nowFull && !wasFull) {
                  return { rule, tick: t, entityId: id, message: `设备 ${id} 槽位已满` }
                }
              } else if (t > 0) {
                const nowEmpty = rt.count === 0
                const wasNonEmpty = prevRt ? prevRt.count > 0 : false
                if (nowEmpty && wasNonEmpty) {
                  return { rule, tick: t, entityId: id, message: `设备 ${id} 槽位耗尽` }
                }
              }
            }
          }
        }
        break
      }
      case 'item-passes': {
        for (const tr of frame.transfers) {
          if (rule.itemId && tr.itemType !== rule.itemId) continue
          const src = owner(tr.sourceSlotId)
          const dst = owner(tr.targetSlotId)
          if (!rule.entityId || src === rule.entityId || dst === rule.entityId) {
            return {
              rule,
              tick: t,
              entityId: rule.entityId ?? dst,
              message: `物料 ${tr.itemType} 经过 ${rule.entityId ?? dst}`,
            }
          }
        }
        break
      }
      case 'warehouse-threshold': {
        if (!rule.itemId || typeof rule.threshold !== 'number') break
        const curItem = frame.warehouseStats?.items[rule.itemId]
        if (curItem?.infinite) break
        const curCount = curItem?.warehouseCount ?? 0
        const nowMatch = compareOp(curCount, rule.op, rule.threshold)
        if (!nowMatch) break
        const prevCount = prevFrame?.warehouseStats?.items[rule.itemId]?.warehouseCount
        const wasMatch =
          prevCount !== undefined ? compareOp(prevCount, rule.op, rule.threshold) : false
        if (!wasMatch) {
          return {
            rule,
            tick: t,
            message: `仓库物料 ${rule.itemId} 触及阈值 (${curCount})`,
          }
        }
        break
      }
    }
  }
  return undefined
}

async function run(msg: ReplayIndustrialMessage, breakpoints?: WorkerBreakpointRule[]) {
  archive.length = 0
  current = []
  activeBreakpoints = breakpoints ?? msg.breakpoints ?? []
  pageSize = Math.max(8, Math.min(512, Math.floor(6000 / Math.max(1, msg.blueprint.entityOrder.length))))
  const large = msg.blueprint.entityOrder.length >= 96
  const faults = Object.create(null) as Record<string, number>
  const firedBreakpointRules = new Set<string>()
  let meter: Meter | undefined
  let meta,
    latest: Frame | undefined,
    prevLatest: Frame | undefined,
    last = 0,
    lastSummaryAt = 0

  for await (const record of msg.records(undefined, true)) {
    if (record.type === 'prepared') {
      meta = record
      if (msg.catalog) meter = new Meter(msg.blueprint, msg.catalog, record.links, record.rate)
      continue
    }
    if (record.type === 'rejected') {
      send(record)
      return
    }
    if (record.type === 'progress') continue
    const done = record.type === 'complete'
    if (!done) {
      const f = record.frame
      prevLatest = latest
      latest = latest && record.type === 'delta' ? { ...f, devices: { ...latest.devices, ...f.devices } } : f
      for (const [id, d] of Object.entries(f.devices))
        if (!(id in faults) && Object.values(d.channelRecipes).some((ch) => ch?.state === 'waiting-output'))
          faults[id] = f.tickNumber
      meter?.push(latest)

      if (activeBreakpoints.length > 0) {
        const pendingRules = activeBreakpoints.filter((r) => r.enabled && !firedBreakpointRules.has(r.id))
        const hit = evaluateWorkerBreakpoints(pendingRules, latest, prevLatest, msg.catalog, msg.blueprint)
        if (hit) {
          firedBreakpointRules.add(hit.rule.id)
          send({ type: 'breakpoint-hit', hit })
        }
      }

      current.push(current.length ? f : latest)
      if (current.length === pageSize) {
        // Each compressed block has its own keyframe. No preceding block is needed to seek.
        const stream = new Blob([JSON.stringify(large ? pack(current) : current)])
          .stream()
          .pipeThrough(new CompressionStream('gzip'))
        archive.push(new Response(stream).blob())
        if (archive.length > 2) await archive[archive.length - 3]
        current = []
      }
    }
    if (done) await Promise.all(archive.slice(-2))
    const now = performance.now()
    if (latest && (done || latest.tickNumber <= 1 || now - last > (large ? 180 : 80))) {
      const includeSummary = !large || done || latest.tickNumber <= 1 || now - lastSummaryAt >= 500
      if (includeSummary) lastSummaryAt = now
      send({
        ...meta,
        priorities: latest.tickNumber === 0 ? meta?.priorities : undefined,
        links: latest.tickNumber === 0 ? meta?.links : undefined,
        latest,
        frames: [latest],
        transfers: latest.totalTransfers,
        faults,
        pageSize,
        summary: includeSummary ? meter?.summary : undefined,
        done,
      })
      last = now
    }
  }
}

type BoundarySensor = {
  id: string
  external: boolean
  demand: number
  capacities: Map<string, number>
}

function createBoundarySampler(
  c: Catalog,
  doc: Blueprint,
  links: Replay['links'],
  ids: string[],
) {
  const members = new Set(ids)
  const adjacent = new Set<string>()
  for (const [a, b] of links) {
    if (members.has(a) !== members.has(b)) adjacent.add(members.has(a) ? b : a)
  }
  const sensors: BoundarySensor[] = [...new Set([...ids, ...adjacent])]
    .sort()
    .map((id) => {
      const e = doc.entities[id]
      const def = e ? c.defs[e.definitionId] : undefined
      const capacities = new Map<string, number>()
      if (def) {
        for (let gi = 0; gi < def.storageSlotGroups.length; gi++) {
          const g = def.storageSlotGroups[gi]
          for (let si = 0; si < g.slots.length; si++) {
            const s = g.slots[si]
            capacities.set(g.id + '/' + s.id, readSlotCapacity(def, gi, si, e?.config))
          }
        }
      }
      return {
        id,
        external: !members.has(id),
        capacities,
        demand: def?.powerDemand ?? 0,
      }
    })
    .filter((t) => t.external || t.demand > 0)

  return (frame: Frame) => {
    const inflow: Record<string, number> = Object.create(null)
    const outflow: Record<string, number> = Object.create(null)
    let moveEvents = 0
    for (const tr of frame.transfers) {
      const inTarget = members.has(owner(tr.targetSlotId))
      const inSource = members.has(owner(tr.sourceSlotId))
      if (inTarget !== inSource) {
        moveEvents++
        const bucket = inTarget ? inflow : outflow
        bucket[tr.itemType] = (bucket[tr.itemType] ?? 0) + tr.amount
      }
    }
    const off = new Set<string>()
    const waiting = new Set<string>()
    const full = new Set<string>()
    const unknown = new Set<string>()
    for (const { id, external, capacities, demand } of sensors) {
      const d = frame.devices[id]
      if (!d) {
        unknown.add(id)
        continue
      }
      if (demand > 0) {
        if (d.powerStatus === 'out-of-power-range') off.add(id)
        else if (d.powerStatus !== 'in-power-range') unknown.add(id)
      }
      if (external) {
        if (Object.values(d.channelRecipes).some((ch) => ch?.state === 'waiting-output')) waiting.add(id)
        for (const sl of d.slotItems) {
          const key = sl.storageGroupId + '/' + sl.slotId
          const cap = capacities.get(key)
          if (cap && cap > 0 && !sl.ignoreStock && sl.count >= cap) {
            full.add(id + '/' + key + '/' + sl.viewRole)
          }
        }
      }
    }
    return { tick: frame.tickNumber, inflow, outflow, moveEvents, off, waiting, full, unknown }
  }
}

function emptySide(): WorkerCompareSummarySide {
  return {
    input: Object.create(null),
    output: Object.create(null),
    events: 0,
    off: 0,
    waiting: 0,
    full: 0,
    unknown: 0,
  }
}

function accumulateSide(
  side: WorkerCompareSummarySide,
  sample: ReturnType<ReturnType<typeof createBoundarySampler>>,
) {
  if (sample.moveEvents > 0) {
    side.first ??= sample.tick
    side.events += sample.moveEvents
    for (const [k, v] of Object.entries(sample.inflow)) side.input[k] = (side.input[k] ?? 0) + v
    for (const [k, v] of Object.entries(sample.outflow)) side.output[k] = (side.output[k] ?? 0) + v
  }
  if (sample.tick === 0) return
  if (sample.off.size > 0) side.off++
  if (sample.waiting.size > 0) side.waiting++
  if (sample.full.size > 0) side.full++
  if (sample.unknown.size > 0) side.unknown++
}

function mapsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) if (a[k] !== b[k]) return false
  return true
}

function setDiff(a: Set<string>, b: Set<string>): { added: string[]; removed: string[] } {
  const added: string[] = []
  const removed: string[] = []
  for (const x of b) if (!a.has(x)) added.push(x)
  for (const x of a) if (!b.has(x)) removed.push(x)
  return { added, removed }
}

function sumValues(rec: Record<string, number>): number {
  let total = 0
  for (const v of Object.values(rec)) total += v
  return total
}

async function runSemanticCompare(data: {
  id: string
  catalog: Catalog
  docA: Blueprint
  docB: Blueprint
  membersA?: string[]
  membersB?: string[]
  secondsA: number
  secondsB: number
  strictBase: boolean
}) {
  const msgA = new ReplayIndustrialMessage(data.docA, data.secondsA, 1, data.strictBase, data.catalog)
  const msgB = new ReplayIndustrialMessage(data.docB, data.secondsB, 2, data.strictBase, data.catalog)
  const itA = msgA.records(undefined, true)[Symbol.asyncIterator]()
  const itB = msgB.records(undefined, true)[Symbol.asyncIterator]()

  const headA = await itA.next()
  const headB = await itB.next()
  if (headA.done || !headA.value || headA.value.type === 'rejected') {
    throw Error(headA.value?.type === 'rejected' ? headA.value.issues.join(' · ') : '方案 A 无法启动仿真')
  }
  if (headB.done || !headB.value || headB.value.type === 'rejected') {
    throw Error(headB.value?.type === 'rejected' ? headB.value.issues.join(' · ') : '方案 B 无法启动仿真')
  }
  if (headA.value.type !== 'prepared' || headB.value.type !== 'prepared') {
    throw Error('对比流缺少准备记录')
  }

  const metaA = headA.value
  const metaB = headB.value
  const meterA = new Meter(data.docA, data.catalog, metaA.links, metaA.rate)
  const meterB = new Meter(data.docB, data.catalog, metaB.links, metaB.rate)
  const idsA = data.membersA ?? data.docA.entityOrder
  const idsB = data.membersB ?? data.docB.entityOrder
  const sampleA = createBoundarySampler(data.catalog, data.docA, metaA.links, idsA)
  const sampleB = createBoundarySampler(data.catalog, data.docB, metaB.links, idsB)

  const sideA = emptySide()
  const sideB = emptySide()
  const diffs: WorkerSemanticFrameDiff[] = []
  let changes = 0
  let gainTicks = 0
  let lossTicks = 0
  let stateChangeTicks = 0
  let first: number | undefined
  let latestA: Frame | undefined
  let latestB: Frame | undefined
  const maxTick = Math.max(metaA.lastTick, metaB.lastTick)
  const commonEnd = Math.min(metaA.lastTick, metaB.lastTick)

  for (let tick = 0; tick <= maxTick; tick++) {
    let fA: Frame | undefined
    let fB: Frame | undefined

    if (tick <= metaA.lastTick) {
      const nA = await itA.next()
      if (!nA.done && (nA.value.type === 'frame' || nA.value.type === 'delta')) {
        const raw = nA.value.frame
        latestA =
          latestA && nA.value.type === 'delta'
            ? { ...raw, devices: { ...latestA.devices, ...raw.devices } }
            : raw
        meterA.push(latestA)
        fA = latestA
      }
    }
    if (tick <= metaB.lastTick) {
      const nB = await itB.next()
      if (!nB.done && (nB.value.type === 'frame' || nB.value.type === 'delta')) {
        const raw = nB.value.frame
        latestB =
          latestB && nB.value.type === 'delta'
            ? { ...raw, devices: { ...latestB.devices, ...raw.devices } }
            : raw
        meterB.push(latestB)
        fB = latestB
      }
    }

    if (fA && fB && tick <= commonEnd) {
      const va = sampleA(fA)
      const vb = sampleB(fB)
      accumulateSide(sideA, va)
      accumulateSide(sideB, vb)

      const inSame = mapsEqual(va.inflow, vb.inflow)
      const outSame = mapsEqual(va.outflow, vb.outflow)
      const offDelta = setDiff(va.off, vb.off)
      const waitDelta = setDiff(va.waiting, vb.waiting)
      const fullDelta = setDiff(va.full, vb.full)
      const unkDelta = setDiff(va.unknown, vb.unknown)
      const stateSame =
        !offDelta.added.length &&
        !offDelta.removed.length &&
        !waitDelta.added.length &&
        !waitDelta.removed.length &&
        !fullDelta.added.length &&
        !fullDelta.removed.length &&
        !unkDelta.added.length &&
        !unkDelta.removed.length

      if (!inSame || !outSame || !stateSame) {
        changes++
        first ??= tick
        const flowA = sumValues(va.outflow) + sumValues(va.inflow)
        const flowB = sumValues(vb.outflow) + sumValues(vb.inflow)
        let classification: WorkerSemanticFrameDiff['classification']
        if (flowB > flowA) {
          classification = 'throughput-gain'
          gainTicks++
        } else if (flowB < flowA) {
          classification = 'throughput-loss'
          lossTicks++
        } else {
          classification = 'state-change'
          stateChangeTicks++
        }
        if (diffs.length < 256) {
          diffs.push({
            tick,
            classification,
            inflowA: va.inflow,
            inflowB: vb.inflow,
            outflowA: va.outflow,
            outflowB: vb.outflow,
            offAdded: offDelta.added,
            offRemoved: offDelta.removed,
            waitingAdded: waitDelta.added,
            waitingRemoved: waitDelta.removed,
          })
        }
      }
    }

    if (tick % 256 === 0 || tick === maxTick) {
      const pct = maxTick > 0 ? Math.min(100, Math.round((100 * tick) / maxTick)) : 100
      send({
        type: 'compare-progress',
        id: data.id,
        tick,
        totalTicks: maxTick,
        pct,
      })
    }
  }

  // Drain trailing complete records cleanly.
  await Promise.all([itA.next().catch(() => undefined), itB.next().catch(() => undefined)])

  const result: WorkerCompareResult = {
    A: sideA,
    B: sideB,
    changes,
    gainTicks,
    lossTicks,
    stateChangeTicks,
    first,
    end: commonEnd,
    diffs,
    summaryA: meterA.summary,
    summaryB: meterB.summary,
  }
  send({ type: 'compare-done', id: data.id, result })
}

self.onmessage = ({ data }) => {
  if (data.type === 'set-breakpoints') {
    activeBreakpoints = data.breakpoints ?? []
    return
  }
  if (data.type === 'compare') {
    runSemanticCompare(data).catch((err) => send({ id: data.id, error: (err as Error).message }))
    return
  }
  const job = data.id
    ? read(data.tick).then((frames) => send({ id: data.id, frames }))
    : run(
        new ReplayIndustrialMessage(
          data.blueprint,
          data.seconds,
          data.revision,
          data.strictBase,
          data.catalog,
          {
            traceEntityIds: data.traceEntityIds,
            compress: data.compress,
            breakpoints: data.breakpoints,
          },
        ),
        data.breakpoints,
      )
  job.catch((err) => send({ error: (err as Error).message }))
}
