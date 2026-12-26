import { combine, edges, feed, row } from './layout.mjs'
import {
  copper,
  copperPair,
  craft,
  crystal,
  drink,
  grind,
  iron,
  mills,
  meteredBottles,
  ore,
  parallel,
  pipe,
  pool,
  quartz,
  repeat,
  stack,
  xiranite,
} from './modules.mjs'

import { alloyPart, filterCore, heavy, slag } from './wuling.mjs'

export function products({ minimal, split, folded, buffer }) {
  const count = (n) => (minimal ? 1 : n)
  const lines = (n, factory) => repeat(count(n), factory)
  const dense = (key, n) =>
    mills(
      lines(n, () => key),
      minimal,
      split,
    )
  const denseCrystal = () => parallel(dense('originium', 2), 'crystal_enr_powder', 'crystal_enr')
  const metal = (name, n) => parallel(dense(name, n), name + '_enr')
  const components = (n, material) =>
    material === 'copper' && !minimal
      ? [parallel(copperPair(), 'copper_cmpt')]
      : lines(n, () => stack(material === 'iron' ? iron() : copper(), material + '_cmpt'))
  const bottle = (material, amount = 2) =>
    stack(row(...lines(amount, material === 'glass' ? quartz : iron)), material + '_bottle')
  const food = (group, grade, plant) => {
    const key = 'bottled_' + group + '_' + grade
    if (grade === 1) return [key, () => [bottle('glass'), grind('plant_moss_powder_' + plant)]]
    if (grade === 2)
      return [
        key,
        () => {
          const powder = grind('plant_moss_powder_' + plant)
          if (!minimal) powder.out.push(powder.out[0])
          return [...lines(2, () => bottle('iron')), powder]
        },
      ]
    if (minimal || split)
      return [
        key,
        () => [...lines(2, () => stack(metal('iron', 2), 'iron_enr_bottle')), dense('plant_moss_' + plant, 2)],
      ]
    // Two mirrored halves, each sharing a single sand input across three mills.
    return [
      key,
      () =>
        repeat(2, () => {
          const group = mills(['iron', 'iron', 'plant_moss_' + plant], false)
          const ends = group.out
          group.out = ends.slice(0, 2)
          const ingots = parallel(group, 'iron_enr')
          const bottles = stack(ingots, 'iron_enr_bottle')
          bottles.out.push(ends[2])
          return bottles
        }),
    ]
  }
  const entries = {
    proc_battery_1: () => [stack(quartz(), 'glass_cmpt'), ...lines(2, ore)],
    proc_battery_2: () => [...components(2, 'iron'), ...lines(3, ore)],
    proc_battery_3: () => [parallel(dense('iron', 2), 'iron_enr', 'iron_enr_cmpt'), dense('originium', 3)],
    proc_battery_4: () => [xiranite(), dense('originium', 3)],
    proc_battery_5: () => [slag(minimal), dense('originium', 4)],
    filter_core: () => filterCore(minimal),
    xiranite_enr_powder: () => heavy(minimal),
    proc_battery_6: () => [feed('xiranite_enr_heng'), dense('originium', 4)],
    proc_bomb_1: () => [stack(quartz(), 'glass_cmpt'), grind('plant_bbflower_powder_1')],
    equip_script_1: () => [crystal(), quartz()],
    equip_script_2: () => [...lines(2, crystal), ...lines(2, iron)],
    equip_script_3: () => [denseCrystal(), metal('quartz', 2)],
    equip_script_4: () => [denseCrystal(), ...lines(2, xiranite)],
    equip_script_4_1: () => [...components(2, 'copper'), ...lines(2, xiranite)],

    equip_script_4_2: () => [...lines(2, () => alloyPart(minimal, false)), heavy(minimal)],
    equip_script_4_3: () => [alloyPart(minimal, true, folded), heavy(minimal)],
    glass_enr_cmpt: () => [metal('quartz', 1)],
    ...Object.fromEntries(['food', 'rec_hp'].flatMap((group, i) => [1, 2, 3].map((n) => food(group, n, 2 - i)))),
    ...Object.fromEntries(
      ['food', 'rec_hp'].flatMap((group, i) =>
        ['iron', 'copper'].map((material, j) => [
          'bottled_' + group + '_' + (4 + j),
          () => [drink(i + 1, material, minimal), ...components(2, material)],
        ]),
      ),
    ),
    ...Object.fromEntries(
      [
        ['10', 'corp_strawberry_1'],
        ['4', 'corp_sugarcane_1'],
        ['2', 'ranch_milk_1'],
        ['7', 'ranch_milk_2'],
      ].map(([n, raw]) => ['inn_drink_' + n, () => [buffer ? meteredBottles() : bottle('iron', 1), feed(raw)]]),
    ),
    ...Object.fromEntries(
      ['flour', 'starch', 'paprika', 'sugar'].map((k) => {
        const key = 'Ingredient_' + k + '_1'
        return [key, () => grind(key)]
      }),
    ),
    ranch_fodder_1: () => pool('ranch_fodder_1', grind('byproduct_potato_moss_1')),
    ranch_fodder_2: () => pool('ranch_fodder_2', grind('byproduct_bean_moss_1')),
    Ingredient_oil_1: () => pool('Ingredient_oil_1', feed('corp_canolaflower_1')),
    muck_xiranite_1: () => {
      const fluid = pool('liquid_xiranite', xiranite()),
        food = feed('muck_feces_1'),
        oven = craft('muck_xiranite_1')
      return combine(
        [
          [fluid, 0, 0],
          [food, 11, 0],
          [oven, 10, 2],
        ],
        [...pipe(fluid, oven, 'liquid_xiranite'), ...edges(food, oven)],
        oven.out,
      )
    },
  }
  return entries
}
