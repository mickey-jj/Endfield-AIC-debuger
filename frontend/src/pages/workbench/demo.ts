import type { Blueprint, Entity } from '../../api/model'

export const empty = (name = '未命名蓝图', baseId = 'draft_box'): Blueprint => ({
  schemaVersion: 7,
  blueprintId: crypto.randomUUID(),
  name,
  baseId,
  version: '1',
  entities: {},
  entityOrder: [],
  slotLinks: [],
  regions: [],
  description: '',
  initialGridPoint: { x: 0, y: 0 },
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
})

export function example(): Blueprint {
  const doc = empty('三线精炼与粉碎', 'wuling_protocol_core')
  function put(
    id: string,
    definitionId: string,
    x: number,
    y: number,
    rotation = 0,
    config: Entity['config'] = {},
  ) {
    doc.entityOrder.push(id)
    doc.entities[id] = { id, definitionId, position: { x, y }, rotation, config, tags: [] }
  }
  const lines = [
    [
      'item_iron_ore',
      'r_furnace_iron_nugget_from_iron_ore_basic',
      'r_crusher_iron_powder_from_iron_nugget_basic',
    ],
    [
      'item_quartz_sand',
      'r_furnace_quartz_glass_from_quartz_sand_basic',
      'r_crusher_quartz_powder_from_quartz_glass_basic',
    ],
    [
      'item_plant_moss_1',
      'r_furnace_carbon_mtl_from_moss_1_basic',
      'r_crusher_carbon_powder_from_carbon_mtl_basic',
    ],
  ]
  lines.forEach(([item, smelt, grind], i) => {
    const y = i * 5
    put('feed' + i, 'unloader_1', 0, y, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': item,
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    })
    for (const x of [1, 2, 3, 7, 8, 9, 13, 14, 15]) put('belt' + i + '-' + x, 'belt_straight_1x1', x, y + 1)
    put('furnace' + i, 'furnance_1', 4, y, 270, { channelRecipes: { default: smelt } })
    put('mill' + i, 'grinder_1', 10, y, 270, { channelRecipes: { default: grind } })
    put('box' + i, 'storager_1', 16, y, 270)
  })
  for (const y of [3, 8]) for (const x of [5, 13]) put('power' + x + '-' + y, 'power_diffuser_1', x, y)
  return doc
}
