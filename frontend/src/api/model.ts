import type { RunSummary } from '../apis/simulation/analysis.ts'
import { z } from 'zod'

const str = z.string(),
  num = z.number(),
  bool = z.boolean(),
  point = z.looseObject({ x: z.int(), y: z.int() })
const config = z.record(str, z.unknown())
export const entitySchema = z.looseObject({
  id: str,
  definitionId: str,
  position: point,
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]) as z.ZodType<number>,
  config,
})
const endpoint = z.looseObject({ entityId: str, storageSlotGroupId: str, slotId: str })
export const blueprintSchema = z
  .looseObject({
    schemaVersion: z.literal(7),
    aicGrid: z.looseObject({
      enabled: bool, baseKw: num.min(0).max(10000000), stored: num.min(0).max(100000), autoBackup: bool,
    }).optional(),
    aicWarehouse: z
      .looseObject({
        stock: z.record(str, z.int().min(0).max(90000)),
        rates: z.record(str, z.int().min(0).max(100000)),
        cap: z.int().positive().optional(),
        caps: z.record(str, z.int().positive()).optional(),
      })
      .optional(),
    aicAreas: z.array(z.object({ name: str, ids: z.array(str) })).optional(),
    name: str,
    baseId: str,
    entities: z.record(str, entitySchema),
    entityOrder: z.array(str),
    slotLinks: z.array(z.looseObject({ source: endpoint, target: endpoint })),
  })
  .superRefine((doc, ctx) => {
    if (
      new Set(doc.entityOrder).size !== doc.entityOrder.length ||
      Object.keys(doc.entities).length !== doc.entityOrder.length ||
      doc.entityOrder.some((k) => doc.entities[k]?.id !== k)
    )
      ctx.addIssue({ code: 'custom', message: '实体与放置顺序不一致' })
  })
const item = z.object({ itemId: str, amount: num })
const definition = z.looseObject({
  id: str,
  uiGroup: str,
  footprint: z.object({ width: num, height: num }),
  powerDemand: num.default(0),
  tags: z.array(str).default([]),
  placementWhitelist: z.array(z.looseObject({ baseId: str, areaIds: z.array(str).optional() })).optional(),
  portGroups: z.array(
    z.looseObject({
      id: str,
      isPipe: bool,
      direction: z.enum(['input', 'output']),
      ports: z.array(
        z.looseObject({
          id: str,
          localCellX: num,
          localCellY: num,
          edge: str,
          priorityGroup: num.default(5),
        }),
      ),
    }),
  ),
  inspectors: z.array(
    z.looseObject({
      type: str,
      slotGroupIds: z.array(str).optional(),
      channelIds: z.array(str).optional(),
      portGroupIds: z.array(str).optional(),
      portGroupId: str.optional(),
      portId: str.optional(),
    }),
  ),
  portStorageBindings: z.array(z.looseObject({ id: str, portGroupId: str, storageSlotGroupId: str })),
  placementBehaviors: z
    .array(z.looseObject({ type: str, targetDeviceIds: z.array(str).optional(), range: num.optional() }))
    .default([]),
  storageSlotGroups: z.array(
    z.looseObject({
      id: str,
      slots: z.array(
        z.looseObject({
          id: str,
          capacity: num,
          itemFilterType: num.nullish(),
          itemFilter: str.optional(),
          itemFilterIds: z.array(str).optional(),
          lock: str.nullish(),
          initialItemType: str.nullish(),
          initialCount: num.nullish(),
          ignoreStock: bool.optional(),
        }),
      ),
    }),
  ),
  recipeChannels: z.array(
    z.looseObject({
      id: str,
      type: str.optional(),
      startPolicy: str.optional(),
      ingredientStorageGroupIds: z.array(str).optional(),
      productStorageGroupIds: z.array(str).optional(),
      manualRecipeOnly: bool.optional(),
      projectionRangeIds: z.array(str).optional(),
    }),
  ),
  recipeChannelBehavior: z
    .looseObject({
      automaticModeConfigKey: str.optional(),
      allowDuplicateRecipesAcrossChannels: bool.optional(),
    })
    .optional(),
  ranges: z
    .array(
      z.looseObject({
        interactionKind: str.optional(),
        localRect: z.object({ x: num, y: num, width: num, height: num }),
      }),
    )
    .default([]),
})
export const catalogSchema = z.looseObject({
  standardTickRate: num,
  consumptionRecipeTag: str.optional(),
  transportByDefinitionId: z.record(str, z.looseObject({ isBelt: bool, durationSeconds: num })).default({}),
  definitions: z.array(definition),
  itemDomains: z.record(str, num),
  itemDefinitions: z.array(z.looseObject({ id: str, tags: z.array(str).default([]) })),
  routeRules: z.looseObject({ infiniteItems: z.array(str) }),
  rules: z.looseObject({ virtualWarehouseItems: z.array(str) }),
  baseDefinitions: z.array(
    z.looseObject({
      id: str,
      tag: str,
      isDraft: bool.optional(),
      builtinEntities: z.array(entitySchema).default([]),
      areas: z
        .array(
          z.looseObject({
            id: str,
            outerRing: z.object({ left: num, right: num, top: num, bottom: num }).optional(),
            bounds: z.object({ minX: num, minY: num, maxX: num, maxY: num }),
          }),
        )
        .default([]),
      facilityLimits: z.record(str, num).optional(),
    }),
  ),
  recipeDefinitions: z.array(
    z.looseObject({
      id: str,
      machineId: str,
      ownerDeviceId: str.optional(),
      periodicRangeConversion: z
        .looseObject({ rangeIds: z.array(str), side: num, programId: str })
        .optional(),
      tags: z.array(str).optional(),
      inputs: z.array(item),
      outputs: z.array(item),
      durationSeconds: num,
    }),
  ),
})

