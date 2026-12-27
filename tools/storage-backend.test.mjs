// Black-box contract tests. These send blueprint JSON to the packaged Scala HTTP service.
// No React, display rules or TypeScript simulation are used to determine results.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  iron,
  copper,
  gas,
  water,
  box,
  pylon,
  tank,
  scene,
  simulate,
  device,
  link,
  slot,
} from './storage-scenes.mjs'

const belt = (id, x, y) => device(id, 'belt_straight_1x1', x, y, {}, 90)
const incoming = [device('feed', 'unloader_1', 0, -2, slot(0, iron, 1, true)), belt('belt', 1, -1)]
const outgoing = [belt('outbelt', 1, 3), device('sink', 'loader_1', 0, 4)]
const pipe = device('pipe', 'pipe_straight_1x1', 3, 1)
const slots = (f, id = 'box') => f.devices[id].slotItems
const count = (f, id) => slots(f, id).reduce((n, s) => n + s.count, 0)
const stock = (f, item = iron) => f.warehouseStats.items[item]?.warehouseCount ?? 0
const at = (r, t) => r.frames.find((f) => f.elapsedSimulationSeconds === t)
async function run(doc, seconds = 24, changes = []) {
  const r = await simulate(doc, seconds, changes)
  assert.equal(r.header.verdict, 'Accepted', r.header.issues.join(','))
  assert.equal(r.complete.type, 'complete')
  assert.equal(r.frames.length, seconds * 4 + 1)
  assert.equal(r.end.elapsedSimulationSeconds, seconds)
  return r
}
test('Two independent inputs mix two items in one six-slot box', async () => {
  const doc = scene(
    box(),
    pylon,
    device('left', 'cheat_infinite_solid', 0, -2, slot(1, copper, 50, true)),
    device('right', 'cheat_infinite_solid', 2, -2, slot(1, iron, 50, true)),
    belt('leftbelt', 0, -1),
    belt('rightbelt', 2, -1),
  )
  const { end, frames } = await run(doc)
  assert.equal(slots(end).length, 6)
  assert.deepEqual(
    Object.fromEntries(
      slots(end)
        .filter((s) => s.count)
        .map((s) => [s.itemType, s.count]),
    ),
    { [copper]: 11, [iron]: 11 },
  )
  assert.ok(frames.every((f) => slots(f).every((s) => s.count >= 0 && s.count <= 50)))
})
test('Same item fills the first stack before crossing into the next', async () => {
  const r = await run(scene(box([[iron, 49]]), ...incoming, pylon))
  assert.deepEqual(
    slots(r.end).map((s) => s.count),
    [50, 10, 0, 0, 0, 0],
  )
  assert.ok(
    slots(r.end)
      .slice(0, 2)
      .every((s) => s.itemType === iron),
  )
  assert.ok(r.frames.every((f) => !slots(f)[1].count || slots(f)[0].count === 50))
})
test('300 units block the next item without losing it', async () => {
  const r = await run(scene(box(Array(6).fill([iron, 50])), ...incoming, pylon))
  assert.ok(r.frames.every((f) => count(f, 'box') === 300))
  assert.equal(r.end.totalTransfers, 1)
  assert.equal(count(r.end, 'belt'), 1)
  assert.equal(stock(r.end), 0)
})
test('A full box can dispatch and refill, all stacks stay within bounds', async () => {
  const r = await run(scene(box(Array(6).fill([iron, 50])), ...incoming, ...outgoing, pylon))
  assert.ok(r.frames.some((f) => count(f, 'box') < 300))
  assert.ok(r.frames.every((f) => slots(f).every((s) => s.count >= 0 && s.count <= 50)))
  assert.ok(stock(r.end) > 0)
  assert.ok(count(r.end, 'box') + stock(r.end) > 300)
})
test('A loader receives all mixed stacks including repeated item types', async () => {
  const r = await run(
    scene(
      box([
        [iron, 2],
        [copper, 3],
        [iron, 2],
      ]),
      ...outgoing,
      pylon,
    ),
  )
  assert.equal(count(r.end, 'box'), 0)
  assert.deepEqual([stock(r.end), stock(r.end, copper)], [4, 3])
  assert.equal(r.end.totalTransfers, 14)
})
test('Six occupied stacks reject a seventh item before total capacity is reached', async () => {
  const keys = [
    copper,
    'item_iron_powder',
    'item_iron_nugget',
    'item_quartz_sand',
    'item_carbon_mtl',
    'item_copper_nugget',
  ]
  const r = await run(scene(box(keys.map((k) => [k, 1])), ...incoming, pylon))
  assert.deepEqual(
    slots(r.end).map((s) => s.itemType),
    keys,
  )
  assert.equal(count(r.end, 'box'), 6)
  assert.equal(count(r.end, 'belt'), 1)
})
test('Powered submission deposits mixed contents, disabled submission does not', async () => {
  const items = [
    [iron, 4],
    [copper, 2],
  ]
  const on = await run(scene(box(items, true), pylon))
  const off = await run(scene(box(items), pylon))
  assert.equal(count(on.end, 'box'), 0)
  assert.deepEqual([stock(on.end), stock(on.end, copper)], [4, 2])
  assert.equal(stock(off.end), 0)
  assert.equal(count(off.end, 'box'), 6)
  assert.ok(on.frames.every((f) => stock(f) + stock(f, copper) + count(f, 'box') === 6))
})
test('Unpowered auto-submit holds stock, belts can still receive and dispatch to loader', async () => {
  const stopped = await run(scene(box([[iron, 4]], true)))
  assert.equal(stopped.end.devices.box.powerStatus, 'out-of-power-range')
  assert.equal(stock(stopped.end), 0)
  assert.equal(count(stopped.end, 'box'), 4)
  const receive = await run(scene(box(), ...incoming))
  assert.equal(count(receive.end, 'box'), 11)
  const ship = await run(scene(box([[iron, 4]]), ...outgoing))
  assert.equal(stock(ship.end), 4)
  assert.equal(count(ship.end, 'box'), 0)
  assert.equal(ship.end.totalTransfers, 8)
})
test('Restoring a disconnected box cannot create grid coverage or transfer its stock', async () => {
  const r = await run(scene(box([[iron, 4]], true)), 14, [
    { device: 'box', atMs: 1000, powered: false },
    { device: 'box', atMs: 2000, powered: true },
  ])
  for (const f of r.frames) {
    assert.equal(f.devices.box.powerStatus, 'out-of-power-range')
    assert.equal(f.totalPowerDemand, 0)
    assert.equal(stock(f), 0)
    assert.equal(count(f, 'box'), 4)
  }
})
test('Live power cut freezes submission and restores the remaining cycle', async () => {
  const r = await run(scene(box([[iron, 4]], true), pylon), 24, [
    { device: 'box', atMs: 4000, powered: false },
    { device: 'box', atMs: 13000, powered: true },
  ])
  const progress = (t) => at(r, t).devices.box.channelRecipes.warehouse_submit.progressSeconds
  assert.ok(r.start.totalPowerDemand > 0)
  for (const t of [3.75, 4, 4.25, 12.75, 13, 13.25]) {
    const f = at(r, t)
    const on = t < 4 || t >= 13
    assert.equal(f.devices.box.channelRecipes.warehouse_submit.isProgressing, on)
    assert.equal(f.totalPowerDemand, on ? r.start.totalPowerDemand : 0)
  }
  assert.equal(progress(4), progress(13))
  assert.ok(progress(4) > 0)
  assert.equal(progress(4), progress(12))
  assert.equal(at(r, 12).devices.box.powerStatus, 'out-of-power-range')
  assert.equal(at(r, 13).devices.box.powerStatus, 'in-power-range')
  assert.ok(progress(16) > progress(12))
  assert.equal(stock(at(r, 18)), 0)
  assert.equal(stock(at(r, 20)), 4)
})
test('Bound unloader draws finite stock exactly once, empty warehouse stays empty', async () => {
  const linked = (stocked) =>
    link(
      scene(
        box(stocked ? [[iron, 4]] : [], true),
        pylon,
        device('out', 'unloader_1', 8, 0),
        belt('line', 9, 1),
        device('dest', 'storager_1', 8, 2),
        device('p2', 'power_diffuser_1', 11, 1),
      ),
      'out',
      iron,
    )
  const r = await run(linked(true))
  assert.equal(count(r.end, 'dest'), 4)
  assert.equal(stock(r.end), 0)
  assert.equal(r.end.totalTransfers, 8)
  assert.equal((await run(linked(false))).end.totalTransfers, 0)
})
for (const [kind, item, other] of [
  ['liquid_storager_1', water, 'item_liquid_sewage'],
  ['gas_storager_1', gas, 'item_gas_xiranite'],
]) {
  test(kind + ' stores, transports and blocks incompatible items', async () => {
    const source = tank(item, 20, 0, kind)
    const stored = await run(scene(tank(item, 500, 0, kind)))
    assert.ok(stored.frames.every((f) => count(f, 'tank0') === 500))
    const r = await run(scene(source, pipe, tank(item, 0, 4, kind)))
    assert.equal(count(r.end, 'tank0'), 0)
    assert.equal(count(r.end, 'tank4'), 20)
    assert.equal(slots(r.end, 'tank4')[0].itemType, item)
    const blocked = await run(scene(source, pipe, tank(other, 10, 4, kind)))
    assert.equal(count(blocked.end, 'tank4'), 10)
    assert.equal(slots(blocked.end, 'tank4')[0].itemType, other)
    assert.equal(count(blocked.end, 'tank0') + count(blocked.end, 'pipe'), 20)
  })
}
test('Invalid phase and overflowing initial inventory reject with zero frames', async () => {
  for (const e of [
    box([[iron, 51]]),
    box([[water, 1]]),
    tank(water, 501),
    tank(gas),
    tank(water, 10, 0, 'gas_storager_1'),
  ]) {
    const r = await simulate(scene(e))
    assert.equal(r.header.verdict, 'Rejected', e.definitionId)
    assert.equal(r.frames.length, 0)
    assert.ok(r.header.issues.length)
  }
})

