import { empty } from '../frontend/src/pages/workbench/demo.ts'
import { create, put } from '../frontend/src/pages/workbench/geometry.ts'

export const iron = 'item_iron_ore',
  copper = 'item_copper_ore',
  water = 'item_liquid_water',
  gas = 'item_gas_inert'
export const slot = (index, item, count, ignore = false) => {
  const key = 'storageSlotGroups[' + index + '].slots[0].'
  return { [key + 'initialItemType']: item, [key + 'initialCount']: count, [key + 'ignoreStock']: ignore }
}
export function device(id, kind, x, y, config = {}, rotation = 0) {
  return { ...create(kind, { x, y }, rotation, id), config }
}
export const scene = (...entities) => put(empty('设备验收', 'wuling_protocol_core'), entities)
export const pylon = device('power', 'power_diffuser_1', 4, 1)
export const box = (stock = [], submit = false) =>
  device('box', 'storager_1', 0, 0, {
    ...Object.assign({}, ...stock.map(([item, count], i) => slot(i, item, count))),
    ...(submit ? { channelRecipes: { warehouse_submit: 'r_warehouse_submit' } } : {}),
  })
export const feed = (item = iron, x = 0) => device('feed' + x, 'unloader_1', x, -1, slot(0, item, 1, true))
export const sink = device('sink', 'loader_1', 0, 3)
export const tank = (item = water, count = 20, x = 0, kind = 'liquid_storager_1') =>
  device('tank' + x, kind, x, 0, count ? slot(0, item, count) : {})
export function link(d, id, item) {
  d.slotLinks.push({
    id: 'link-' + id,
    linkType: 'share-all',
    source: { entityId: id, storageSlotGroupId: 'unloader_buffer', slotId: 'slot_1' },
    target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: item },
  })
  return d
}
export async function simulate(blueprint, seconds = 12, powerChanges = []) {
  const response = await fetch((process.env.AIC_URL ?? 'http://127.0.0.1:18790') + '/api/replayindustrial', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: 1, blueprint, seconds, powerChanges }),
  })
  const records = (await response.text())
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  const frames = records.filter((r) => r.type === 'frame').map((r) => r.frame)
  return { start: frames[0], end: frames.at(-1), frames, header: records[0], complete: records.at(-1) }
}