export const blueprintCategorySchema = z.enum(['complete', 'unit', 'variant', 'mechanism', 'fixture'])
export type BlueprintCategory = z.infer<typeof blueprintCategorySchema>

function inferFallbackCategory(name: string, fixture?: boolean): BlueprintCategory {
  if (fixture) return 'fixture'
  if (
    name.includes('新手入门') ||
    name.includes('三线精炼') ||
    name.includes('教学') ||
    name.includes('机制') ||
    name.includes('去世机') ||
    name.includes('跑马灯') ||
    name.includes('画板') ||
    name.includes('画画')
  )
    return 'mechanism'
  if (
    name.includes('变体') ||
    name.includes('紧凑') ||
    name.includes('满带') ||
    name.includes('满管') ||
    name.includes('防爆仓') ||
    name.includes('防堵') ||
    name.includes('联产')
  )
    return 'variant'
  if (name.includes('标准单元') || name.includes('单配方') || name.includes('单机单元')) return 'unit'
  return 'complete'
}

export const blueprintIndexEntrySchema = z
  .looseObject({
    id: str.optional(),
    name: str,
    url: str,
    baseId: str,
    category: blueprintCategorySchema.optional(),
    author: str.default(''),
    tags: z.array(str).default([]),
    width: num.default(0),
    height: num.default(0),
    entityCount: num.optional(),
    count: num.optional(),
    fixture: bool.optional(),
    machineCount: num.default(0),
    wireCount: num.default(0),
    powerDemandKw: num.default(0),
    mainInputs: z.array(str).default([]),
    mainOutputs: z.array(str).default([]),
    thumbSvg: str.default(''),
    thumbLayout: z.record(z.string().regex(/^#[a-f0-9]{6}$/i), z.array(num)).optional(),
    terminal: z.object({
      mode: z.enum(['minimal', 'area', 'ports', 'buffer']),
      summary: str,
      area: num.positive(),
      pickups: z.int().nonnegative(),
      rate: num.positive(),
      branch: z.object({
        itemId: str,
        producerId: str,
        splitterId: str,
        sinkId: str,
        seconds: z.int().positive(),
      }).optional(),
      pickupsByItem: z.record(str, z.int().positive()),
      resources: z.record(str, num.positive()),
    }).optional(),
  })
  .transform((e) => {
    const category: BlueprintCategory = e.category ?? inferFallbackCategory(e.name, e.fixture)
    const count = e.count ?? e.entityCount ?? 0
    const entityCount = e.entityCount ?? count
    const fixture = e.fixture ?? category === 'fixture'
    const id = e.id ?? e.url
    return {
      ...e,
      id,
      category,
      count,
      entityCount,
      fixture,
    }
  })

export type BlueprintIndexEntry = z.infer<typeof blueprintIndexEntrySchema>

export const manifestSchema = z.object({
  names: z.record(str, str),
  tracks: z.record(str, z.tuple([num, num, num, num])),
  art: z.record(str, z.record(str, str)),
  library: z.array(blueprintIndexEntrySchema),
})

export const traceEventSchema = z.looseObject({
  kind: z.enum([
    'port-accept',
    'port-reject',
    'priority-hit',
    'recipe-start',
    'recipe-starved',
    'output-blocked',
  ]),
  portId: str.optional(),
  channelId: str.optional(),
  recipeId: str.optional(),
  itemId: str.optional(),
  amount: num.optional(),
  priorityGroup: num.optional(),
  reason: str,
})

export type TraceEvent = z.infer<typeof traceEventSchema>

const channel = z.object({
  recipeId: str.nullish(),
  state: str,
  progressSeconds: num,
  desiredSeconds: num,
  isProgressing: bool,
})
const snapshot = z.looseObject({
  powerStatus: str,
  gridBlackout: bool.optional(),
  scheduledPowerCut: bool.optional(),
  slotItems: z.array(
    z.object({
      storageGroupId: str,
      slotId: str,
      itemType: str.nullable(),
      count: num,
      reserved: num,
      ignoreStock: bool.optional(),
      viewRole: str,
    }),
  ),
  channelRecipes: z.record(str, channel.nullable()),
  admissionCounters: z
    .record(
      str,
      z.looseObject({
        portId: str,
        portGroupId: str,
        itemType: str.nullish(),
        limit: num.nullish(),
        count: num,
        perMinuteLimit: num.nullish(),
        rateWindowCount: num,
        oneMinuteCount: num,
      }),
    )
    .optional(),
  deviceState: z
    .looseObject({
      stateId: str,
      enteredAtSeconds: num,
      timerStartedAtSeconds: num.nullish(),
      endsAtSeconds: num.nullish(),
    })
    .optional(),
  cultivation: z
    .looseObject({
      neighborProgressSeconds: num,
      adjacentPlotCount: num,
      effectiveNeighborCount: num,
      yieldBonusRatio: num,
      isNeighborProgressing: bool,
    })
    .optional(),
})
const frame = z.object({
  grid: z.looseObject({
    stored: num, supply: num, load: num, blackout: bool, backupSeconds: num, rechargeSeconds: num,
  }).optional(),
  tickNumber: num,
  commits: z
    .array(
      z.object({
        id: str,
        channel: str,
        recipe: str,
        completed: bool,
        input: z.array(z.tuple([str, num])),
        output: z.array(z.tuple([str, num])),
      }),
    )
    .optional(),
  elapsedSimulationSeconds: num,
  totalPowerDemand: num,
  totalTransfers: num,
  devices: z.record(str, snapshot),
  aliases: z.record(str, str).optional(),
  transfers: z.array(
    z.looseObject({
      edgeId: str.optional(),
      sourceSlotId: str,
      targetSlotId: str,
      itemType: str,
      amount: num,
    }),
  ),
  warehouseStats: z
    .object({
      statsWindowReady: bool,
      items: z.record(
        str,
        z.looseObject({
          warehouseCount: num.optional(),
          infinite: bool.optional(),
          producedPerMinute: num.optional(),
          consumedPerMinute: num.optional(),
        }),
      ),
    })
    .optional(),
  traces: z.record(str, z.array(traceEventSchema)).optional(),
})
const common = { revision: num, issues: z.array(str) }
const meta = {
  ...common,
  verdict: z.enum(['Accepted', 'Pending']),
  rate: num.positive(),
  stride: z.int().positive(),
  priorities: z.record(str, z.record(str, num)).optional(),
  links: z.array(z.tuple([str, str, bool])),
}
export const streamSchema = z.discriminatedUnion('type', [
  z.object({ ...meta, type: z.literal('prepared'), lastTick: z.int().positive() }),
  z.object({ type: z.enum(['frame', 'delta']), revision: num, frame }),
  z.object({
    type: z.literal('progress'),
    revision: num,
    tickNumber: z.int().nonnegative(),
    lastTick: z.int().positive(),
    transfers: num,
  }),
  z.object({
    type: z.literal('complete'),
    revision: num,
    transfers: num,
    summary: z.record(str, z.unknown()).optional(),
  }),
  z.object({ ...common, type: z.literal('rejected'), verdict: z.literal('Rejected') }),
])
export const resultSchema = z.union([
  z.object({ ...common, verdict: z.literal('Rejected') }),
  z.object({ ...meta, frames: z.array(frame).min(1), transfers: num }),
])
export type Entity = z.infer<typeof entitySchema>
export type Blueprint = z.infer<typeof blueprintSchema>
export type Definition = z.infer<typeof definition>
export type Catalog = z.infer<typeof catalogSchema> &
  z.infer<typeof manifestSchema> & { defs: Record<string, Definition> }
export type Frame = z.infer<typeof frame>
export type Replay = Exclude<z.infer<typeof resultSchema>, { verdict: 'Rejected' }> & {
  latest?: Frame
  summary?: RunSummary
  faults?: Record<string, number>
  pageSize?: number
  progressTick?: number
  read?: (tick: number) => Promise<Frame[]>
}
export type Point = { x: number; y: number }
