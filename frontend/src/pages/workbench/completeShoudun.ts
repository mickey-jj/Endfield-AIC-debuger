import data from './complete-shoudun.json' with { type: 'json' }
import { blueprintSchema } from '../../api/model.ts'
export type Mode = 'raw' | 'full' | 'blocked' | 'recovery'
export function completeShoudun(mode: Mode = 'raw') {
  const doc = blueprintSchema.parse(structuredClone(data))
  doc.aicRunSeconds = mode === 'raw' || mode === 'full' ? 630 : 150
  const es = doc.entities
  doc.name =
    '首墩 · 完整产线 · ' +
    { raw: '合成与灌装', full: '全库存满仓', blocked: '反堵', recovery: '自动清空恢复' }[mode]
  if (mode !== 'raw') es.core.config.aicWarehouse90000 = ['*']
  if (mode === 'raw' || mode === 'full') return doc
  function seed(id: string, i: number, item: string, count: number) {
    const cfg = es[id].config,
      k = 'storageSlotGroups[0].slots[' + i + '].'
    cfg[k + 'initialItemType'] = item
    cfg[k + 'initialCount'] = count
  }
  for (let bank = 0; bank < 9; bank++) {
    const pool = 'clear' + bank,
      x = es[pool].position.x - 8,
      y = es[pool].position.y - 18
    es[pool].config.blockageAutoClearanceEnabled = mode === 'recovery'
    for (let i = 0; i < 3; i++) {
      const a = x + 3 * i
      const item = es['take' + (a + 1) + '_' + (y + 4)].config[
        'storageSlotGroups[0].slots[0].initialItemType'
      ] as string
      for (const id of ['first' + bank + i, 'second' + bank + i])
        for (let j = 0; j < 6; j++) {
          const k = 'storageSlotGroups[' + j + '].slots[0].'
          es[id].config[k + 'initialItemType'] = item
          es[id].config[k + 'initialCount'] = 50
        }
      for (const [dx, dy] of [
        [1, 5],
        [2, 9],
        [0, 9],
        [0, 11],
      ])
        seed('b' + (a + dx) + '_' + (y + dy), 0, item, 1)
      seed(pool, i, item, 50)
    }
    ;[
      'liquid_water',
      'plant_grass_powder_1',
      'plant_grass_powder_2',
      'liquid_plant_grass_1',
      'liquid_plant_grass_2',
    ].forEach((id, i) => seed(pool, 3 + i, 'item_' + id, i > 2 ? 1 : 30))
  }
  return doc
}
