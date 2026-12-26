import { c, combine, edges, feed, item, machine, pieces, row } from './layout.mjs'

export const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
export const byOutput = (key, def, raw) => {
  const r = c.recipeDefinitions.find(
    (r) =>
      r.outputs.some((o) => o.itemId === item(key)) &&
      (!def || r.machineId === def) &&
      (!raw || r.inputs.some((i) => i.itemId === item(raw))) &&
      (def || r.machineId !== 'mix_pool_2') &&
      !['dismantler_1', 'water_purifier_node_1'].includes(r.machineId),
  )
  if (!r || !c.defs[r.machineId].tags.includes('Producer')) throw Error('缺少生产配方 ' + key)
  return r
}
export function craft(key, def, raw) {
  const r = byOutput(key, def, raw)
  const channel = r.machineId.startsWith('mix_pool_') ? 'ch1' : 'default'
  const m = machine(r.machineId, { channelRecipes: { [channel]: r.id } })
  m.out[0].product = key
  return m
}
export const water = () => craft('liquid_water', 'water_pump_1')
export const box = () => machine('storager_1', { channelRecipes: { warehouse_submit: 'r_warehouse_submit' } })
export const gas = (key, ratePerMin = 30) => {
  const pump = craft(key, 'gas_pump_1')
  const vent = machine('aic_gas_vent', { itemId: item(key), ratePerMin })
  return combine(
    [
      [vent, 1, 1],
      [pump, 0, 0],
    ],
    [],
    pump.out,
  )
}
export const pipe = (from, to, fluid, consume = false) => edges(from, to, { fluid, consume })

export function stack(input, output, gap = 1, shift = 0, count = 1) {
  const m = typeof output === 'string' ? craft(output) : output
  const x = Math.floor((input.w - m.w) / 2) + shift
  return combine(
    [
      [input, 0, 0],
      [m, x, input.h + gap],
    ],
    repeat(count, () => edges(input, m)).flat(),
    m.out,
  )
}
export const chain = (block, ...keys) => keys.reduce((b, k) => stack(b, k), block)
export const grind = (key) => stack(feed(byOutput(key).inputs[0].itemId.slice(5)), key)
export const iron = () => grind('iron_nugget')
// A drink uses 6 bottles/min, i.e. 12 ore/min. Split 30 in half, then
// recycle one sixth of the second splitter's traffic. Its two furnace
// arms together get (15 / (1 - 1/6)) * 2/3 = 12. Return only raw ore.
export function meteredBottles() {
  const turn = (from, to) => {
    const { definitionId, rotation } = pieces.get([false, from, to].join())
    return machine(definitionId, {}, rotation)
  }
  const furnace = craft('iron_nugget')
  const bank = combine(
    [
      [feed('iron_ore'), 1, 0],
      [machine('log_splitter'), 2, 1],
      [turn(3, 3), 1, 1],
      [machine('loader_1', {}, 90), 0, 0],
      [turn(2, 2), 2, 2],
      [
        machine('log_converger', {
          customPortPriorityGroups: true,
          portPriorityGroups: { 'item_input:in_n': 1, 'item_input:in_e': 9 },
        }),
        2,
        3,
      ],
      [machine('log_splitter'), 2, 4],
      [machine('log_splitter', {}, 270), 3, 4],
      [turn(0, 3), 3, 3],
      [machine('loader_1', {}, 270), 4, 3],
      [turn(3, 2), 1, 4],
      [turn(2, 2), 1, 5],
      [turn(2, 2), 2, 5],
      [furnace, 1, 6],
    ],
    [],
    furnace.out,
  )
  return stack(bank, 'iron_bottle')
}
export const quartz = () => grind('quartz_glass')
export const ore = () => grind('originium_powder')
export const sand = () => grind('plant_moss_powder_3')
export const crystal = () => grind('crystal_shell')
export const xiranite = () => feed('xiranite_powder')

