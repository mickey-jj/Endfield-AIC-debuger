import { BELT_TRANSPORT_DURATION_SECONDS, PIPE_TRANSPORT_DURATION_SECONDS } from "@/domain/registry";
import { FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND } from "@/simulation/contracts/tick-rate";
import { RecipeItemDomainId, resolveRecipeItemDomainFlags } from "@/domain/shared/item-domain-flags";
import { CONSUMPTION_RECIPE_TAG } from "@/shared/consumption-channel";
import { isItemAvailableByActivity } from "@/shared/registry/activity-availability";
import type { createRegistryContract } from "@/registry";
import { WULING_REBUILDING_DEPOT } from "@/shared/regional-rebuilding-depot";
import { isDraftBase } from "@/shared/simulation-engine";

// Both the packaged Scala compiler and the differential test use the same
// static definitions. No blueprint, runtime state or precompiled graph is included.
export function staticCatalog(registry: ReturnType<typeof createRegistryContract>) {
  const { entityDefinitions, itemDefinitions, baseDefinitions, queries } = registry;
  const itemDomains = itemDefinitions.map(item => [item.id, queries.resolveItemDomain(item.id)] as const);
  const active = itemDefinitions.filter(item => isItemAvailableByActivity(item, []))
    .sort((a,b) => a.id.localeCompare(b.id));
  const rate = FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND;
  const devicePeriods = Object.fromEntries(entityDefinitions.flatMap(({id}) => {
    const seconds = queries.isBeltFamily(id) ? BELT_TRANSPORT_DURATION_SECONDS
      : queries.isPipeFamily(id) ? PIPE_TRANSPORT_DURATION_SECONDS : undefined;
    if (seconds === undefined) return [];
    const ticks = seconds * rate;
    if (!Number.isSafeInteger(ticks) || ticks < 1) throw Error("Invalid transport period for " + id);
    return [[id, Math.min(rate, ticks)]];
  }));
  const conditionalSinkGroups = Object.fromEntries(entityDefinitions.map(definition => [
    definition.id,
    (definition.simulationBehaviors ?? []).flatMap(rule =>
      rule.type === "input-routing" && rule.strategy === "warehouse-sink-when-unlinked"
        ? rule.storageSlotGroupIds : [])
  ]).filter(([,groups]) => groups.length > 0));
  return {
    routeRules: {
      devicePeriods,
      conditionalSinkGroups,
      warehouseSinkDefinitionIds: entityDefinitions.filter(d => d.tags.includes("WarehouseSink")).map(d => d.id),
      strictLogisticsDefinitionIds: entityDefinitions.filter(d => queries.isDedicatedLogisticsDevice(d.id)).map(d => d.id),
      infiniteItems: active.filter(item => item.tags.includes("自然资源") && item.tags.includes("无限供应")).map(item => item.id)
    },
    definitions: [...entityDefinitions, {
      id:"aic_gas_vent",nameKey:"气矿",uiGroup:"resourcePower",
      footprint:{width:1,height:1},placementWhitelist:entityDefinitions.find(d=>d.id==="gas_pump_1")?.placementWhitelist,
      tags:["OuterRingAllowed","InnerRingNotAllowed","GasVent"],placementBehaviors:[{type:"default-placement"}],
      requiresPower:false,powerDemand:0,portGroups:[],storageSlotGroups:[],portStorageBindings:[],recipeChannels:[],inspectors:[]
    }],
    // 配方编译所需的静态表，打包后的 Scala 入口不再依赖外部目录文件。
    itemDefinitions: registry.itemDefinitions,
    recipeDefinitions: registry.recipeDefinitions,
    standardTickRate: FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND,
    consumptionRecipeTag: CONSUMPTION_RECIPE_TAG,
    domainFlagsByPlaceholder: Object.fromEntries(Object.values(RecipeItemDomainId)
      .map(id => [id, resolveRecipeItemDomainFlags(id)])),
    transportByDefinitionId: Object.fromEntries(entityDefinitions
      .filter(({id}) => queries.isBeltFamily(id) || queries.isPipeFamily(id))
      .map(({id}) => {
        const isBelt = queries.isBeltFamily(id);
        return [id, {
          isBelt,
          durationSeconds: isBelt ? BELT_TRANSPORT_DURATION_SECONDS : PIPE_TRANSPORT_DURATION_SECONDS
        }];
      })),
    // 基地内置实体由执行文档在编译前追加，Scala 侧需要同一份声明。
    baseDefinitions: baseDefinitions.map(base => ({
      id: base.id,
      tag: base.tag,
      areas: base.areas?.map(({id,bounds,outerRing}) => ({id,bounds,outerRing})),
      facilityLimits: base.facilityLimits?.areas?.[base.id]?.facilities,
      isDraft: base.isDraft ?? false,
      builtinEntities: (base.builtinEntities ?? []).map(entity => ({
        id: entity.id,
        definitionId: entity.definitionId,
        position: entity.position,
        rotation: entity.rotation,
        config: entity.config ?? {}
      }))
    })),
    itemDomains: Object.fromEntries(itemDomains.filter(([,domain]) => domain !== null)),
    rules: {
      wulingRebuildingBaseIds: baseDefinitions
        .filter(base => base.tag === WULING_REBUILDING_DEPOT.regionTag && !isDraftBase(base))
        .map(base => base.id),
      virtualWarehouseItems: active.map(item => item.id),
      beltSplitterId: "log_splitter",
      beltConvergerId: "log_converger",
      pipeSplitterId: "pipe_splitter",
      pipeConvergerId: "pipe_converger",
      customPriorityConfigKey: "customPortPriorityGroups",
      transportDefinitionIds: entityDefinitions.filter(d => queries.isDedicatedLogisticsDevice(d.id)).map(d => d.id),
      generalLogisticsDefinitionIds: entityDefinitions.filter(d => queries.isGeneralLogisticsDevice(d.id)).map(d => d.id)
    }
  };
}