const gridScene = (stored, autoBackup, ...extra) => ({
  ...scene(box([[iron, 4]], true), pylon, ...extra),
  aicGrid: { enabled: true, stored, baseKw: 0, autoBackup },
})
test('A consumed battery powers 40 seconds, then stored energy drains before a stable outage', async () => {
  const gen = device('generator', 'power_sta_1', 0, 4, slot(0, 'item_proc_battery_1', 1))
  const r = await run(gridScene(5, false, gen), 1763)
  assert.equal(count(r.frames[1], 'generator'), 0)
  assert.equal(r.frames[1].grid.supply, 220)
  assert.equal(at(r, 40).grid.supply, 220)
  assert.equal(at(r, 40.25).grid.supply, 0)
  assert.equal(at(r, 40.25).grid.stored, 8603.75)
  assert.equal(at(r, 1760.75).grid.blackout, false)
  for (const f of r.frames.slice(1761 * 4)) {
    assert.equal(f.grid.stored, 0)
    assert.equal(f.grid.load, 5)
    assert.equal(f.devices.box.gridBlackout, true)
    assert.equal(f.devices.generator.powerStatus, 'no-power-needed')
    assert.equal(f.totalPowerDemand, 0)
  }
})
test('Online backup bridges depletion for 30 minutes, then locks out for 12 hours', async () => {
  const r = await run(gridScene(5, true), 1802)
  assert.equal(at(r, 1).grid.backupSeconds, 1800)
  assert.equal(at(r, 1800.75).grid.blackout, false)
  assert.equal(at(r, 1801).grid.rechargeSeconds, 43200)
  assert.equal(r.end.grid.blackout, true)
  assert.equal(r.end.grid.rechargeSeconds, 43199)
})
test('An outage freezes real submissions. Fuel can restart the grid without bypassing a scheduled cut', async () => {
  const cold = await run(gridScene(5, false), 14)
  assert.equal(stock(cold.end), 0)
  assert.equal(count(cold.end, 'box'), 4)
  assert.equal(cold.end.devices.box.channelRecipes.warehouse_submit.isProgressing, false)
  const gen = device('generator', 'power_sta_1', 0, 4, slot(0, 'item_originium_ore', 1))
  const hot = await run(gridScene(0, false, gen), 16, [
    { device: 'box', atMs: 1000, powered: false },
    { device: 'box', atMs: 3000, powered: true },
  ])
  assert.equal(hot.start.grid.blackout, true)
  assert.equal(hot.frames[1].grid.supply, 50)
  assert.equal(hot.frames[1].grid.blackout, false)
  assert.equal(at(hot, 1).devices.box.scheduledPowerCut, true)
  assert.equal(at(hot, 3).devices.box.powerStatus, 'in-power-range')
  assert.equal(stock(hot.end), 4)
})