// Adjacent 6-wide mills can take two 30/min lines and share a 90/min sand-leaf grinder.
// Place the sand column between ore columns to leave its outer belts a free turn.
const powder = {
  iron: () => stack(iron(), 'iron_powder'),
  quartz: () => stack(quartz(), 'quartz_powder'),
  originium: ore,
  plant_moss_1: () => grind('plant_moss_powder_1'),
  plant_moss_2: () => grind('plant_moss_powder_2'),
}
function mill(key) {
  return craft(key.startsWith('plant_moss_') ? 'plant_moss_enr_powder_' + key.at(-1) : key + '_enr_powder')
}
export function mills(keys, minimal, split = false) {
  if (split && keys.length > 1) return row(...keys.map((k) => mills([k], minimal)))
  if (keys.length > 3) return row(mills(keys.slice(0, 2), minimal), mills(keys.slice(2), minimal))
  const moss = sand()
  const raws = keys.map((k) => repeat(minimal || k.startsWith('plant_moss') ? 1 : 2, powder[k]))
  const inputs = raws.flat()
  inputs.splice(Math.floor(inputs.length / 2), 0, moss)
  const all = row(...inputs)
  const machines = keys.map(mill)
  const y = all.h + (keys.length === 3 ? 3 : keys.length)
  const left = Math.floor((all.w - machines.length * 6) / 2)
  const links = machines.flatMap((m, i) => [
    ...raws[i].flatMap((b) => edges(b, m)),
    ...(!minimal && keys[i].startsWith('plant_moss') ? edges(raws[i][0], m) : []),
    ...edges(moss, m),
  ])
  return combine(
    [[all, 0, 0], ...machines.map((m, i) => [m, left + i * 6, y])],
    links,
    machines.flatMap((m) => m.out),
  )
}
export function parallel(block, ...sequence) {
  const ends = block.out.map(() => chain(craft(sequence[0]), ...sequence.slice(1)))
  const x = (block.w - 6 * ends.length) / 2
  return combine(
    [[block, 0, 0], ...ends.map((b, i) => [b, Math.floor(x) + i * 6 + 1, block.h + 1])],
    ends.map((b, i) => ({ a: block.out[i], b: b.nodes[0] })),
    ends.flatMap((b) => b.out),
  )
}

export function cleaner(key) {
  const recipe = c.recipeDefinitions.find(
    (r) => r.machineId === 'liquid_cleaner_1' && r.inputs[0].itemId === item(key),
  )
  return machine('liquid_cleaner_1', { channelRecipes: { default: recipe.id } })
}

export function copper() {
  const raw = feed('copper_ore'),
    pump = water(),
    kiln = craft('copper_nugget', 'furnance_1_liquid')
  const waste = cleaner('liquid_sewage')
  return combine(
    [
      [raw, 4, 0],
      [pump, 0, 2],
      [kiln, 4, 2],
      [waste, 8, 2],
    ],
    [...edges(raw, kiln), ...pipe(pump, kiln, 'liquid_water'), ...pipe(kiln, waste, 'liquid_sewage')],
    kiln.out,
  )
}

// The two inner pipes carry different fluids. Their upper belt layer remains available to both furnaces.
export function copperPair() {
  const a = copper(),
    b = copper()
  const [, , left, waste] = a.nodes,
    [, pump, right] = b.nodes
  waste.position = { x: 4, y: 6 }
  waste.rotation = 180
  pump.position = { x: 4, y: 6 }
  pump.rotation = 180
  return combine(
    [
      [a, 0, 0],
      [b, 5, 0],
    ],
    [],
    [left, right],
  )
}

// Water enters on the west, product leaves to the east. Used for drinks and wet feed.
export function pool(key, input) {
  const pump = water(),
    mixer = craft(key, 'mix_pool_1')
  return combine(
    [
      [pump, 0, input.h + 2],
      [input, 5, 0],
      [mixer, 4, input.h + 1],
    ],
    [...edges(input, mixer), ...pipe(pump, mixer, 'liquid_water')],
    mixer.out,
  )
}
export function drink(grass, material, minimal) {
  const solution = 'liquid_plant_grass_' + grass
  const p = pool(solution, grind('plant_grass_powder_' + grass))
  const bottle = material + '_bottle'
  const bottles = stack(
    material === 'copper' ? (minimal ? copper() : copperPair()) : row(...repeat(minimal ? 1 : 2, iron)),
    bottle,
  )
  const filler = craft(bottle + '_filled_' + solution)
  const y = Math.max(bottles.h + 1, p.h - 4)
  const x = p.w + 1 + Math.max(0, Math.floor((bottles.w - filler.w) / 2))
  return combine(
    [
      [p, 0, 0],
      [bottles, p.w + 1, 0],
      [filler, x, y],
    ],
    [...edges(bottles, filler), ...pipe(p, filler, solution)],
    filler.out,
  )
}
