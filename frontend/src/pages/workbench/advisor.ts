import type { Catalog, Entity } from '../../api/model.ts'
import { forecast, type MajorEvent, type Performance, type RunSummary } from '../../apis/simulation/analysis.ts'
import { label } from './catalog.ts'
import { key, ports } from './geometry.ts'

export type AdviceLevel = 'critical' | 'warn' | 'tip'

export type HighlightChain = {
  rootId: string
  nodeIds: string[]
  tick: number
}

export type Advice = {
  id: string
  level: AdviceLevel
  title: string
  cause: string
  fix: string
  entityId?: string
  tick?: number
  impactScore: number
  lostItemId?: string
  lostAmount?: number
  lostPct?: number
  highlightChain?: HighlightChain
}

export type FormattedEvent = {
  tick: number
  endTick?: number
  occurrences?: number
  seconds: number
  level: AdviceLevel
  badge: string
  title: string
  detail: string
  entityId?: string
}

export function deviceTag(c: Catalog, doc: Record<string, Entity>, id?: string) {
  if (!id) return '未知设备'
  const e = doc[id]
  if (!e) return id
  return `${label(c, e.definitionId)} (${e.position.x}, ${e.position.y})`
}

function formatDurationSpan(ev: MajorEvent, rate: number): string {
  const parts: string[] = []
  if (ev.endTick !== undefined && ev.endTick > ev.tick) {
    const dur = Number(((ev.endTick - ev.tick) / rate).toFixed(2))
    const endSec = Number((ev.endTick / rate).toFixed(2))
    parts.push(`持续 ${dur}s（至 ${endSec}s 恢复）`)
  }
  if (ev.occurrences !== undefined && ev.occurrences > 1) {
    parts.push(`第 ${ev.occurrences} 次发生`)
  }
  return parts.length ? ' · ' + parts.join('，') : ''
}

export function formatMajorEvents(
  c: Catalog,
  doc: Record<string, Entity>,
  s: RunSummary,
): FormattedEvent[] {
  const rate = s.rate || 4
  return (s.events ?? []).map((ev: MajorEvent) => {
    const seconds = Number((ev.tick / rate).toFixed(2))
    const span = formatDurationSpan(ev, rate)
    switch (ev.kind) {
      case 'warehouse-full': {
        const cap = (ev.itemId ? s.warehouse[ev.itemId]?.cap : undefined) ?? ev.count ?? 90000
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'critical',
          badge: '爆仓',
          title: `${label(c, ev.itemId)} 仓库满载`,
          detail: `库存触及上限 ${ev.count ?? cap}，继续产出将回堵产线${span}`,
        }
      }
      case 'warehouse-empty':
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'critical',
          badge: '断供',
          title: `${label(c, ev.itemId)} 共享仓耗尽`,
          detail: `共享仓库存归零，依赖该原料的产线将停产${span}`,
        }
      case 'storage-full': {
        const ent = ev.entityId ? doc[ev.entityId] : undefined
        const def = ent ? c.defs[ent.definitionId] : undefined
        const isLiquidTank = def?.id === 'liquid_storager_1'
        const isGasTank = def?.id === 'gas_storager_1'
        const slotCount =
          def?.storageSlotGroups.reduce((sum, g) => sum + g.slots.length, 0) ?? 6
        if (isLiquidTank || isGasTank) {
          const kindLabel = isLiquidTank ? '储液罐' : '储气罐'
          return {
            tick: ev.tick,
            endTick: ev.endTick,
            occurrences: ev.occurrences,
            seconds,
            level: 'warn',
            badge: '满罐',
            title: `${deviceTag(c, doc, ev.entityId)} ${kindLabel}已满`,
            detail: `${kindLabel}容量已满${ev.itemId ? `（${label(c, ev.itemId)}）` : ''}，下游未消纳将回堵上游管路${span}`,
            entityId: ev.entityId,
          }
        }
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: ev.mixed ? 'critical' : 'warn',
          badge: ev.mixed ? '混存满箱' : '满箱',
          title: `${deviceTag(c, doc, ev.entityId)} ${slotCount} 格已满`,
          detail:
            (ev.mixed
              ? '箱内多物品混存占满，极易引发上游互堵'
              : '储存箱容量已满，建议检查下游或转仓') + span,
          entityId: ev.entityId,
        }
      }
      case 'block-start':
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'warn',
          badge: '堵塞',
          title: `${deviceTag(c, doc, ev.entityId)} 输出受阻`,
          detail:
            (ev.itemId ? `积压物料：${label(c, ev.itemId)}` : '下游出口已满或无法继续接收') + span,
          entityId: ev.entityId,
        }
      case 'power-loss':
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'critical',
          badge: '断电',
          title: `${ev.count ?? 1} 台设备失去供电`,
          detail:
            (ev.entityId ? `涉及 ${deviceTag(c, doc, ev.entityId)} 等设施` : '请检查供电桩覆盖范围或供电计划') +
            span,
          entityId: ev.entityId,
        }
      case 'power-restore':
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'tip',
          badge: '复电',
          title: `${ev.count ?? 1} 台设备恢复供电`,
          detail:
            (ev.entityId ? `${deviceTag(c, doc, ev.entityId)} 等已重新通电` : '产线继续按原进度运行') +
            (ev.occurrences && ev.occurrences > 1 ? ` · 第 ${ev.occurrences} 次恢复` : ''),
          entityId: ev.entityId,
        }
      case 'grid-blackout':
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'critical',
          badge: '地区停电',
          title: '地区电网停电',
          detail:
            (ev.count ? `供电缺口 ${ev.count} kW，核心存电归零，全网设备停机` : '核心存电归零，全网设备停机') +
            span,
        }
      case 'grid-backup':
        return {
          tick: ev.tick,
          endTick: ev.endTick,
          occurrences: ev.occurrences,
          seconds,
          level: 'warn',
          badge: '备用供电',
          title: '启用地区备用电源',
          detail:
            (ev.count ? `发电不足（缺口 ${ev.count} kW），核心存电耗尽后切换备用电源` : '核心存电耗尽，已切换备用电源') +
            span,
        }
      case 'first-output':
        return {
          tick: ev.tick,
          seconds,
          level: 'tip',
          badge: '首产',
          title: `产出首个 ${label(c, ev.itemId)}`,
          detail: `来自 ${deviceTag(c, doc, ev.entityId)}`,
          entityId: ev.entityId,
        }
    }
  })
}

