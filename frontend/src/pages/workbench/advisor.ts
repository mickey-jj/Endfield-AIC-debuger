import type { Catalog, Entity } from '../../api/model'
import { forecast, type MajorEvent, type RunSummary } from '../../apis/simulation/analysis'
import { label } from './catalog'

export type AdviceLevel = 'critical' | 'warn' | 'tip'

export type Advice = {
  id: string
  level: AdviceLevel
  title: string
  cause: string
  fix: string
  entityId?: string
  tick?: number
}

export type FormattedEvent = {
  tick: number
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

export function formatMajorEvents(
  c: Catalog,
  doc: Record<string, Entity>,
  s: RunSummary,
): FormattedEvent[] {
  const rate = s.rate || 4
  return (s.events ?? []).map((ev: MajorEvent) => {
    const seconds = Number((ev.tick / rate).toFixed(2))
    switch (ev.kind) {
      case 'warehouse-full':
        return {
          tick: ev.tick,
          seconds,
          level: 'critical',
          badge: '爆仓',
          title: `${label(c, ev.itemId)} 仓库满载`,
          detail: `库存触及上限 ${ev.count ?? 90000}，继续产出将回堵产线`,
        }
      case 'warehouse-empty':
        return {
          tick: ev.tick,
          seconds,
          level: 'critical',
          badge: '断供',
          title: `${label(c, ev.itemId)} 共享仓耗尽`,
          detail: '共享仓库存归零，依赖该原料的产线将停产',
        }
      case 'storage-full':
        return {
          tick: ev.tick,
          seconds,
          level: ev.mixed ? 'critical' : 'warn',
          badge: ev.mixed ? '混存满箱' : '满箱',
          title: `${deviceTag(c, doc, ev.entityId)} 6 格已满`,
          detail: ev.mixed ? '箱内多物品混存占满，极易引发上游互堵' : '储存箱容量已满，建议检查下游或转仓',
          entityId: ev.entityId,
        }
      case 'block-start':
        return {
          tick: ev.tick,
          seconds,
          level: 'warn',
          badge: '堵塞',
          title: `${deviceTag(c, doc, ev.entityId)} 首次输出受阻`,
          detail: ev.itemId ? `积压物料：${label(c, ev.itemId)}` : '下游出口已满或无法继续接收',
          entityId: ev.entityId,
        }
      case 'power-loss':
        return {
          tick: ev.tick,
          seconds,
          level: 'critical',
          badge: '断电',
          title: `${ev.count ?? 1} 台设备失去供电`,
          detail: ev.entityId ? `涉及 ${deviceTag(c, doc, ev.entityId)} 等设施` : '请检查供电桩覆盖范围或供电计划',
          entityId: ev.entityId,
        }
      case 'power-restore':
        return {
          tick: ev.tick,
          seconds,
          level: 'tip',
          badge: '复电',
          title: `${ev.count ?? 1} 台设备恢复供电`,
          detail: ev.entityId ? `${deviceTag(c, doc, ev.entityId)} 等已重新通电` : '产线继续按原进度运行',
          entityId: ev.entityId,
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

export function diagnoseAdvice(c: Catalog, doc: Record<string, Entity>, s: RunSummary): Advice[] {
  const out: Advice[] = []
  const duration = s.ticks / (s.rate || 4)
  const minerals = new Set(c.itemDefinitions.filter((i) => i.tags.includes('矿石')).map((i) => i.id))
  const events = s.events ?? []

  // 1. 产物爆仓 -> 初始原矿/上游连锁回堵（高精准度根因诊断）
  const fullEvents = events.filter((e) => e.kind === 'warehouse-full')
  const productFull = fullEvents.find((e) => e.itemId && !minerals.has(e.itemId))
  const oreFull = fullEvents.find((e) => e.itemId && minerals.has(e.itemId))
  const blockedMachines = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.faults.blocked)
    .sort((a, b) => a[1].faults.blocked!.tick - b[1].faults.blocked!.tick)

  if (productFull && (oreFull || blockedMachines.length > 0)) {
    const firstBlock = blockedMachines[0]
    const targetTick = productFull.tick
    out.push({
      id: 'cascade-product-to-ore',
      level: 'critical',
      title: '产物爆仓引发上游回堵',
      cause: oreFull
        ? `${label(c, productFull.itemId)} 先在 ${(productFull.tick / s.rate).toFixed(1)}s 爆仓，随后原矿 ${label(c, oreFull.itemId)} 在 ${(oreFull.tick / s.rate).toFixed(1)}s 堆积满仓。`
        : `${label(c, productFull.itemId)} 在 ${(productFull.tick / s.rate).toFixed(1)}s 爆仓并向 ${blockedMachines.length} 台上游设备传导回堵。`,
      fix: '建议在产线间隔离储存箱防止混存互堵，或在下游溢流口引出一条低传送带优先级支路（优先组 8–9）用于分流消纳。',
      entityId: firstBlock?.[0],
      tick: targetTick,
    })
  } else if (blockedMachines.length >= 2) {
    // 即使仓库未设上限，也检测同线由下游向上游传导的连锁堵塞
    const [rootId, rootM] = blockedMachines[0]
    const rootFault = rootM.faults.blocked!
    const upstreamBlock = blockedMachines.find(
      ([id, m]) =>
        id !== rootId &&
        m.faults.blocked!.tick >= rootFault.tick &&
        (m.faults.blocked!.path.includes(rootId) || Object.keys(m.consumed).some((k) => minerals.has(k))),
    )
    if (upstreamBlock) {
      out.push({
        id: 'cascade-line-backpressure',
        level: 'critical',
        title: '下游堵死反堵上游产线',
        cause: `${deviceTag(c, doc, rootId)} 在 ${(rootFault.tick / s.rate).toFixed(1)}s 率先输出受阻，随后牵连 ${deviceTag(c, doc, upstreamBlock[0])} 等 ${blockedMachines.length} 台设施停摆。`,
        fix: '建议在产线中间增设独立隔离储存箱缓冲，或从主线分出低优先级传送带支路（优先组 8–9）接消纳/回仓口泄压。',
        entityId: rootId,
        tick: rootFault.tick,
      })
    }
  }

  // 2. 协议储存箱混存满载卡死
  const mixedBox = events.find((e) => e.kind === 'storage-full' && e.mixed)
  if (mixedBox) {
    out.push({
      id: 'mixed-storage-full',
      level: 'critical',
      title: '储存箱多物混存占满',
      cause: `${deviceTag(c, doc, mixedBox.entityId)} 在 ${(mixedBox.tick / s.rate).toFixed(1)}s 全部 6 格塞满且混存多种物品。`,
      fix: '建议将不同产物拆入独立储存箱隔离，或开启「通电时转入仓库」并确保其位于供电桩覆盖范围内。',
      entityId: mixedBox.entityId,
      tick: mixedBox.tick,
    })
  }

  // 3. 供电覆盖遗漏 / 失电
  const unpowered = Object.entries(s.machines).filter(([id, m]) => doc[id] && m.power > 0)
  if (unpowered.length > 0) {
    const [firstId, firstM] = unpowered.sort((a, b) => (a[1].faults.power?.tick ?? 0) - (b[1].faults.power?.tick ?? 0))[0]
    out.push({
      id: 'power-gap',
      level: 'critical',
      title: `${unpowered.length} 台设施存在断电`,
      cause: `${deviceTag(c, doc, firstId)} 等设施累计失电 ${Number((firstM.power / s.rate).toFixed(1))}s。`,
      fix: '点击左上角闪电图标检查供电覆盖，在红色闪电标记设施旁补放供电桩。',
      entityId: firstId,
      tick: firstM.faults.power?.tick,
    })
  }

  // 4. 物流干线打满 (≥ 95%) 引发下游缺料
  const hotWires = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.capacity && (m.transport * 60) / (duration || 1) / m.capacity >= 0.95)
    .sort((a, b) => b[1].transport / b[1].capacity! - a[1].transport / a[1].capacity!)
  const starved = Object.entries(s.machines)
    .filter(([id, m]) => doc[id] && m.producer && m.starved > 0)
    .sort((a, b) => b[1].starved - a[1].starved)

  if (hotWires.length > 0 && starved.length > 0) {
    const [wireId, wireM] = hotWires[0]
    const loadPct = Math.round(((wireM.transport * 60) / (duration || 1) / wireM.capacity!) * 100)
    out.push({
      id: 'line-saturation',
      level: 'warn',
      title: '物流干线满载限制产能',
      cause: `${deviceTag(c, doc, wireId)} 负载达 ${loadPct}%，同时下游 ${deviceTag(c, doc, starved[0][0])} 缺料 ${Number((starved[0][1].starved / s.rate).toFixed(1))}s。`,
      fix: '建议拆分双路并行传送带/管道分流，或在缺料产线就近增设第二取货口。',
      entityId: wireId,
    })
  } else if (starved.length > 0) {
    const [stId, stM] = starved[0]
    out.push({
      id: 'machine-starved',
      level: 'warn',
      title: `${starved.length} 台生产设备缺料`,
      cause: `${deviceTag(c, doc, stId)} 累计缺料 ${Number((stM.starved / s.rate).toFixed(1))}s，拉低了整体产出。`,
      fix: '检查上游原料产速、取货口物品绑定或共享仓初始库存，确保供料不小于配方消耗。',
      entityId: stId,
      tick: stM.faults.starved?.tick,
    })
  }

  // 5. 共享仓余量爆仓/耗尽倒计时预警
  if (duration >= 60) {
    const risks = Object.entries(s.warehouse)
      .map(([id, w]) => ({ id, w, pr: forecast(w, duration) }))
      .filter((x) => x.pr.eta !== undefined && x.pr.net !== undefined && x.pr.net !== 0)
      .sort((a, b) => (a.pr.eta ?? Infinity) - (b.pr.eta ?? Infinity))
    const soonDeplete = risks.find((x) => (x.pr.net ?? 0) < 0)
    const soonFull = risks.find((x) => (x.pr.net ?? 0) > 0)
    if (soonDeplete) {
      const mins = Math.max(1, Math.ceil((soonDeplete.pr.eta ?? 0) / 60))
      out.push({
        id: 'warehouse-deplete-' + soonDeplete.id,
        level: 'warn',
        title: `${label(c, soonDeplete.id)} 将在约 ${mins} 分钟后耗尽`,
        cause: `当前净消耗 ${Math.abs(Number(soonDeplete.pr.net!.toFixed(1)))} / 分，剩余 ${soonDeplete.w.count} 件。`,
        fix: '建议在「多基地并行 / 仓库」提高该物料外界产速，或补充上游对应生产蓝图。',
      })
    }
    if (soonFull && !productFull) {
      const mins = Math.max(1, Math.ceil((soonFull.pr.eta ?? 0) / 60))
      out.push({
        id: 'warehouse-fill-' + soonFull.id,
        level: 'tip',
        title: `${label(c, soonFull.id)} 约 ${mins} 分钟后满仓`,
        cause: `净积累 +${Number(soonFull.pr.net!.toFixed(1))} / 分（当前 ${soonFull.w.count} / 90000）。`,
        fix: '若为副产物或中间品，建议在下游加装隔离储存箱与低优先级分流支路，提前防反堵。',
      })
    }
  }

  // 6. 单点输出受阻但未触发连锁
  if (!out.some((a) => a.id.startsWith('cascade-')) && blockedMachines.length > 0) {
    const [bId, bM] = blockedMachines[0]
    out.push({
      id: 'single-blocked',
      level: 'warn',
      title: `${deviceTag(c, doc, bId)} 输出受阻`,
      cause: `累计堵塞 ${Number((bM.blocked / s.rate).toFixed(1))}s，下游通道未及时拉走产物。`,
      fix: '检查下游存货口/储存箱是否已满或未连通，必要时增加缓冲箱或低优先级分流支路。',
      entityId: bId,
      tick: bM.faults.blocked?.tick,
    })
  }

  if (!out.length) {
    const producers = Object.values(s.machines).filter((m) => m.producer)
    const avgUtil = producers.length
      ? Math.round((producers.reduce((sum, m) => sum + (100 * m.active) / (s.ticks || 1), 0)) / producers.length)
      : 100
    out.push({
      id: 'all-healthy',
      level: 'tip',
      title: '产线运转平稳，无重大故障',
      cause: producers.length ? `生产设备平均利用率 ${avgUtil}%，未检测到断电、堵塞或爆仓风险。` : '当前布局供电与物流运行正常。',
      fix: '可切到「多基地并行」进行长时仓储余量压测，或微调布局后使用实录对比检验收益。',
    })
  }

  return out
}
