import { test } from 'node:test'
import assert from 'node:assert/strict'
import { device, scene, simulate, link, iron, slot } from './storage-scenes.mjs'
import { put } from '../frontend/src/pages/workbench/geometry.ts'
import { diagnose } from '../frontend/src/pages/workbench/bases.ts'
import { catalogSchema } from '../frontend/src/api/model.ts'
const url = (process.env.AIC_URL ?? 'http://127.0.0.1:18790') + '/api/'
const c = catalogSchema.parse(await (await fetch(url + 'getdensecatalog')).json())
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))
c.names = {}
const config = { channelRecipes: { default: 'r_gas_collector_inert_basic' } }
const rig = scene(
  device('v', 'aic_gas_vent', -2, 7, { itemId: 'item_gas_xiranite', ratePerMin: 20 }),
  device('pump', 'gas_pump_1', -3, 6, config),
  device('line', 'pipe_straight_1x1', 0, 7),
  device('tank', 'gas_storager_1', 1, 6),
  device('core', 'sp_hub_1', 10, 10),
)
const call = async (name, body) =>
  fetch(url + name, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
async function run(blueprint, seconds = 9) {
  const res = await call('replayindustrial', { revision: 8, blueprint, seconds, strictBase: true })
  return (await res.text())
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
}
async function illegal(d) {
  assert.ok(diagnose(c, d, true).length > 0)
  const [r] = await run(d, 1)
  assert.equal(r.type, 'rejected')
}
test('No manual gas without a vent, both strict bases and isolated simulation', async () => {
  for (const baseId of ['wuling_heart_repair_station', 'valley4_refugee_shelter']) {
    const d = { ...scene(device('pump', 'gas_pump_1', 6, 6, config), rig.entities.core), baseId }
    await illegal(d)
    const r = await simulate(d, 9)
    assert.equal(r.end.devices.pump.slotItems[0].count, 0)
    const report = await (
      await call('simulateindustrial', { revision: 1, blueprint: d, seconds: 1, strictBase: true })
    ).json()
    assert.match(report.message, /不允许放置/)
  }
  await illegal(put(rig, [], ['v']))
  await illegal({ ...rig, baseId: 'valley4_refugee_shelter' })
  await illegal(put(rig, [device('v', 'aic_gas_vent', -2, 7, { itemId: 'item_liquid_water' })]))
  await illegal(put(rig, [device('pump', 'gas_pump_1', -2, 6, config)]))
  await illegal(put(rig, [device('pump', 'gas_pump_1', -13, 6, config)]))
  await illegal(
    put(rig, [
      device('v2', 'aic_gas_vent', -2, 10, { itemId: 'item_gas_inert' }),
      device('p2', 'gas_pump_1', -3, 9),
    ]),
  )
  await illegal(put(rig, [device('v2', 'aic_gas_vent', -1, 7, { itemId: 'item_gas_inert' })]))
  await illegal(put(rig, [device('box', 'storager_1', -3, 30)]))
})
test('Real pump to pipe to tank for both gases, per-pump override, fractional period, zero', async () => {
  for (const itemId of ['item_gas_inert', 'item_gas_xiranite'])
    for (const rate of [0, 20, 37]) {
      const doc = put(rig, [
        device('v', 'aic_gas_vent', -2, 7, { itemId, ratePerMin: rate === 20 ? 20 : 80 }),
        device('pump', 'gas_pump_1', -3, 6, { ...config, supplyRatePerMin: rate === 20 ? undefined : rate }),
      ])
      assert.deepEqual(diagnose(c, doc, true), [])
      const normalized = await (
        await call('normalizeindustrialblueprint', { revision: 1, blueprint: doc })
      ).json()
      assert.equal(normalized.blueprint.entities.v.config.itemId, itemId)
      const records = await run(normalized.blueprint, 12)
      assert.equal(records[0].verdict, 'Accepted', JSON.stringify(records[0]))
      const frame = records.at(-2).frame
      const slots = Object.values(frame.devices)
        .flatMap((d) => d.slotItems)
        .filter((s) => s.count && s.viewRole !== 'output-view')
      assert.ok(slots.every((s) => s.itemType === itemId))
      assert.equal(
        slots.reduce((n, s) => n + s.count, 0),
        Math.floor((12 * rate) / 60),
      )
      assert.equal(frame.devices.tank.slotItems[0].count > 0, rate > 0)
      assert.equal(frame.totalTransfers > 0, rate > 0)
    }
})

test('Imported Godot vent retains mirrored position, species and per-pump override', async () => {
  const legacy = {
    schema: 1,
    ruleVersion: '1',
    name: '旧版气矿',
    width: 36,
    height: 36,
    devices: [
      {
        id: 'p',
        definition: 'gas_pump_1',
        at: { x: -3, y: 6 },
        rotation: 0,
        enabled: true,
        recipeIds: [],
        inputStock: {},
        outputStock: {},
        powerOff: false,
        activationRequired: false,
        autoClear: false,
        portItems: {},
        supplyRatePerMin: 20,
      },
    ],
    routes: [],
    warehouses: {},
    resourceNodes: [
      {
        kind: 'GasVent',
        id: 'v',
        itemId: 'item_gas_xiranite',
        at: { x: -2, y: 7 },
        ratePerMin: 37,
        label: '气矿',
      },
    ],
  }
  const { blueprint, warnings } = await (await call('importlayout', legacy)).json()
  assert.deepEqual(warnings, [])
  assert.equal(blueprint.entities.p.config.supplyRatePerMin, 20)
  assert.deepEqual(blueprint.entities.v.position, { x: -2, y: 28 })
  assert.equal(blueprint.entities.v.config.ratePerMin, 37)
  const r = await simulate(blueprint, 9)
  assert.equal(r.end.devices.p.slotItems[0].itemType, 'item_gas_xiranite')
  assert.equal(r.end.devices.p.slotItems[0].count, 3)
})
test('Unloader rear accepts one edge cell on source, not a corner or its front', async () => {
  const line = (x, rotation = 0) =>
    scene(
      rig.entities.core,
      device('source', 'log_hongs_bus_source', 2, 2),
      device('out', 'unloader_1', x, 6, {}, rotation),
    )
  const ok = line(5)
  assert.deepEqual(diagnose(c, ok, true), [])
  const [r] = await run(ok, 1)
  assert.equal(r.verdict, 'Accepted', JSON.stringify(r))
  const supply = link(
    scene(
      rig.entities.core,
      ok.entities.source,
      device('out', 'unloader_1', 5, 6, slot(0, iron, 0)),
      device('belt', 'belt_straight_1x1', 6, 7, {}, 90),
      device('box', 'storager_1', 5, 8),
    ),
    'out',
    iron,
  )
  supply.aicWarehouse = { stock: { [iron]: 3 }, rates: {} }
  const result = await run(supply, 20)
  assert.equal(result.at(-1).transfers, 6)
  assert.equal(result.at(-2).frame.devices.box.slotItems[0].count, 3)
  assert.equal(result[1].frame.warehouseStats.items[iron].warehouseCount, 3)
  assert.equal(result.at(-2).frame.warehouseStats.items[iron]?.warehouseCount ?? 0, 0)
  await illegal(line(6))
  await illegal(line(5, 180))
})
test('Stock and mining use bounded warehouse storage, including zero and fractional intervals', async () => {
  const id = 'item_iron_ore'
  const sample = async (n, rate) =>
    simulate({ ...scene(rig.entities.core), aicWarehouse: { stock: { [id]: n }, rates: { [id]: rate } } }, 6)
  const r = await sample(13, 30)
  const count = (f) => f.warehouseStats.items[id]?.warehouseCount ?? 0
  assert.equal(count(r.start), 13)
  assert.equal(count(r.frames[7]), 13)
  assert.equal(count(r.frames[8]), 14)
  assert.equal(count(r.end), 16)
  assert.equal(count((await sample(89999, 60)).end), 90000)
  assert.equal(count((await sample(0, 0)).end), 0)
  assert.equal((await sample(90001, 0)).header.type, 'rejected')
  assert.equal((await sample(0, -1)).header.type, 'rejected')
})