type DirectedGraph = {
  forward: Map<string, string[]>
  backward: Map<string, string[]>
}

function addDirectedEdge(graph: DirectedGraph, from: string, to: string, seen: Set<string>) {
  if (!from || !to || from === to) return
  const edgeKey = from + '\0' + to
  if (seen.has(edgeKey)) return
  seen.add(edgeKey)
  let fwd = graph.forward.get(from)
  if (!fwd) {
    fwd = []
    graph.forward.set(from, fwd)
  }
  fwd.push(to)
  let bwd = graph.backward.get(to)
  if (!bwd) {
    bwd = []
    graph.backward.set(to, bwd)
  }
  bwd.push(from)
}

function buildPhysicalGraph(
  c: Catalog,
  doc: Record<string, Entity>,
  s: RunSummary,
  links?: ReadonlyArray<readonly [string, string, boolean]>,
): DirectedGraph {
  const graph: DirectedGraph = { forward: new Map(), backward: new Map() }
  const seen = new Set<string>()

  if (links) {
    for (const [from, to] of links) addDirectedEdge(graph, from, to, seen)
    return graph
  }

  // Fallback when caller omits `links`: reconstruct physical port connections + recorded fault paths.
  // Never connect disconnected lines!
  const inletsByPortMatch = new Map<string, string[]>()
  const entities = Object.values(doc)
  for (const e of entities) {
    for (const p of ports(c, e)) {
      if (!p.input) continue
      const matchKey = `${p.pipe ? 'P' : 'B'}|${key(p.neighbor)}->${key(p.cell)}`
      let list = inletsByPortMatch.get(matchKey)
      if (!list) {
        list = []
        inletsByPortMatch.set(matchKey, list)
      }
      list.push(e.id)
    }
  }
  for (const e of entities) {
    for (const p of ports(c, e)) {
      if (p.input) continue
      const matchKey = `${p.pipe ? 'P' : 'B'}|${key(p.cell)}->${key(p.neighbor)}`
      for (const dstId of inletsByPortMatch.get(matchKey) ?? []) {
        addDirectedEdge(graph, e.id, dstId, seen)
      }
    }
  }

  for (const m of Object.values(s.machines)) {
    const bp = m.faults.blocked?.path
    if (bp && bp.length > 1) {
      for (let i = 0; i < bp.length - 1; i++) addDirectedEdge(graph, bp[i], bp[i + 1], seen)
    }
    const sp = m.faults.starved?.path
    if (sp && sp.length > 1) {
      for (let i = 0; i < sp.length - 1; i++) addDirectedEdge(graph, sp[i + 1], sp[i], seen)
    }
  }

  return graph
}

function shortestDirectedPathsFrom(
  graph: DirectedGraph,
  source: string,
): Map<string, string[]> {
  const paths = new Map<string, string[]>([[source, [source]]])
  const queue = [source]
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    const base = paths.get(cur)!
    for (const next of graph.forward.get(cur) ?? []) {
      if (paths.has(next)) continue
      paths.set(next, [...base, next])
      queue.push(next)
    }
  }
  return paths
}

type MachineTheoInfo = {
  primaryItemId?: string
  ratePerMin: number
  inputsPerMin: Array<{ itemId: string; ratePerMin: number }>
}

