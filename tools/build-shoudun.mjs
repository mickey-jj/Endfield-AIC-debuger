import { readFileSync, writeFileSync } from 'node:fs'
import { empty } from '../frontend/src/pages/workbench/demo.ts'
import {
  create,
  put,
  ports,
  occupancy,
  rect,
  key,
  allowsOverlap,
} from '../frontend/src/pages/workbench/geometry.ts'
const c = JSON.parse(readFileSync('backend/src/main/resources/dense-static-catalog.json', 'utf8'))
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))
const doc = empty('首墩 · 完整混合灌装', 'stm_hongs_3')
const es = []
function add(id, def, x, y, config = {}, angle = 0) {
  const e = { ...create(def, { x, y }, angle, id), config }
  es.push(e)
  return e
}
const dir = (x, y) => (x === 1 ? 1 : x === -1 ? 3 : y === 1 ? 2 : 0)
function line(pipe, ...points) {
  let path = [points[0]]
  for (const [x, y] of points.slice(1)) {
    let [a, b] = path.at(-1)
    if (x !== a && y !== b) throw Error(JSON.stringify(points))
    while (a !== x || b !== y) {
      a += Math.sign(x - a)
      b += Math.sign(y - b)
      path.push([a, b])
    }
  }
  for (let i = 1; i < path.length - 1; i++) {
    const [x, y] = path[i],
      from = dir(path[i - 1][0] - x, path[i - 1][1] - y),
      to = dir(path[i + 1][0] - x, path[i + 1][1] - y)
    const kind =
      (pipe ? 'pipe_' : 'belt_') + ['', 'turn_ccw', 'straight', 'turn_cw'][(to - from + 4) % 4] + '_1x1'
    const e = add((pipe ? 'p' : 'b') + x + '_' + y, kind, x, y)
    e.rotation = ((from - ports(c, e).find((p) => p.input).dir + 4) % 4) * 90
    if (ports(c, e).find((p) => !p.input).dir !== to) throw Error(kind)
  }
}
const pipe = (...p) => line(true, ...p),
  belt = (...p) => line(false, ...p)
const recipe = (id) => ({ channelRecipes: { default: id } })
const pump = (x, y, acid = false) =>
  add(
    'pump' + x + '_' + y,
    'water_pump_1',
    x,
    y - 1,
    recipe(acid ? 'r_pump_acid_basic' : 'r_pump_water_basic'),
  )
const stock = [
  'glass_bottle',
  'iron_bottle',
  'copper_enr_bottle',
  'plant_grass_powder_1',
  'plant_grass_powder_2',
  'xiranite_powder',
  'copper_nugget',
  'iron_bottle_filled_liquid_sewage',
].map((i) => 'item_' + i)
add('core', 'sp_sub_hub_1', 2, 64, { aicWarehouse90000: stock })
function feed(x, y, item) {
  const e = add('take' + x + '_' + y, 'unloader_1', x - 1, y, {
    'storageSlotGroups[0].slots[0].initialItemType': item,
  })
  doc.slotLinks.push({
    id: 'link' + e.id,
    linkType: 'share-all',
    source: { entityId: e.id, storageSlotGroupId: 'unloader_buffer', slotId: 'slot_1' },
    target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: item },
  })
}
const submit = recipe('r_warehouse_submit')
submit.channelRecipes = { warehouse_submit: 'r_warehouse_submit' }
const filter = (item) => ({ base: { kind: 'item', itemId: 'item_liquid_' + item }, exclude: [] })
function pool(id, x, y, a, b) {
  add(id, 'mix_pool_2', x, y, {
    recipeChannelAutomaticModeEnabled: true,
    blockageAutoClearanceEnabled: false,
    'portGroups[2].ports[0].acceptRule': filter(a),
    'portGroups[3].ports[0].acceptRule': filter(b),
  })
}
const merge = (x, y, angle = 270, medium = 'pipe') =>
  add('join' + x + '_' + y, medium + '_converger', x, y, {}, angle)
