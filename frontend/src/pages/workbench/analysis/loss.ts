import type { Blueprint, Catalog } from '../../../api/model.ts'
import type { FaultKind, RunSummary } from '../../../apis/simulation/analysis.ts'

type Estimate = Record<FaultKind, number> & {
  rated: number
  actual: number
  residual: number
}

type Source = { id: string; actual: number } & (
  | { estimate: Estimate; reason?: never }
  | { estimate?: never; reason: string }
)

/** Full replay only. Machine-level fault ticks cannot be distributed between channels. */
export function lossByItem(c: Catalog, doc: Blueprint, s: RunSummary, itemId: string) {
  const sources: Source[] = []
  const total: Estimate = { rated: 0, actual: 0, starved: 0, blocked: 0, power: 0, residual: 0 }
  const consumption = c.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'
  const recipes = new Map(c.recipeDefinitions
    .filter(r => !r.tags?.includes(consumption))
    .map(r => [(r.ownerDeviceId ?? r.machineId) + '\0' + r.id, r]))

  for (const [id, m] of Object.entries(s.machines)) {
    const e = doc.entities[id]
    const def = e && c.defs[e.definitionId]
    if (!m.producer || !def?.tags.includes('Producer')) continue
    const channels = def.recipeChannels.filter(ch => ch.type !== 'consumption-channel' && !ch.id.startsWith('consumption_'))
    const cfg = e.config.channelRecipes
    const chosen = cfg && typeof cfg === 'object' ? cfg as Record<string, unknown> : {}
    const assigned = channels.flatMap(ch => {
      const key = chosen[ch.id]
      const recipe = typeof key === 'string' && recipes.get(def.id + '\0' + key)
      if (!recipe) return []
      const amount = recipe.outputs.reduce((sum, out) => sum + (out.itemId === itemId ? out.amount : 0), 0)
      return amount > 0 ? [{ recipe, amount }] : []
    })
    const actual = m.produced[itemId] ?? 0
    if (!actual && !assigned.length) continue

    const autoKey = def.recipeChannelBehavior?.automaticModeConfigKey
    const selected = assigned[0]
    const reason =
      channels.length > 1 ? '多通道共享设备时长' :
      e.config.waterPurifierOutputMode === 'manual-rate' || def.id === 'gas_pump_1' ? '非配方产出' :
      !selected || (autoKey && e.config[autoKey]) ? '自动或未指定配方' :
      selected.recipe.durationSeconds <= 0 || selected.recipe.periodicRangeConversion ? '无固定生产周期' :
      Object.keys(m.recipes).some(k => k !== selected.recipe.id && m.recipes[k] > 0) ? '完成过其他配方' :
      !(s.ticks > 0 && s.rate > 0) || ![m.active, m.starved, m.blocked, m.power].every(n => Number.isFinite(n) && n >= 0) ?
        '缺少有效时长' :
      m.active + m.starved + m.blocked + m.power > s.ticks ? '设备状态时长重叠' : undefined
    if (reason) {
      sources.push({ id, actual, reason })
      continue
    }
    // Keep the signed residual, including unfinished cycles or output from initial inventory.
    const perTick = selected.amount / (selected.recipe.durationSeconds * s.rate)
    const rated = perTick * s.ticks
    const starved = perTick * m.starved
    const blocked = perTick * m.blocked
    const power = perTick * m.power
    const residual = rated - actual - starved - blocked - power
    const estimate = { rated, actual, starved, blocked, power, residual }
    sources.push({ id, actual, estimate })
    for (const key of Object.keys(total) as (keyof Estimate)[]) total[key] += estimate[key]
  }
  sources.sort((a, b) => {
    if (!a.estimate || !b.estimate) return Number(!!b.estimate) - Number(!!a.estimate) || b.actual - a.actual
    return (b.estimate.rated - b.actual) - (a.estimate.rated - a.actual)
  })
  return {
    sources,
    total,
    counted: sources.filter(row => row.estimate).length,
    measured: sources.reduce((sum, row) => sum + row.actual, 0),
  }
}