function inferMachineTheoretical(
  c: Catalog,
  doc: Record<string, Entity>,
  id: string,
  m: Performance,
): MachineTheoInfo {
  const e = doc[id]
  if (!e) return { ratePerMin: 30, inputsPerMin: [] }
  const def = c.defs[e.definitionId]
  if (!def) return { ratePerMin: 30, inputsPerMin: [] }

  if (def.id === 'gas_pump_1') {
    const w = e.rotation % 180 ? def.footprint.height : def.footprint.width
    const h = e.rotation % 180 ? def.footprint.width : def.footprint.height
    const vents = Object.values(doc).filter(
      (n) =>
        n.definitionId === 'aic_gas_vent' &&
        n.position.x >= e.position.x &&
        n.position.x < e.position.x + w &&
        n.position.y >= e.position.y &&
        n.position.y < e.position.y + h,
    )
    const itemId = vents[0] ? String(vents[0].config.itemId ?? 'item_gas_inert') : Object.keys(m.produced)[0]
    const rate = vents.reduce((acc, v) => acc + Number(v.config.ratePerMin ?? 20), 0) || (m.capacity ?? 20)
    return { primaryItemId: itemId, ratePerMin: rate, inputsPerMin: [] }
  }

  const consumptionTag = c.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'
  const cfgRecipes =
    e.config.channelRecipes && typeof e.config.channelRecipes === 'object'
      ? Object.values(e.config.channelRecipes as Record<string, unknown>).filter(
          (x): x is string => typeof x === 'string' && x.length > 0,
        )
      : []
  const ranRecipes = Object.keys(m.recipes)
  const chosenIds = [...new Set([...cfgRecipes, ...ranRecipes])]

  const matched = chosenIds.length
    ? c.recipeDefinitions.filter(
        (r) =>
          chosenIds.includes(r.id) &&
          (r.ownerDeviceId ?? r.machineId) === def.id &&
          !r.tags?.includes(consumptionTag) &&
          r.durationSeconds > 0,
      )
    : c.recipeDefinitions.filter(
        (r) =>
          (r.ownerDeviceId ?? r.machineId) === def.id &&
          !r.tags?.includes(consumptionTag) &&
          r.outputs.length > 0 &&
          r.durationSeconds > 0,
      )

  if (matched.length > 0) {
    // If explicitly configured on multiple channels, sum channel rates; otherwise use primary recipe rate.
    const activeSet = cfgRecipes.length > 0 ? matched.filter((r) => cfgRecipes.includes(r.id)) : [matched[0]]
    const useList = activeSet.length > 0 ? activeSet : [matched[0]]
    const outByItem = new Map<string, number>()
    const inByItem = new Map<string, number>()
    for (const r of useList) {
      for (const o of r.outputs) {
        outByItem.set(o.itemId, (outByItem.get(o.itemId) ?? 0) + (60 * o.amount) / r.durationSeconds)
      }
      for (const inp of r.inputs) {
        inByItem.set(inp.itemId, (inByItem.get(inp.itemId) ?? 0) + (60 * inp.amount) / r.durationSeconds)
      }
    }
    let primaryItemId: string | undefined
    let bestRate = 0
    for (const [itemId, rRate] of outByItem) {
      if (rRate > bestRate) {
        bestRate = rRate
        primaryItemId = itemId
      }
    }
    return {
      primaryItemId,
      ratePerMin: bestRate || 30,
      inputsPerMin: [...inByItem.entries()].map(([itemId, ratePerMin]) => ({ itemId, ratePerMin })),
    }
  }

  const fallbackItem = Object.keys(m.produced)[0]
  return { primaryItemId: fallbackItem, ratePerMin: 30, inputsPerMin: [] }
}

function deviceOutputsItem(
  c: Catalog,
  doc: Record<string, Entity>,
  id: string,
  m: Performance,
  itemId: string,
): boolean {
  if ((m.produced[itemId] ?? 0) > 0) return true
  const e = doc[id]
  if (!e) return false
  const cfgRecipes =
    e.config.channelRecipes && typeof e.config.channelRecipes === 'object'
      ? Object.values(e.config.channelRecipes as Record<string, unknown>).filter(
          (x): x is string => typeof x === 'string' && x.length > 0,
        )
      : []
  for (const rId of [...cfgRecipes, ...Object.keys(m.recipes)]) {
    const r = c.recipeDefinitions.find((x) => x.id === rId)
    if (r?.outputs.some((o) => o.itemId === itemId)) return true
  }
  return false
}

function feedsWarehouseSink(
  c: Catalog,
  doc: Record<string, Entity>,
  reachable: Map<string, string[]>,
): string | undefined {
  for (const dstId of reachable.keys()) {
    const e = doc[dstId]
    if (!e) continue
    const def = c.defs[e.definitionId]
    if (!def) continue
    if (
      def.id === 'loader_1' ||
      def.id === 'sp_hub_1' ||
      def.id === 'sp_sub_hub_1' ||
      (def.id === 'storager_1' &&
        Boolean(
          (e.config.channelRecipes as Record<string, unknown> | undefined)?.warehouse_submit,
        ))
    ) {
      return dstId
    }
  }
  return undefined
}

