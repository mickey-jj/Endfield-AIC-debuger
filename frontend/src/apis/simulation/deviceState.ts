import type { Catalog, Definition, Frame } from '../../api/model.ts'

export type DeviceRuntimeKind = 'power' | 'blocked' | 'starved' | 'active' | 'full' | 'idle'

export type DeviceTickState = {
  kind: DeviceRuntimeKind
  fault?: 'power' | 'blocked' | 'starved'
  missingItemIds: string[]
  isContainerFull: boolean
  fillRatio: number
}

export function isStorageContainerDefinition(def: Definition): boolean {
  if (def.inspectors.some((i) => i.type === 'submit-to-warehouse')) return true
  if (def.id === 'liquid_storager_1' || def.id === 'gas_storager_1') return true
  return (
    def.uiGroup === 'warehouse' &&
    !def.tags.includes('Producer') &&
    def.inspectors.some((i) => i.type === 'slot-config') &&
    !def.inspectors.some(
      (i) =>
        i.type === 'warehouse-item-link' ||
        i.type === 'dark-pipe-link' ||
        i.type === 'infinite-storage' ||
        i.type === 'regional-rebuilding-depot',
    )
  )
}

export function readSlotCapacity(
  def: Definition,
  groupIndex: number,
  slotIndex: number,
  entityConfig?: Record<string, unknown>,
): number {
  const slotDef = def.storageSlotGroups[groupIndex]?.slots[slotIndex]
  if (!slotDef) return 0
  const key = `storageSlotGroups[${groupIndex}].slots[${slotIndex}].capacity`
  const custom = entityConfig?.[key]
  if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 0) return custom
  if (typeof custom === 'string' && custom.trim() !== '') {
    const parsed = Number(custom)
    if (Number.isFinite(parsed) && parsed >= 0) return parsed
  }
  return slotDef.capacity
}

function measureStorageFill(
  def: Definition,
  snapshot: Frame['devices'][string],
  entityConfig?: Record<string, unknown>,
): { isContainerFull: boolean; fillRatio: number } {
  const slotMap = new Map<string, Frame['devices'][string]['slotItems'][number]>()
  for (const sl of snapshot.slotItems) {
    slotMap.set(sl.storageGroupId + '\0' + sl.slotId, sl)
  }

  let totalCapacity = 0
  let totalCount = 0
  let finiteSlotCount = 0
  let fullSlotCount = 0

  for (let i = 0; i < def.storageSlotGroups.length; i++) {
    const group = def.storageSlotGroups[i]
    for (let j = 0; j < group.slots.length; j++) {
      const slotDef = group.slots[j]
      const cap = readSlotCapacity(def, i, j, entityConfig)
      const rt = slotMap.get(group.id + '\0' + slotDef.id)
      const ignore = rt?.ignoreStock ?? Boolean(entityConfig?.[`storageSlotGroups[${i}].slots[${j}].ignoreStock`])
      if (cap <= 0 || ignore) continue
      finiteSlotCount++
      totalCapacity += cap
      const count = Math.max(0, rt?.count ?? 0)
      totalCount += Math.min(cap, count)
      if (count >= cap) fullSlotCount++
    }
  }

  const fillRatio = totalCapacity > 0 ? Math.min(1, totalCount / totalCapacity) : 0
  const isContainerFull =
    isStorageContainerDefinition(def) && finiteSlotCount > 0 && fullSlotCount === finiteSlotCount
  return { isContainerFull, fillRatio }
}

const recipeCache = new WeakMap<Catalog, Map<string, Catalog['recipeDefinitions']>>()

function machineCandidateRecipes(catalog: Catalog, definitionId: string): Catalog['recipeDefinitions'] {
  let byDef = recipeCache.get(catalog)
  if (!byDef) {
    byDef = new Map()
    const consumptionTag = catalog.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'
    for (const r of catalog.recipeDefinitions) {
      if (r.tags?.includes(consumptionTag)) continue
      const ownerId = r.ownerDeviceId ?? r.machineId
      let list = byDef.get(ownerId)
      if (!list) {
        list = []
        byDef.set(ownerId, list)
      }
      list.push(r)
    }
    recipeCache.set(catalog, byDef)
  }
  return byDef.get(definitionId) ?? []
}