// Two herbal solutions and direct water.
pool('herb', 10, 8, 'plant_grass_1', 'plant_grass_2')
for (let i = 0; i < 2; i++) {
  let x = 11 + i * 3
  feed(x, 6, stock[3 + i])
  belt([x, 6], [x, 8])
}
pump(5, 9)
pipe([7, 9], [10, 9])
pump(17, 5)
pipe([19, 5], [21, 5], [21, 10])
merge(21, 10)
pipe([15, 9], [19, 9], [19, 10], [21, 10])
pipe([15, 11], [17, 11], [17, 13], [21, 13], [21, 10])
// Copper grinding and direct liquid, plus purification to enriched copper and acid.
add('grind', 'grinder_1', 10, 19)
feed(11, 17, stock[6])
belt([11, 17], [11, 19])
pool('copper', 10, 23, 'copper', 'copper')
belt([11, 21], [11, 23])
pump(5, 24, true)
pipe([7, 24], [10, 24])
add('purify', 'liquid_purifier_1', 18, 23)
pipe([15, 24], [18, 24])
merge(26, 25)
pipe([22, 24], [26, 24], [26, 25])
pipe([22, 26], [24, 26], [24, 25], [26, 25])
pipe([15, 26], [16, 26], [16, 29], [26, 29], [26, 25])
// Liquefaction and dismantling feed the central reaction pool.
pool('xiranite', 10, 36, 'xiranite', 'xiranite')
feed(11, 34, stock[5])
belt([11, 34], [11, 36])
pump(5, 37)
pipe([7, 37], [10, 37])
add('break', 'dismantler_1', 10, 44)
feed(11, 42, stock[7])
Object.assign(es.at(-1), { position: { x: 9, y: 41 }, rotation: 270 })
belt([9, 42], [11, 42], [11, 44])
add('reuse', 'storager_1', 10, 49, submit)
belt([11, 47], [11, 49])
pool('waste', 20, 40, 'xiranite_poly', 'xiranite_lowpoly')
pipe([15, 39], [17, 39], [17, 41], [20, 41])
pipe([15, 45], [17, 45], [17, 43], [20, 43])
merge(29, 42)
pipe([25, 41], [28, 41], [28, 42], [29, 42])
pipe([25, 43], [29, 43], [29, 42])
pipe([15, 37], [29, 37], [29, 42])
// One shared inlet.
merge(32, 25)
pipe([21, 10], [32, 10], [32, 25])
pipe([26, 25], [32, 25])
pipe([29, 42], [32, 42], [32, 25])
add('fill', 'filling_pd_mc_1_liquid', 36, 24)
pipe([32, 25], [36, 25])
merge(38, 21, 0, 'log')
merge(38, 18, 0, 'log')
feed(35, 16, stock[1])
feed(40, 16, stock[2])
feed(42, 19, stock[0])
belt([35, 16], [35, 18], [38, 18])
belt([40, 16], [40, 18], [38, 18])
belt([38, 18], [38, 21])
belt([42, 19], [42, 21], [38, 21])
belt([38, 21], [38, 24])
add('deposit', 'loader_1', 37, 29)
belt([38, 27], [38, 29])
const liquids = [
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
for (let bank = 0; bank < 9; bank++) {
  const x = 48 + (bank % 3) * 18,
    y = 1 + Math.floor(bank / 3) * 24
  for (let i = 0; i < 3; i++) {
    const a = x + 3 * i,
      fluid = liquids[(bank % 3) * 3 + i]
    const id = stock[Math.floor(bank / 3)] + '_filled_' + (fluid === 'water' ? 'water' : 'liquid_' + fluid)
    feed(a + 1, y + 4, id)
    belt([a + 1, y + 4], [a + 1, y + 6])
    add('first' + bank + i, 'storager_1', a, y + 6)
    add('second' + bank + i, 'storager_1', a, y + 12, submit)
    if (i === 0) belt([a, y + 8], [a, y + 12])
    else {
      belt([a, y + 8], [a, y + 10])
      belt([a, y + 10], [a, y + 12])
    }
    merge(a + 2, y + 10, 270, 'log')
    belt([a + 2, y + 8], [a + 2, y + 10])
    if (i > 0) {
      add('bridge' + bank + i, 'log_connector', a, y + 10, {}, 0)
      belt([a - 1, y + 10], [a, y + 10])
      belt([a, y + 10], [a + 2, y + 10])
    }
  }
  add('clear' + bank, 'mix_pool_2', x + 8, y + 18, {
    recipeChannelAutomaticModeEnabled: true,
    blockageAutoClearanceEnabled: true,
  })
  belt([x + 8, y + 10], [x + 9, y + 10], [x + 9, y + 18])
  for (let i = 0; i < 2; i++) {
    const xx = x + 11 + i * 3
    feed(xx, y + 14, stock[3 + i])
    belt([xx, y + 14], [xx, y + 16], [x + 10 + i * 2, y + 16], [x + 10 + i * 2, y + 18])
  }
  pump(x + 3, y + 19)
  pipe([x + 5, y + 19], [x + 8, y + 19])
  add('bus' + bank, 'log_hongs_bus', x, y, {}, 90)
  add('root' + bank, 'log_hongs_bus_source', x + 8, y)
}
function bus(x, y, sx, sy) {
  add('segment' + x + '_' + y, 'log_hongs_bus', x, y, {}, 90)
  add('source' + x + '_' + y, 'log_hongs_bus_source', sx, sy)
}
bus(8, 2, 4, 2)
bus(8, 13, 4, 13)
bus(7, 30, 3, 30)
bus(1, 40, 1, 44)
bus(34, 12, 34, 8)
add('segment-bottles', 'log_hongs_bus', 42, 11)
bus(36, 30, 36, 34)
for (let bank = 0; bank < 9; bank++) {
  const x = 48 + (bank % 3) * 18,
    y = 1 + Math.floor(bank / 3) * 24
  bus(x + 10, y + 10, x + 12, y + 6)
}
const grid = occupancy(c, es)
for (const [k, list] of grid)
  if (list.some((a, i) => list.slice(i + 1).some((b) => !allowsOverlap(c, a, b) && !allowsOverlap(c, b, a))))
    throw Error(k + ' ' + list.map((t) => t.id))
const supplies = []
for (const e of es.filter((e) => c.defs[e.definitionId].powerDemand)) {
  const r = rect(c, e)
  if (supplies.some((p) => r.x < p.x + 7 && r.x + r.w > p.x - 5 && r.y < p.y + 7 && r.y + r.h > p.y - 5))
    continue
  const p = Array.from({ length: 196 }, (_, i) => ({
    x: r.x + (i % 14) - 6,
    y: r.y + Math.floor(i / 14) - 6,
  })).find((p) => [0, 1].every((i) => [0, 1].every((j) => !grid.has(key({ x: p.x + i, y: p.y + j })))))
  if (!p) throw Error(e.id)
  const power = add('pole' + supplies.length, 'power_diffuser_1', p.x, p.y)
  supplies.push(p)
  for (const [k, v] of occupancy(c, [power])) grid.set(k, v)
}
const result = put(doc, es)
console.log(es.length, doc.slotLinks.length)
writeFileSync('frontend/src/pages/workbench/complete-shoudun.json', JSON.stringify(result))