export function diagnoseAdvice(
  c: Catalog,
  doc: Record<string, Entity>,
  s: RunSummary,
  links?: ReadonlyArray<readonly [string, string, boolean]>,
): Advice[] {
  const bottleneckAdvices: Advice[] = []
  const trailingAdvices: Advice[] = []
  const rate = s.rate || 4
  const duration = s.ticks / rate
  const events = s.events ?? []
  const graph = buildPhysicalGraph(c, doc, s, links)

  const reachableCache = new Map<string, Map<string, string[]>>()
  const getReachable = (id: string) => {
    let r = reachableCache.get(id)
    if (!r) {
      r = shortestDirectedPathsFrom(graph, id)
      reachableCache.set(id, r)
    }
    return r
  }

  const theoCache = new Map<string, MachineTheoInfo>()
  const getTheo = (id: string, m: Performance) => {
    let t = theoCache.get(id)
    if (!t) {
      t = inferMachineTheoretical(c, doc, id, m)
      theoCache.set(id, t)
    }
    return t
  }

  const blockedMachines = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.faults.blocked && m.blocked > 0)
    .sort((a, b) => a[1].faults.blocked!.tick - b[1].faults.blocked!.tick)

  const storageFullByEntity = new Map<string, MajorEvent>()
  for (const ev of events) {
    if (ev.kind === 'storage-full' && ev.entityId && !storageFullByEntity.has(ev.entityId)) {
      storageFullByEntity.set(ev.entityId, ev)
    }
  }

  const whFullEvents = events.filter((e) => e.kind === 'warehouse-full' && e.itemId)

  // 1. Causal Backpressure Attribution ( strictly directed path Upstream ->* Downstream AND t(Downstream) <= t(Upstream) )
  // For each blocked machine u, find downstream blocked machines v (u ->* v, t_block(v) <= t_block(u)).
  // A blocked machine with NO such downstream blocked machine is a local blocked sink of its connected line!
  const blockedTickById = new Map<string, number>(
    blockedMachines.map(([id, m]) => [id, m.faults.blocked!.tick]),
  )

  const blockedSinks: Array<[string, Performance]> = []
  for (const [uId, uM] of blockedMachines) {
    const tU = uM.faults.blocked!.tick
    const reachU = getReachable(uId)
    let hasDownstreamBlocked = false
    for (const [vId, vM] of blockedMachines) {
      if (vId === uId) continue
      if (reachU.has(vId) && vM.faults.blocked!.tick <= tU) {
        hasDownstreamBlocked = true
        break
      }
    }
    if (!hasDownstreamBlocked) blockedSinks.push([uId, uM])
  }

  const explainedBlockedIds = new Set<string>()
  const explainedStorageIds = new Set<string>()
  let usedWarehouseFullCascade = false

  for (const [sinkId, sinkM] of blockedSinks) {
    const tSink = sinkM.faults.blocked!.tick
    const reachSink = getReachable(sinkId)

    // Collect ALL upstream blocked machines `u` that have a directed path `u ->* sinkId` AND `tSink <= tBlock(u)`
    const upstreamChainMembers: Array<{ id: string; m: Performance; pathToSink: string[] }> = [
      { id: sinkId, m: sinkM, pathToSink: [sinkId] },
    ]
    for (const [uId, uM] of blockedMachines) {
      if (uId === sinkId) continue
      const tU = blockedTickById.get(uId)!
      if (tSink > tU) continue
      const path = reachSink.has(uId) ? undefined : getReachable(uId).get(sinkId)
      const directPath = getReachable(uId).get(sinkId)
      if (directPath) {
        upstreamChainMembers.push({ id: uId, m: uM, pathToSink: directPath })
      } else if (path) {
        upstreamChainMembers.push({ id: uId, m: uM, pathToSink: path })
      }
    }

    upstreamChainMembers.sort((a, b) => a.m.faults.blocked!.tick - b.m.faults.blocked!.tick)
    for (const member of upstreamChainMembers) explainedBlockedIds.add(member.id)

    // Check if `sinkId` was itself blocked by:
    // (a) A downstream full storage container `cId` (`sinkId ->* cId` AND `t_full(cId) <= tSink`), OR
    // (b) A warehouse-full event on `itemId` (`t_wh_full <= tSink` AND `sinkId` or an upstream member produces `itemId` and feeds a warehouse sink).
    let downstreamFullContainer: { id: string; ev: MajorEvent; pathFromSink: string[] } | undefined
    for (const [cId, ev] of storageFullByEntity) {
      const pathToContainer = reachSink.get(cId)
      if (pathToContainer && ev.tick <= tSink) {
        if (!downstreamFullContainer || ev.tick < downstreamFullContainer.ev.tick) {
          downstreamFullContainer = { id: cId, ev, pathFromSink: pathToContainer }
        }
      }
    }

    const whSinkId = feedsWarehouseSink(c, doc, reachSink)
    const matchingWhFull = whFullEvents.find(
      (ev) =>
        ev.itemId &&
        ev.tick <= tSink &&
        (Boolean(whSinkId) || Object.keys(s.warehouse).includes(ev.itemId)) &&
        upstreamChainMembers.some((mem) => deviceOutputsItem(c, doc, mem.id, mem.m, ev.itemId!)),
    )

    // Assemble complete highlightChain nodeIds (including intermediate belts/pipes along directed paths).
    const chainNodeSet = new Set<string>()
    let rootId = sinkId
    let rootTick = tSink

    if (downstreamFullContainer) {
      rootId = downstreamFullContainer.id
      rootTick = downstreamFullContainer.ev.tick
      explainedStorageIds.add(downstreamFullContainer.id)
      for (const nid of downstreamFullContainer.pathFromSink) chainNodeSet.add(nid)
    } else if (matchingWhFull && whSinkId) {
      rootTick = matchingWhFull.tick
      const pathToWh = reachSink.get(whSinkId) ?? [sinkId]
      for (const nid of pathToWh) chainNodeSet.add(nid)
    }

    for (const mem of upstreamChainMembers) {
      for (const nid of mem.pathToSink) chainNodeSet.add(nid)
    }
    const orderedChainNodes = [rootId, ...[...chainNodeSet].filter((x) => x !== rootId)]

    // Quantify production loss on the terminal/primary producer of this line (`sinkId`).
    const sinkTheo = getTheo(sinkId, sinkM)
    const totalBlockedSec = upstreamChainMembers.reduce((sum, mem) => sum + mem.m.blocked / rate, 0)
    const sinkBlockedSec = sinkM.blocked / rate
    const lostItemId = sinkTheo.primaryItemId
    const lostAmount = Number(((sinkBlockedSec * sinkTheo.ratePerMin) / 60).toFixed(1))
    const fullTheoAmount = (duration * sinkTheo.ratePerMin) / 60
    const lostPct =
      fullTheoAmount > 0
        ? Math.min(100, Math.round((lostAmount / fullTheoAmount) * 100))
        : Math.min(100, Math.round((100 * sinkM.blocked) / Math.max(1, s.ticks)))
    const affectedCount = upstreamChainMembers.length + (downstreamFullContainer ? 1 : 0)
    const impactScore = Number((totalBlockedSec * sinkTheo.ratePerMin * Math.max(1, affectedCount)).toFixed(2))
    const lossClause =
      lostItemId && lostAmount > 0
        ? `累计堵塞 ${Number(sinkBlockedSec.toFixed(1))}s，导致 ${label(c, lostItemId)} 少产约 ${lostAmount} 件（产能损失 ${lostPct}%）。`
        : `累计堵塞 ${Number(sinkBlockedSec.toFixed(1))}s（受影响时长占比 ${lostPct}%）。`

    if (matchingWhFull) {
      usedWarehouseFullCascade = true
      bottleneckAdvices.push({
        id: `cascade-product-to-ore-${sinkId}`,
        level: 'critical',
        title: `产物 ${label(c, matchingWhFull.itemId)} 爆仓引发回堵`,
        cause: `${label(c, matchingWhFull.itemId)} 在 ${(matchingWhFull.tick / rate).toFixed(1)}s 触及仓容上限，向 ${upstreamChainMembers.map((x) => deviceTag(c, doc, x.id)).join(' → ')} 传导回堵。${lossClause}`,
        fix: `建议在 ${deviceTag(c, doc, sinkId)} 下游增设独立储存箱缓冲，或从溢流口引出低优先级支路（优先组 8–9）分流消纳。`,
        entityId: sinkId,
        tick: rootTick,
        impactScore,
        lostItemId,
        lostAmount,
        lostPct,
        highlightChain: {
          rootId,
          nodeIds: orderedChainNodes,
          tick: rootTick,
        },
      })
    } else if (upstreamChainMembers.length >= 2 || downstreamFullContainer) {
      const containerDef = downstreamFullContainer
        ? c.defs[doc[downstreamFullContainer.id]?.definitionId]
        : undefined
      const containerKind =
        containerDef?.id === 'liquid_storager_1'
          ? '储液罐'
          : containerDef?.id === 'gas_storager_1'
            ? '储气罐'
            : '储存箱'
      const stageNames = upstreamChainMembers.map((x) => deviceTag(c, doc, x.id)).join(' → ')
      const leadCause = downstreamFullContainer
        ? `下游${containerKind} ${deviceTag(c, doc, downstreamFullContainer.id)} 在 ${(downstreamFullContainer.ev.tick / rate).toFixed(1)}s 满载，反向堵死 ${stageNames}（共 ${upstreamChainMembers.length} 级生产设施）。`
        : `${deviceTag(c, doc, sinkId)} 在 ${(tSink / rate).toFixed(1)}s 率先输出受阻，沿物流链路向上游反堵 ${stageNames}（共 ${upstreamChainMembers.length} 台生产设施）。`
      const fixText = downstreamFullContainer
        ? containerDef?.id === 'storager_1'
          ? `建议为 ${deviceTag(c, doc, downstreamFullContainer.id)} 开启「通电时转入仓库」并确保供电覆盖，或并联额外储存箱/低优先级泄压支路（优先组 8–9）。`
          : `建议在 ${deviceTag(c, doc, downstreamFullContainer.id)} 下游接通消耗设备（≥ ${Number(sinkTheo.ratePerMin.toFixed(1))} / 分）或并联储罐扩容缓冲。`
        : `建议检查 ${deviceTag(c, doc, sinkId)} 下游出口连通与容量，增设隔离缓冲容器或引出低优先级泄压支路（优先组 8–9）。`
      bottleneckAdvices.push({
        id:
          blockedSinks.length === 1
            ? 'cascade-line-backpressure'
            : `cascade-line-backpressure-${sinkId}`,
        level: 'critical',
        title: downstreamFullContainer ? `${containerKind}满载引发上游连锁反堵` : '下游堵死反堵上游产线',
        cause: `${leadCause}${lossClause}`,
        fix: fixText,
        entityId: rootId,
        tick: rootTick,
        impactScore,
        lostItemId,
        lostAmount,
        lostPct,
        highlightChain: {
          rootId,
          nodeIds: orderedChainNodes,
          tick: rootTick,
        },
      })
    } else {
      bottleneckAdvices.push({
        id: blockedSinks.length === 1 ? 'single-blocked' : `single-blocked-${sinkId}`,
        level: 'warn',
        title: `${deviceTag(c, doc, sinkId)} 输出受阻`,
        cause: `${deviceTag(c, doc, sinkId)} 在 ${(tSink / rate).toFixed(1)}s 输出受阻，${lossClause}`,
        fix: `检查 ${deviceTag(c, doc, sinkId)} 下游接口是否已满、相态不符或未接通（单机理论产速 ${Number(sinkTheo.ratePerMin.toFixed(1))} / 分）。`,
        entityId: sinkId,
        tick: tSink,
        impactScore,
        lostItemId,
        lostAmount,
        lostPct,
        highlightChain: {
          rootId: sinkId,
          nodeIds: orderedChainNodes,
          tick: tSink,
        },
      })
    }
  }

  // 2. Standalone Container Full (mixed box, liquid tank, gas tank, or unconsumed storage box)
  for (const [cId, ev] of storageFullByEntity) {
    if (explainedStorageIds.has(cId) && !ev.mixed) continue
    const ent = doc[cId]
    const def = ent ? c.defs[ent.definitionId] : undefined
    const isLiquidTank = def?.id === 'liquid_storager_1'
    const isGasTank = def?.id === 'gas_storager_1'
    const slotCount = def?.storageSlotGroups.reduce((sum, g) => sum + g.slots.length, 0) ?? 6
    const fullSec = ((ev.endTick ?? s.ticks) - ev.tick) / rate

    if (ev.mixed) {
      bottleneckAdvices.push({
        id: storageFullByEntity.size === 1 ? 'mixed-storage-full' : `mixed-storage-full-${cId}`,
        level: 'critical',
        title: '储存箱多物混存占满',
        cause: `${deviceTag(c, doc, cId)} 在 ${(ev.tick / rate).toFixed(1)}s 全部 ${slotCount} 格塞满且混存多种物品。`,
        fix: '建议将不同产物拆入独立储存箱隔离，或开启「通电时转入仓库」并确保其位于供电桩覆盖范围内。',
        entityId: cId,
        tick: ev.tick,
        impactScore: Number((Math.max(1, fullSec) * 35).toFixed(2)),
        highlightChain: {
          rootId: cId,
          nodeIds: [cId, ...(graph.backward.get(cId) ?? [])],
          tick: ev.tick,
        },
      })
    } else if (!explainedStorageIds.has(cId)) {
      const containerLabel = isLiquidTank ? '储液罐' : isGasTank ? '储气罐' : '储存箱'
      bottleneckAdvices.push({
        id: `container-full-${cId}`,
        level: 'warn',
        title: `${deviceTag(c, doc, cId)} ${containerLabel}满载`,
        cause: `${deviceTag(c, doc, cId)} 在 ${(ev.tick / rate).toFixed(1)}s 达到容量上限${ev.itemId ? `（${label(c, ev.itemId)}）` : ''}，继续输入将阻塞上游。`,
        fix:
          isLiquidTank || isGasTank
            ? `建议检查下游管道消纳或并联额外${containerLabel}扩容。`
            : '建议开启「通电时转入仓库」或检查下游取料速率。',
        entityId: cId,
        tick: ev.tick,
        impactScore: Number((Math.max(1, fullSec) * 20).toFixed(2)),
        lostItemId: ev.itemId,
        highlightChain: {
          rootId: cId,
          nodeIds: [cId, ...(graph.backward.get(cId) ?? [])],
          tick: ev.tick,
        },
      })
    }
  }

  // 3. Power Loss Attribution (weighted by actual lost production seconds * rate * unpowered machines!)
  const unpowered = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.power > 0)
    .sort((a, b) => b[1].power - a[1].power || (a[1].faults.power?.tick ?? 0) - (b[1].faults.power?.tick ?? 0))

  if (unpowered.length > 0) {
    const [topId, topM] = unpowered[0]
    const topTheo = getTheo(topId, topM)
    const powerLossEvents = events.filter((e) => e.kind === 'power-loss')
    const outageOccurrences = powerLossEvents.length
    let totalImpact = 0
    for (const [id, m] of unpowered) {
      const th = getTheo(id, m)
      totalImpact += (m.power / rate) * th.ratePerMin
    }
    const impactScore = Number((totalImpact * Math.max(1, Math.min(4, unpowered.length))).toFixed(2))
    const lostSec = topM.power / rate
    const lostAmount = Number(((lostSec * topTheo.ratePerMin) / 60).toFixed(1))
    const fullTheo = (duration * topTheo.ratePerMin) / 60
    const lostPct =
      fullTheo > 0
        ? Math.min(100, Math.round((lostAmount / fullTheo) * 100))
        : Math.min(100, Math.round((100 * topM.power) / Math.max(1, s.ticks)))
    const firstTick = topM.faults.power?.tick ?? 0
    const repeatInfo = outageOccurrences > 1 ? `（全程发生 ${outageOccurrences} 次断电波动）` : ''
    const lossText =
      topTheo.primaryItemId && lostAmount > 0
        ? `，约少产 ${label(c, topTheo.primaryItemId)} ${lostAmount} 件（损失 ${lostPct}%）`
        : ''
    bottleneckAdvices.push({
      id: 'power-gap',
      level: lostSec >= 2 || unpowered.length > 1 ? 'critical' : 'warn',
      title: `${unpowered.length} 台设施存在断电`,
      cause: `${deviceTag(c, doc, topId)} 等设施累计失电 ${Number(lostSec.toFixed(2))}s${repeatInfo}${lossText}。`,
      fix: '点击左上角闪电图标检查供电覆盖范围，在缺电设施旁补放供电桩或排查断电计划。',
      entityId: topId,
      tick: firstTick,
      impactScore,
      lostItemId: topTheo.primaryItemId,
      lostAmount: lostAmount > 0 ? lostAmount : undefined,
      lostPct,
      highlightChain: {
        rootId: topId,
        nodeIds: unpowered.map(([id]) => id),
        tick: firstTick,
      },
    })
  }

  // 4. Starvation & Logistics Trunk Saturation (connected upstream trunk check + parameterized machine count!)
  const hotWires = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.capacity && (m.transport * 60) / (duration || 1) / m.capacity >= 0.95)
    .sort((a, b) => b[1].transport / b[1].capacity! - a[1].transport / a[1].capacity!)

  const starved = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.producer && m.starved > 0)
    .sort((a, b) => b[1].starved - a[1].starved)

  if (starved.length > 0) {
    const [stId, stM] = starved[0]
    const stTheo = getTheo(stId, stM)
    const starvedSec = stM.starved / rate
    const lostAmount = Number(((starvedSec * stTheo.ratePerMin) / 60).toFixed(1))
    const fullTheo = (duration * stTheo.ratePerMin) / 60
    const lostPct =
      fullTheo > 0
        ? Math.min(100, Math.round((lostAmount / fullTheo) * 100))
        : Math.min(100, Math.round((100 * stM.starved) / Math.max(1, s.ticks)))
    const impactScore = Number((starvedSec * stTheo.ratePerMin * Math.max(1, Math.min(3, starved.length))).toFixed(2))

    // Check if ANY hot wire actually has a directed path into a starved machine (`hotWire ->* starvedMachine`)!
    let connectedSaturation: { wireId: string; wireM: Performance; starvedId: string; path: string[] } | undefined
    for (const [wireId, wireM] of hotWires) {
      const reachWire = getReachable(wireId)
      for (const [candId] of starved) {
        const p = reachWire.get(candId)
        if (p) {
          connectedSaturation = { wireId, wireM, starvedId: candId, path: p }
          break
        }
      }
      if (connectedSaturation) break
    }

    // Parameterized upstream deficit calculation
    let paramFix = '检查上游原料产速、取货口物品绑定或共享仓初始库存，确保供料不小于配方消耗。'
    if (stTheo.inputsPerMin.length > 0 && duration > 0) {
      let worstDeficit = 0
      let deficitItem = stTheo.inputsPerMin[0].itemId
      let reqRate = stTheo.inputsPerMin[0].ratePerMin
      for (const inp of stTheo.inputsPerMin) {
        const actualRate = ((stM.consumed[inp.itemId] ?? 0) * 60) / duration
        const gap = inp.ratePerMin - actualRate
        if (gap > worstDeficit) {
          worstDeficit = gap
          deficitItem = inp.itemId
          reqRate = inp.ratePerMin
        }
      }
      if (worstDeficit > 0.2) {
        const consumptionTag = c.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'
        const upRecipe = c.recipeDefinitions.find(
          (r) =>
            !r.tags?.includes(consumptionTag) &&
            r.durationSeconds > 0 &&
            r.outputs.some((o) => o.itemId === deficitItem),
        )
        const deficitFmt = Number(worstDeficit.toFixed(1))
        if (upRecipe) {
          const outEntry = upRecipe.outputs.find((o) => o.itemId === deficitItem)!
          const singleRate = Number(((60 * outEntry.amount) / upRecipe.durationSeconds).toFixed(1))
          const upDefId = upRecipe.ownerDeviceId ?? upRecipe.machineId
          const neededExtra = Math.max(1, Math.ceil(worstDeficit / Math.max(0.1, singleRate)))
          let connectedUpCount = 0
          for (const uid of Object.keys(doc)) {
            if (uid !== stId && doc[uid]?.definitionId === upDefId && getReachable(uid).has(stId)) {
              connectedUpCount++
            }
          }
          paramFix = `${label(c, deficitItem)} 供料缺口约 ${deficitFmt} / 分（单台${label(c, upDefId)}理论产出 ${singleRate} / 分，当前上游连接 ${connectedUpCount} 台，建议增配 ${neededExtra} 台或提高取货口供料）。`
        } else {
          paramFix = `${label(c, deficitItem)} 需求 ${Number(reqRate.toFixed(1))} / 分，实测缺口约 ${deficitFmt} / 分，建议增设取货口或提高上游采集速率。`
        }
      }
    }

    if (connectedSaturation) {
      const { wireId, wireM, starvedId, path } = connectedSaturation
      const loadPct = Math.min(
        100,
        Math.round(((wireM.transport * 60) / (duration || 1) / wireM.capacity!) * 100),
      )
      const wireCap = wireM.capacity!
      const reqFlow = stTheo.inputsPerMin[0]?.ratePerMin ?? wireCap * 1.5
      const parallelNeeded = Math.max(2, Math.ceil(reqFlow / wireCap))
      bottleneckAdvices.push({
        id: 'line-saturation',
        level: 'warn',
        title: '物流干线满载限制产能',
        cause: `${deviceTag(c, doc, wireId)} 负载达 ${loadPct}%（上限 ${wireCap} / 分），导致下游 ${deviceTag(c, doc, starvedId)} 累计缺料 ${Number((s.machines[starvedId].starved / rate).toFixed(1))}s${stTheo.primaryItemId && lostAmount > 0 ? `，少产 ${label(c, stTheo.primaryItemId)} 约 ${lostAmount} 件（损失 ${lostPct}%）` : ''}。`,
        fix: `单路干线容量已饱和，建议拆分 ${parallelNeeded} 路并行干线分流，或在缺料设备旁就近增设第二供料口。`,
        entityId: wireId,
        tick: s.machines[starvedId].faults.starved?.tick,
        impactScore,
        lostItemId: stTheo.primaryItemId,
        lostAmount: lostAmount > 0 ? lostAmount : undefined,
        lostPct,
        highlightChain: {
          rootId: wireId,
          nodeIds: path,
          tick: s.machines[starvedId].faults.starved?.tick ?? 1,
        },
      })
    } else {
      const stTick = stM.faults.starved?.tick ?? 1
      const stPath = stM.faults.starved?.path ?? [stId]
      bottleneckAdvices.push({
        id: 'machine-starved',
        level: 'warn',
        title: `${starved.length} 台生产设备缺料`,
        cause: `${deviceTag(c, doc, stId)} 累计缺料 ${Number(starvedSec.toFixed(1))}s${stTheo.primaryItemId && lostAmount > 0 ? `，导致 ${label(c, stTheo.primaryItemId)} 少产约 ${lostAmount} 件（产能损失 ${lostPct}%）` : ''}。`,
        fix: paramFix,
        entityId: stId,
        tick: stTick,
        impactScore,
        lostItemId: stTheo.primaryItemId,
        lostAmount: lostAmount > 0 ? lostAmount : undefined,
        lostPct,
        highlightChain: {
          rootId: stId,
          nodeIds: stPath,
          tick: stTick,
        },
      })
    }
  }

  // Sort bottleneck advices strictly by impactScore descending (preventing 1-tick edge power blip from overshadowing main line blockage!).
  bottleneckAdvices.sort((a, b) => b.impactScore - a.impactScore)

  // 5. Shared Warehouse Depletion / Fill Countdown Warnings
  if (duration >= 60) {
    const risks = Object.entries(s.warehouse)
      .map(([id, w]) => ({ id, w, pr: forecast(w, duration) }))
      .filter((x) => x.pr.eta !== undefined && x.pr.net !== undefined && x.pr.net !== 0)
      .sort((a, b) => (a.pr.eta ?? Infinity) - (b.pr.eta ?? Infinity))
    const soonDeplete = risks.find((x) => (x.pr.net ?? 0) < 0)
    const soonFull = risks.find((x) => (x.pr.net ?? 0) > 0)
    if (soonDeplete) {
      const mins = Math.max(1, Math.ceil((soonDeplete.pr.eta ?? 0) / 60))
      const urgency = Math.max(1, 3600 / Math.max(60, soonDeplete.pr.eta ?? 3600))
      trailingAdvices.push({
        id: 'warehouse-deplete-' + soonDeplete.id,
        level: 'warn',
        title: `${label(c, soonDeplete.id)} 将在约 ${mins} 分钟后耗尽`,
        cause: `当前净消耗 ${Math.abs(Number(soonDeplete.pr.net!.toFixed(1)))} / 分，剩余 ${soonDeplete.w.count} 件。`,
        fix: '建议在「多基地并行 / 仓库」提高该物料外界产速，或补充上游对应生产蓝图。',
        impactScore: Number((urgency * Math.abs(soonDeplete.pr.net!)).toFixed(2)),
        lostItemId: soonDeplete.id,
      })
    }
    if (soonFull && !usedWarehouseFullCascade) {
      const mins = Math.max(1, Math.ceil((soonFull.pr.eta ?? 0) / 60))
      const cap = soonFull.w.cap ?? 90000
      trailingAdvices.push({
        id: 'warehouse-fill-' + soonFull.id,
        level: 'tip',
        title: `${label(c, soonFull.id)} 约 ${mins} 分钟后满仓`,
        cause: `净积累 +${Number(soonFull.pr.net!.toFixed(1))} / 分（当前 ${soonFull.w.count} / ${cap}）。`,
        fix: '若为副产物或中间品，建议在下游加装隔离储存箱与低优先级分流支路，提前防反堵。',
        impactScore: Number(Math.abs(soonFull.pr.net!).toFixed(2)),
        lostItemId: soonFull.id,
      })
    }
  }

  const out = [...bottleneckAdvices, ...trailingAdvices]

  if (!out.length) {
    const producers = Object.values(s.machines).filter((m) => m.producer)
    const avgUtil = producers.length
      ? Math.round(
          producers.reduce((sum, m) => sum + (100 * m.active) / (s.ticks || 1), 0) / producers.length,
        )
      : 100
    out.push({
      id: 'all-healthy',
      level: 'tip',
      title: '产线运转平稳，无重大故障',
      cause: producers.length
        ? `生产设备平均利用率 ${avgUtil}%，未检测到断电、堵塞或爆仓风险。`
        : '当前布局供电与物流运行正常。',
      fix: '可切到「多基地并行」进行长时仓储余量压测，或微调布局后使用方案对比检验收益。',
      impactScore: 0,
    })
  }

  return out
}