export function classifyDeviceTick(
  def: Definition,
  snapshot: Frame['devices'][string],
  catalog: Catalog,
  tick: number,
  entityConfig?: Record<string, unknown>,
): DeviceTickState {
  const { isContainerFull, fillRatio } = measureStorageFill(def, snapshot, entityConfig)

  if (snapshot.powerStatus === 'out-of-power-range') {
    return {
      kind: 'power',
      fault: 'power',
      missingItemIds: [],
      isContainerFull,
      fillRatio,
    }
  }

  const channels = Object.values(snapshot.channelRecipes)
  if (channels.some((ch) => ch?.state === 'waiting-output')) {
    return {
      kind: 'blocked',
      fault: 'blocked',
      missingItemIds: [],
      isContainerFull,
      fillRatio,
    }
  }

  const anyProgressing = channels.some((ch) => ch?.isProgressing)
  const isTransport = Boolean(catalog.transportByDefinitionId[def.id])
  const isProducer = def.tags.includes('Producer') && !isTransport

  if (isProducer && tick > 0 && entityConfig?.waterPurifierOutputMode !== 'manual-rate') {
    const allRecipes = machineCandidateRecipes(catalog, def.id)
    if (allRecipes.length > 0) {
      const configuredMap =
        entityConfig?.channelRecipes && typeof entityConfig.channelRecipes === 'object'
          ? (entityConfig.channelRecipes as Record<string, unknown>)
          : undefined
      const autoKey = def.recipeChannelBehavior?.automaticModeConfigKey
      const autoModeEnabled = autoKey ? Boolean(entityConfig?.[autoKey]) : false
      const allowDup = def.recipeChannelBehavior?.allowDuplicateRecipesAcrossChannels ?? true
      const activeRecipeIds = new Set<string>()
      for (const ch of channels) {
        if (ch?.recipeId && (ch.isProgressing || ch.state === 'waiting-output')) {
          activeRecipeIds.add(ch.recipeId)
        }
      }

      const missingSet = new Set<string>()
      let starvedDetected = false

      for (const chDef of def.recipeChannels) {
        if (chDef.type === 'consumption-channel' || chDef.id.startsWith('consumption_')) continue
        if (chDef.startPolicy === 'environment-demand' || chDef.startPolicy === 'state') continue
        const ingGroups = chDef.ingredientStorageGroupIds
        if (!ingGroups || ingGroups.length === 0) continue

        const rt = snapshot.channelRecipes[chDef.id]
        if (rt?.isProgressing || rt?.state === 'waiting-output') continue

        const cfgRecipe = configuredMap?.[chDef.id]
        const explicitId =
          typeof cfgRecipe === 'string' && cfgRecipe.length > 0
            ? cfgRecipe
            : typeof rt?.recipeId === 'string' && rt.recipeId.length > 0
              ? rt.recipeId
              : undefined

        let candidates: Catalog['recipeDefinitions']
        if (explicitId) {
          candidates = allRecipes.filter((r) => r.id === explicitId && r.inputs.length > 0)
        } else {
          if (chDef.manualRecipeOnly && !autoModeEnabled) continue
          // For unconfigured automatic channels on multi-channel pools/purifiers, do not flag spare channels when another channel is actively progressing.
          if (anyProgressing) continue
          if (rt?.recipeId) continue
          candidates = allRecipes.filter(
            (r) => r.inputs.length > 0 && (allowDup || !activeRecipeIds.has(r.id)),
          )
        }
        if (candidates.length === 0) continue

        const groupSet = new Set(ingGroups)
        const availByItem = new Map<string, number>()
        const presentItems = new Set<string>()
        for (const sl of snapshot.slotItems) {
          if (!groupSet.has(sl.storageGroupId) || !sl.itemType) continue
          const avail = sl.ignoreStock ? Infinity : Math.max(0, sl.count - sl.reserved)
          if (avail > 0) {
            presentItems.add(sl.itemType)
            availByItem.set(sl.itemType, (availByItem.get(sl.itemType) ?? 0) + avail)
          }
        }

        const allStarved = candidates.every((r) =>
          r.inputs.some((inp) => (availByItem.get(inp.itemId) ?? 0) < inp.amount),
        )
        if (!allStarved) continue

        starvedDetected = true
        // Report exact missing ingredients. If partial ingredients are already in slots, narrow to partially-matched recipes first.
        const partialCandidates =
          candidates.length > 1 && presentItems.size > 0
            ? candidates.filter((r) => r.inputs.some((inp) => presentItems.has(inp.itemId)))
            : []
        const reportFrom = partialCandidates.length > 0 ? partialCandidates : candidates
        for (const r of reportFrom) {
          for (const inp of r.inputs) {
            if ((availByItem.get(inp.itemId) ?? 0) < inp.amount) {
              missingSet.add(inp.itemId)
            }
          }
        }
      }

      if (starvedDetected) {
        return {
          kind: 'starved',
          fault: 'starved',
          missingItemIds: [...missingSet],
          isContainerFull,
          fillRatio,
        }
      }
    }
  }

  if (anyProgressing) {
    return {
      kind: 'active',
      missingItemIds: [],
      isContainerFull,
      fillRatio,
    }
  }

  if (isContainerFull) {
    return {
      kind: 'full',
      missingItemIds: [],
      isContainerFull: true,
      fillRatio,
    }
  }

  return {
    kind: 'idle',
    missingItemIds: [],
    isContainerFull,
    fillRatio,
  }
}
