import { empty } from './demo.ts'
import { create, put, steps } from './geometry.ts'
import type { Entity } from '../../api/model'

export const bottles = ['glass_bottle', 'copper_enr_bottle', 'iron_bottle']
export const liquids = [
  'acid',
  'copper',
  'copper_enr',
  'plant_grass_1',
  'plant_grass_2',
  'water',
  'xiranite',
  'xiranite_lowpoly',
  'xiranite_poly',
]
export function shoudun(mode: 'normal' | 'full' | 'drain' = 'normal') {
  const es: Entity[] = []
  function at(id: string, def: string, x: number, y: number, rotation = 0, config: Entity['config'] = {}) {
    es.push({ ...create(def, { x, y }, rotation, id), config })
  }
  function branch(id: string, x: number, y: number, direction: number, pipe: boolean, items: string[]) {
    at(id, pipe ? 'pipe_converger' : 'log_converger', x, y, ((direction + 2) % 4) * 90)
    items.forEach((item, i) => {
      const dir = (direction + i + 1) % 4,
        s = steps[dir]
      at(
        id + i + 'link',
        pipe ? 'pipe_straight_1x1' : 'belt_straight_1x1',
        x + s.x,
        y + s.y,
        ((dir + 1) % 4) * 90,
      )
      at(id + i, pipe ? 'cheat_infinite_liquid' : 'cheat_infinite_solid', x + 2 * s.x, y + 2 * s.y, 0, {
        'storageSlotGroups[1].slots[0].initialItemType': (pipe ? 'item_liquid_' : 'item_') + item,
        'storageSlotGroups[1].slots[0].initialCount': 1,
        'storageSlotGroups[1].slots[0].ignoreStock': true,
        'cheatSource.itemsPerMinute': 120,
      })
    })
  }
  at('mix', 'pipe_converger', -5, 1, 270)
  for (const [i, d] of [0, 3, 2].entries()) {
    const s = steps[d]
    branch('bank' + i, -5 + s.x * 5, 1 + s.y * 5, (d + 2) % 4, true, liquids.slice(3 * i, 3 * i + 3))
    for (let j = 1; j < 5; j++)
      at('pipe' + i + j, 'pipe_straight_1x1', -5 + s.x * j, 1 + s.y * j, ((d + 1) % 4) * 90)
  }
  for (let j = 1; j < 5; j++) at('in' + j, 'pipe_straight_1x1', -j, 1)
  // Two cascaded 2:1 merges avoid phase locking a 3-bottle cycle to the 9-liquid cycle.
  branch('bottles', 2, -3, 2, false, [bottles[0]])
  at('funnel', 'belt_straight_1x1', 2, -4, 90)
  branch('alloy', 2, -5, 2, false, bottles.slice(1))
  for (let j = 1; j < 3; j++) at('belt' + j, 'belt_straight_1x1', 2, -j, 90)
  at('fill', 'filling_pd_mc_1_liquid', 0, 0)
  at('power', 'power_diffuser_1', 5, 5)
  at('out', 'belt_straight_1x1', 2, 4, 90)
  if (mode === 'normal') {
    at('store', 'loader_1', 1, 5)
    at('bus', 'log_hongs_bus', 0, 6)
    at('source', 'log_hongs_bus_source', 4, 9)
  } else {
    const stock: Entity['config'] = {}
    for (let i = 0; i < 6; i++) {
      stock['storageSlotGroups[' + i + '].slots[0].initialItemType'] = 'item_glass_bottle_filled_water'
      stock['storageSlotGroups[' + i + '].slots[0].initialCount'] = 50
    }
    if (mode === 'drain') stock.channelRecipes = { warehouse_submit: 'r_warehouse_submit' }
    at('store', 'storager_1', 1, 5, 0, stock)
  }
  return put(
    empty('首墩 · 混合灌装' + { normal: '', full: ' · 满箱', drain: ' · 满箱转仓' }[mode], 'stm_hongs_3'),
    es.map((e) => ({ ...e, position: { x: e.position.x + 26, y: e.position.y + 20 } })),
  )
}
