import type { Blueprint, Catalog, Entity } from '../../api/model.ts'
import { capabilities } from './capabilities.ts'
import { isWire, label } from './catalog.ts'
import { bounds, create, key, occupancy, ports, rect } from './geometry.ts'
import { covered, pump } from './resources.ts'
import { diagnose } from './bases.ts'

export type ManifestBlueprintCategory = 'complete' | 'unit' | 'variant' | 'mechanism' | 'fixture'
export type BlueprintCategory = 'mine' | 'terminal' | 'graduation' | 'official' | 'advanced' | 'redstone' | 'fixtures'

export type BlueprintGroup = {
  id: string
  name: string
  description: string
  builtin?: boolean
  sources: { kind: 'library' | 'draft' | 'base'; ref: string; label: string; copies?: number }[]
}

export const GROUPS_STORAGE_KEY = 'aic.groups.v1'

export function readBlueprintGroups(): BlueprintGroup[] {
  try {
    const raw = JSON.parse(localStorage.getItem(GROUPS_STORAGE_KEY) ?? '[]')
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

export function writeBlueprintGroups(groups: BlueprintGroup[]) {
  try {
    localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(groups))
  } catch {
    // Ignore quota errors in localStorage fallback.
  }
}

const VALID_MANIFEST_CATEGORIES = new Set<ManifestBlueprintCategory>([
  'complete',
  'unit',
  'variant',
  'mechanism',
  'fixture',
])

export function resolveEntryCategory(entry: {
  name: string
  fixture: boolean
  category?: string
}): ManifestBlueprintCategory {
  if (entry.category && VALID_MANIFEST_CATEGORIES.has(entry.category as ManifestBlueprintCategory)) {
    return entry.category as ManifestBlueprintCategory
  }
  if (entry.fixture) return 'fixture'
  const n = entry.name
  if (
    n.includes('新手入门') ||
    n.includes('三线精炼') ||
    n.includes('教学') ||
    n.includes('机制') ||
    n.includes('去世机') ||
    n.includes('跑马灯') ||
    n.includes('画板') ||
    n.includes('画画')
  ) {
    return 'mechanism'
  }
  if (
    n.includes('变体') ||
    n.includes('紧凑') ||
    n.includes('满带') ||
    n.includes('满管') ||
    n.includes('防爆仓') ||
    n.includes('防堵') ||
    n.includes('联产')
  ) {
    return 'variant'
  }
  if (n.includes('标准单元') || n.includes('单配方') || n.includes('单机单元')) {
    return 'unit'
  }
  return 'complete'
}

export function classifyLibraryEntry(entry: {
  name: string
  fixture: boolean
  category?: string
  terminal?: unknown
}): BlueprintCategory {
  if (entry.terminal) return 'terminal'
  const cat = resolveEntryCategory(entry)
  if (cat === 'fixture') return 'fixtures'
  const n = entry.name
  if (n.includes('跑马灯') || n.includes('画板') || n.includes('画画')) return 'redstone'
  if (cat === 'unit') return 'official'
  if (cat === 'variant') return 'advanced'
  if (cat === 'mechanism') {
    if (n.includes('新手入门') || n.includes('三线精炼') || n.includes('教学')) return 'official'
    return 'advanced'
  }
  return 'graduation'
}

export function describeLibraryEntry(name: string): { author?: string; summary: string } {
  if (name.startsWith('Bio-Hazard'))
    return { author: 'Bio-Hazard', summary: '1.7 武陵毕业基建套装成员，适合多基地并行联调' }
  if (name.startsWith('MR流星飞'))
    return { author: 'MR流星飞', summary: '武陵最终毕业基建套装成员，高密度满产布局' }
  if (name.includes('7核息壤')) return { author: '社区大佬', summary: '天王坪 7 烘炉息壤 210/分，自带砂叶回收' }
  if (name.includes('4核息壤')) return { author: '莱特雷', summary: '1.4 满速 4 核息壤产线' }
  if (name.includes('武陵电池')) return { author: '莱特雷', summary: '满速对称中容武陵电池产线' }
  if (name.includes('全暗管优质芽针')) return { author: '咕咕', summary: '12×32 超紧凑全暗管优质芽针针剂产线' }
  if (name.includes('分离芯')) return { author: '一一天然呆w 社区', summary: '基于赤铜块的分离芯产线' }
  if (name.includes('赤铜块的芽针')) return { author: '社区群友', summary: '基于赤铜块的芽针产线' }
  if (name.includes('固气转化')) return { author: '社区大佬', summary: '6 息壤 174/分 自启动满速固气转化（左上角需接清水）' }
  if (name.includes('去世机')) return { author: '社区大佬', summary: '震荡发电与动态控电调节装置（最高 1.1× 电池发电效率）' }
  if (name.includes('新手入门')) return { author: '官方教学', summary: '重息壤标准教学产线，涵盖存取、管道、暗管与反应池' }
  if (name.includes('首墩')) return { author: '完整产线', summary: '773 实体首墩全流程合成与灌装产线' }
  return { summary: '可直接独立调试、部署或加入多基地并行分析' }
}


const industrialBases = ['wuling_protocol_core', 'wuling_tianwangping_aid', 'stm_hongs_3',
  'wuling_old_dam_construction_site', 'wuling_heart_repair_station']

export function builtinBlueprintGroups(c: Catalog): BlueprintGroup[] {
  const groups: BlueprintGroup[] = []
  const source = (e: Catalog['library'][number]) =>
    ({ kind: 'library' as const, ref: e.url, label: e.name, copies: 1 })
  for (const [author, key] of [['Bio-Hazard', 'bio'], ['MR流星飞', 'mr']] as const) {
    const entries = c.library.filter(e => !e.fixture && e.name.startsWith(key === 'bio' ? 'Bio-Hazard的1.7毕业蓝图-' : 'MR流星飞武陵最终毕业基建-'))
    if (!entries.length) continue
    const missing = industrialBases.filter(id => !entries.some(e => e.baseId === id))
    const id = 'builtin-' + key + '-wuling'
    groups.push({
      id, builtin: true, sources: entries.map(source),
      name: author + ' 1.7 · ' + (5 - missing.length) + '/5 工业基地' +
        (entries.some(e => e.name.includes('缘缘庄')) ? ' + 缘缘庄' : ''),
      description: '已收录 · ' + entries.map(e => e.name.split('-').at(-1)).join('、'),
    })
  }
  return groups
}



// 纯美观、无实际生产作用的「赤石科技」示例：对称双环流光跑马灯阵
export function createRedstoneMarquee(): Blueprint {
  const entities: Record<string, Entity> = {}
  const order: string[] = []
  const addEnt = (e: Entity) => {
    entities[e.id] = e
    order.push(e.id)
  }

  // 外环传送带 9x7 闭合跑马灯环（顺时针循环）
  const ox0 = 0,
    oy0 = 0,
    ox1 = 8,
    oy1 = 6
  const beltLoop: [number, number, string, number][] = []
  for (let x = ox0 + 1; x < ox1; x++) beltLoop.push([x, oy0, 'belt_straight_1x1', 0])
  beltLoop.push([ox1, oy0, 'belt_turn_cw_1x1', 0])
  for (let y = oy0 + 1; y < oy1; y++) beltLoop.push([ox1, y, 'belt_straight_1x1', 90])
  beltLoop.push([ox1, oy1, 'belt_turn_cw_1x1', 90])
  for (let x = ox1 - 1; x > ox0; x--) beltLoop.push([x, oy1, 'belt_straight_1x1', 180])
  beltLoop.push([ox0, oy1, 'belt_turn_cw_1x1', 180])
  for (let y = oy1 - 1; y > oy0; y--) beltLoop.push([ox0, y, 'belt_straight_1x1', 270])
  beltLoop.push([ox0, oy0, 'belt_turn_cw_1x1', 270])

  const decorItems = ['item_crystal_enr', 'item_iron_ore', 'item_quartz_sand', 'item_copper_ore']
  beltLoop.forEach(([x, y, defId, rot], idx) => {
    const e = create(defId, { x, y }, rot, 'redstone_belt_' + idx)
    if (idx % 2 === 0) {
      e.config = {
        'storageSlotGroups[0].slots[0].initialItemType': decorItems[(idx / 2) % decorItems.length],
        'storageSlotGroups[0].slots[0].initialCount': 1,
      }
    }
    addEnt(e)
  })

  // 内环管道 5x3 逆时针流光环
  const ix0 = 2,
    iy0 = 2,
    ix1 = 6,
    iy1 = 4
  const pipeLoop: [number, number, string, number][] = []
  for (let x = ix1 - 1; x > ix0; x--) pipeLoop.push([x, iy0, 'pipe_straight_1x1', 180])
  pipeLoop.push([ix0, iy0, 'pipe_turn_ccw_1x1', 180])
  for (let y = iy0 + 1; y < iy1; y++) pipeLoop.push([ix0, y, 'pipe_straight_1x1', 90])
  pipeLoop.push([ix0, iy1, 'pipe_turn_ccw_1x1', 90])
  for (let x = ix0 + 1; x < ix1; x++) pipeLoop.push([x, iy1, 'pipe_straight_1x1', 0])
  pipeLoop.push([ix1, iy1, 'pipe_turn_ccw_1x1', 0])
  for (let y = iy1 - 1; y > iy0; y--) pipeLoop.push([ix1, y, 'pipe_straight_1x1', 270])
  pipeLoop.push([ix1, iy0, 'pipe_turn_ccw_1x1', 270])

  pipeLoop.forEach(([x, y, defId, rot], idx) => {
    const e = create(defId, { x, y }, rot, 'redstone_pipe_' + idx)
    if (idx % 2 === 0) {
      e.config = {
        'storageSlotGroups[0].slots[0].initialItemType':
          idx % 4 === 0 ? 'item_liquid_water' : 'item_liquid_xiranite',
        'storageSlotGroups[0].slots[0].initialCount': 1,
      }
    }
    addEnt(e)
  })

  return {
    schemaVersion: 7,
    blueprintId: 'redstone-marquee-loop',
    name: '双环流光跑马灯阵',
    baseId: 'draft_box',
    updatedAt: '2026-12-24T00:00:00Z',
    entities,
    entityOrder: order,
    slotLinks: [],
  }
}

export type InferredMachineRecipe = {
  entityId: string
  definitionId: string
  channelId: string
  status: 'explicit' | 'inferred' | 'ambiguous'
  recipeId?: string
  candidateCount?: number
  candidateIds?: string[]
  inputs: { itemId: string; perMin: number }[]
  outputs: { itemId: string; perMin: number }[]
  inferred: boolean
  note?: string
}

export type TopologicalOutputRate = {
  itemId: string
  perMin: number
  inferred: boolean
  label?: string
}

export type TopologicalInferenceResult = {
  machines: Record<string, InferredMachineRecipe[]>
  reachableByEntity: Record<string, string[]>
  inputs: string[]
  outputs: TopologicalOutputRate[]
  usedItems: string[]
  inferredCount: number
  ambiguousCount: number
  rounds: number
  note: string
}

function safeLabel(c: Catalog, id: string): string {
  return c.names ? label(c, id) : id
}

function matchesMedium(c: Catalog, itemId: string, pipe: boolean): boolean {
  const domain = c.itemDomains[itemId] ?? 0
  return pipe ? domain > 1 : domain === 1
}

function addItemsToSet(target: Set<string>, items: Iterable<string>): boolean {
  let changed = false
  for (const id of items) {
    if (!id) continue
    if (!target.has(id)) {
      target.add(id)
      changed = true
    }
  }
  return changed
}

/**
 * 16-round fixed-point forward topological recipe inference.
 * Infers unique recipes for auto-match Producer machines without explicit `channelRecipes`.
 * Marks derived outputs explicitly as `inferred: true` ("拓扑推导理论值").
 */
export function inferTopologicalRecipes(c: Catalog, doc: Blueprint): TopologicalInferenceResult {
  const es = doc.entityOrder.map((id) => doc.entities[id]).filter(Boolean)
  const grid = occupancy(c, es)
  const recipesById = new Map(c.recipeDefinitions.map((r) => [r.id, r]))
  const recipesByMachine = new Map<string, Catalog['recipeDefinitions']>()
  for (const r of c.recipeDefinitions) {
    if (r.periodicRangeConversion || !r.durationSeconds || r.durationSeconds <= 0) continue
    const list = recipesByMachine.get(r.machineId) ?? []
    list.push(r)
    recipesByMachine.set(r.machineId, list)
  }

  // Physical port adjacency graph: sourceEntity -> { targetEntity, pipe }[]
  const edges = new Map<string, { targetId: string; pipe: boolean }[]>()
  for (const e of es) {
    const outPorts = ports(c, e).filter((p) => !p.input)
    for (const p of outPorts) {
      const neighbors = grid.get(key(p.neighbor)) ?? []
      for (const next of neighbors) {
        if (next.id === e.id) continue
        const matches = ports(c, next).some(
          (t) =>
            t.pipe === p.pipe &&
            t.input &&
            key(t.cell) === key(p.neighbor) &&
            key(t.neighbor) === key(p.cell),
        )
        if (!matches) continue
        const list = edges.get(e.id) ?? []
        if (!list.some((x) => x.targetId === next.id && x.pipe === p.pipe)) {
          list.push({ targetId: next.id, pipe: p.pipe })
          edges.set(e.id, list)
        }
      }
    }
  }

  const reachableIn = new Map<string, Set<string>>()
  const reachableOut = new Map<string, Set<string>>()
  const inputSet = new Set<string>()
  const usedSet = new Set<string>()
  const gasRates = new Map<string, number>()

  for (const e of es) {
    reachableIn.set(e.id, new Set<string>())
    reachableOut.set(e.id, new Set<string>())
  }

  // 1) Seed source item sets from unloader bindings/preset items, gas pumps covering vents,
  //    water pump recipes, and device initial input slots.
  for (const e of es) {
    const def = c.defs[e.definitionId]
    if (!def) continue
    const profile = capabilities(def)
    const inSet = reachableIn.get(e.id)!
    const outSet = reachableOut.get(e.id)!

    if (e.definitionId === pump) {
      const vents = covered(c, e, es)
      for (const v of vents) {
        const itemId = typeof v.config.itemId === 'string' ? v.config.itemId : ''
        const rateRaw = v.config.ratePerMin ?? e.config.supplyRatePerMin
        const rate = typeof rateRaw === 'number' && Number.isFinite(rateRaw) ? rateRaw : 0
        if (itemId) {
          outSet.add(itemId)
          inputSet.add(itemId)
          usedSet.add(itemId)
          if (rate > 0) gasRates.set(itemId, (gasRates.get(itemId) ?? 0) + rate)
        }
      }
      continue
    }

    for (const s of profile.slots) {
      const itemId = e.config[s.prefix + 'initialItemType']
      const count = e.config[s.prefix + 'initialCount']
      const ignore = Boolean(e.config[s.prefix + 'ignoreStock'])
      if (typeof itemId !== 'string' || !itemId) continue
      const hasStock = ignore || (typeof count === 'number' ? count > 0 : false)
      if (s.warehouse || s.infinite) {
        inputSet.add(itemId)
        usedSet.add(itemId)
        outSet.add(itemId)
      } else if (hasStock) {
        usedSet.add(itemId)
        if (!profile.producer || s.group.includes('input') || s.group.includes('shared')) {
          inSet.add(itemId)
        }
        if (
          !profile.producer ||
          s.group.includes('output') ||
          s.group.includes('buffer') ||
          s.group.includes('storage')
        ) {
          outSet.add(itemId)
        }
      }
    }

    if (e.definitionId === 'water_pump_1') {
      const explicitIds = Object.values((e.config.channelRecipes ?? {}) as Record<string, string>)
      for (const rid of explicitIds) {
        const r = recipesById.get(rid)
        if (!r) continue
        for (const out of r.outputs) {
          outSet.add(out.itemId)
          inputSet.add(out.itemId)
          usedSet.add(out.itemId)
        }
      }
    }
  }

  for (const link of doc.slotLinks) {
    if (link.target.entityId === 'warehouse' && link.target.slotId) {
      inputSet.add(link.target.slotId)
      usedSet.add(link.target.slotId)
      reachableOut.get(link.source.entityId)?.add(link.target.slotId)
    }
  }

  const machineResults = new Map<string, InferredMachineRecipe[]>()
  const resolvedExplicit = new Set<string>()
  const resolvedInferred = new Set<string>()

  let rounds = 0
  const maxRounds = 16
  for (let round = 1; round <= maxRounds; round++) {
    rounds = round
    let changed = false

    // Propagate reachable items along physical port topology
    for (const e of es) {
      const def = c.defs[e.definitionId]
      if (!def) continue
      const profile = capabilities(def)
      const inSet = reachableIn.get(e.id)!
      const outSet = reachableOut.get(e.id)!

      // Non-producer logistics / storage devices forward input items to output ports
      if (!profile.producer && e.definitionId !== pump) {
        if (addItemsToSet(outSet, inSet)) changed = true
      }

      const outEdges = edges.get(e.id)
      if (!outEdges?.length) continue
      for (const edge of outEdges) {
        const targetIn = reachableIn.get(edge.targetId)
        if (!targetIn) continue
        for (const itemId of outSet) {
          if (!matchesMedium(c, itemId, edge.pipe)) continue
          if (!targetIn.has(itemId)) {
            targetIn.add(itemId)
            changed = true
          }
        }
      }
    }

    // Evaluate Producer machines
    for (const e of es) {
      const def = c.defs[e.definitionId]
      if (!def) continue
      const profile = capabilities(def)
      if (!profile.producer || e.definitionId === pump) continue
      const inSet = reachableIn.get(e.id)!
      const outSet = reachableOut.get(e.id)!
      const explicitMap = (e.config.channelRecipes ?? {}) as Record<string, string>
      const explicitEntries = Object.entries(explicitMap).filter(([, rid]) => typeof rid === 'string' && rid)

      const records: InferredMachineRecipe[] = []
      if (explicitEntries.length > 0) {
        for (const [channelId, rid] of explicitEntries) {
          const recipe = recipesById.get(rid)
          if (!recipe || recipe.periodicRangeConversion || !recipe.durationSeconds) continue
          const ins = recipe.inputs.map((inp) => ({
            itemId: inp.itemId,
            perMin: (60 * inp.amount) / recipe.durationSeconds,
          }))
          const outs = recipe.outputs.map((out) => ({
            itemId: out.itemId,
            perMin: (60 * out.amount) / recipe.durationSeconds,
          }))
          for (const inp of ins) usedSet.add(inp.itemId)
          for (const out of outs) {
            usedSet.add(out.itemId)
            if (!outSet.has(out.itemId)) {
              outSet.add(out.itemId)
              changed = true
            }
          }
          resolvedExplicit.add(`${e.id}:${channelId}`)
          records.push({
            entityId: e.id,
            definitionId: e.definitionId,
            channelId,
            status: 'explicit',
            recipeId: recipe.id,
            inputs: ins,
            outputs: outs,
            inferred: false,
          })
        }
        machineResults.set(e.id, records)
        continue
      }

      // Auto-match machine without explicit channelRecipes
      const candidates = (recipesByMachine.get(def.id) ?? []).filter(
        (r) =>
          (!r.ownerDeviceId || r.ownerDeviceId === def.id) &&
          r.inputs.length > 0 &&
          r.inputs.every((inp) => inSet.has(inp.itemId)),
      )
      const channelId = def.recipeChannels[0]?.id ?? 'default'
      if (candidates.length === 1) {
        const recipe = candidates[0]
        const ins = recipe.inputs.map((inp) => ({
          itemId: inp.itemId,
          perMin: (60 * inp.amount) / recipe.durationSeconds,
        }))
        const outs = recipe.outputs.map((out) => ({
          itemId: out.itemId,
          perMin: (60 * out.amount) / recipe.durationSeconds,
        }))
        for (const inp of ins) usedSet.add(inp.itemId)
        for (const out of outs) {
          usedSet.add(out.itemId)
          if (!outSet.has(out.itemId)) {
            outSet.add(out.itemId)
            changed = true
          }
        }
        resolvedInferred.add(e.id)
        machineResults.set(e.id, [
          {
            entityId: e.id,
            definitionId: e.definitionId,
            channelId,
            status: 'inferred',
            recipeId: recipe.id,
            inputs: ins,
            outputs: outs,
            inferred: true,
            note: '拓扑推导理论值',
          },
        ])
      } else if (candidates.length > 1) {
        machineResults.set(e.id, [
          {
            entityId: e.id,
            definitionId: e.definitionId,
            channelId,
            status: 'ambiguous',
            candidateCount: candidates.length,
            candidateIds: candidates.map((r) => r.id),
            inputs: [],
            outputs: [],
            inferred: true,
            note: `多配方候选（${candidates.length} 种）`,
          },
        ])
      } else {
        machineResults.delete(e.id)
      }
    }

    if (!changed && round >= 2) break
  }

  const outputRates = new Map<string, { perMin: number; inferred: boolean }>()
  const addOutRate = (itemId: string, perMin: number, inferred: boolean) => {
    const prev = outputRates.get(itemId)
    outputRates.set(itemId, {
      perMin: (prev?.perMin ?? 0) + perMin,
      inferred: Boolean(prev?.inferred || inferred),
    })
  }
  for (const [itemId, rate] of gasRates) {
    addOutRate(itemId, rate, false)
  }

  let inferredCount = 0
  let ambiguousCount = 0
  const machines: Record<string, InferredMachineRecipe[]> = {}
  const reachableByEntity: Record<string, string[]> = {}
  for (const e of es) {
    const allItems = new Set([...(reachableIn.get(e.id) ?? []), ...(reachableOut.get(e.id) ?? [])])
    reachableByEntity[e.id] = [...allItems]
    const recs = machineResults.get(e.id)
    if (!recs?.length) continue
    machines[e.id] = recs
    for (const rec of recs) {
      if (rec.status === 'inferred') inferredCount++
      if (rec.status === 'ambiguous') ambiguousCount++
      for (const out of rec.outputs) {
        addOutRate(out.itemId, out.perMin, rec.inferred)
      }
    }
  }

  const outputs: TopologicalOutputRate[] = [...outputRates.entries()]
    .sort((a, b) => b[1].perMin - a[1].perMin)
    .map(([itemId, v]) => ({
      itemId,
      perMin: Number(v.perMin.toFixed(1)),
      inferred: v.inferred,
      ...(v.inferred ? { label: '拓扑推导理论值' } : {}),
    }))

  return {
    machines,
    reachableByEntity,
    inputs: [...inputSet].sort((a, b) => safeLabel(c, a).localeCompare(safeLabel(c, b), 'zh-CN')),
    outputs,
    usedItems: [...usedSet],
    inferredCount,
    ambiguousCount,
    rounds,
    note: inferredCount > 0 ? '包含拓扑推导理论值' : ambiguousCount > 0 ? '存在多配方候选设备' : '显式配方分析',
  }
}

export type QuickAnalysis = {
  entityCount: number
  machineCount: number
  wireCount: number
  powerDemandKw: number
  width: number
  height: number
  compactPct: number
  inputs: string[]
  outputs: { itemId: string; perMin: number; inferred?: boolean }[]
  topMachines: { defId: string; count: number }[]
  usedItems: string[]
  issueCount: number
  inferred?: boolean
  inferredNote?: string
  ambiguousCount?: number
}

export function quickAnalyze(c: Catalog, doc: Blueprint): QuickAnalysis {
  const es = doc.entityOrder.map((id) => doc.entities[id]).filter(Boolean)
  const b = bounds(c, es)
  let occupiedCells = 0
  let powerDemandKw = 0
  let wireCount = 0
  const machineCounts = new Map<string, number>()

  for (const e of es) {
    const def = c.defs[e.definitionId]
    if (!def) continue
    const r = rect(c, e)
    occupiedCells += r.w * r.h
    powerDemandKw += def.powerDemand
    if (isWire(e.definitionId)) {
      wireCount++
      continue
    }
    machineCounts.set(e.definitionId, (machineCounts.get(e.definitionId) ?? 0) + 1)
  }

  const inference = inferTopologicalRecipes(c, doc)
  const area = Math.max(1, b.w * b.h)
  const compactPct = Math.min(100, Math.round((occupiedCells * 100) / area))
  const topMachines = [...machineCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([defId, count]) => ({ defId, count }))
  const outputs = inference.outputs.map(({ itemId, perMin, inferred }) =>
    inferred ? { itemId, perMin, inferred } : { itemId, perMin },
  )
  const issues = diagnose(c, doc, false)

  return {
    entityCount: es.length,
    machineCount: es.length - wireCount,
    wireCount,
    powerDemandKw,
    width: es.length ? b.w : 0,
    height: es.length ? b.h : 0,
    compactPct,
    inputs: inference.inputs,
    outputs,
    topMachines,
    usedItems: inference.usedItems,
    issueCount: issues.length,
    inferred: inference.inferredCount > 0,
    inferredNote: inference.inferredCount > 0 ? '拓扑推导理论值' : undefined,
    ambiguousCount: inference.ambiguousCount,
  }
}
