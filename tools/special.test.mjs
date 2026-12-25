import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { device, scene, slot } from './storage-scenes.mjs'
import { darkLink, selectable, panels, worldRange } from '../frontend/src/pages/workbench/special.ts'
import { rect, ports } from '../frontend/src/pages/workbench/geometry.ts'
import { capabilities } from '../frontend/src/pages/workbench/capabilities.ts'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
import { catalogSchema } from '../frontend/src/api/model.ts'
const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const original = globalThis.fetch
globalThis.fetch = (path, opts) => original(url + path, opts)
const c = catalogSchema.parse(await (await fetch('/api/getdensecatalog')).json())
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))
test('All definitions, inspector families, rotations, slot bindings and meter exclusions', () => {
  assert.equal(c.definitions.length, 105)
  assert.equal(selectable(c, c.defs.filling_pd_mc_1).length, 10)
  assert.equal(selectable(c, c.defs.filling_pd_mc_1_liquid).length, 75)
  assert.equal(selectable(c, c.defs.magic_balancer_1).length, 3)
  const kinds = new Set()
  for (const def of c.definitions) {
    const cap = capabilities(def),
      list = selectable(c, def)
    for (const p of def.inspectors) kinds.add(p.type)
    if (!cap.producer) assert.equal(list.length, 0)
    assert.ok(!list.some((r) => r.tags?.includes(c.consumptionRecipeTag)))
    for (const rotation of [0, 90, 180, 270]) {
      const e = device('t', def.id, -2, 2, {}, rotation)
      const r = rect(c, e)
      for (const p of ports(c, e)) {
        assert.ok(p.cell.x >= r.x && p.cell.x < r.x + r.w && p.cell.y >= r.y && p.cell.y < r.y + r.h, def.id)
        assert.ok(
          p.stores.every((g) => def.storageSlotGroups.some((s) => s.id === g)),
          def.id,
        )
      }
      for (const range of def.ranges) {
        const area = worldRange(def, e, range)
        assert.equal(area.width * area.height, range.localRect.width * range.localRect.height)
      }
    }
  }
  assert.deepEqual(kinds, new Set(Object.keys(panels)))
})
test('Routes use the same tick for dark pipe, counters, purifier, priorities and crops', async () => {
  const d = scene(
    device('a', 'udpipe_loader_1', 0, 0, slot(0, 'item_liquid_water', 6)),
    device('b', 'udpipe_unloader_1', 4, 0),
    device('w', 'wonder_supply_port_1', 10, 0, {
      'portGroups[0].ports[2].admissionRule': { itemId: null, limit: 7, perMinuteLimit: 4 },
    }),
    device('p', 'water_purifier_node_1', 30, 0, {
      waterPurifierOutputMode: 'manual-rate',
      waterPurifierManualOutputPerMinute: 60,
    }),
    device('real', 'water_purifier_node_1', 70, 0, slot(3, 'item_liquid_sewage', 60)),
    device('s', 'soil_grass_1', 110, 0),
    device('t', 'transmuter_2_gastrans', 120, 0),
    device('tank', 'gas_storager_1', 140, 0),
  )
  const port = ports(c, d.entities.tank)[0],
    key = port.group.id + ':' + port.port.id
  d.entities.tank.config = { customPortPriorityGroups: true, portPriorityGroups: { [key]: 2 } }
  d.slotLinks = darkLink(c, [], d.entities.b, d.entities.a)
  const r = await new ReplayIndustrialMessage(d, 12, 1, false, c).send()
  assert.notEqual(r.verdict, 'Rejected')
  assert.equal(r.priorities.tank[key], 2)
  const last = r.frames.at(-1).devices
  assert.equal(last.a.slotItems[0].count, 0)
  assert.equal(last.b.slotItems[0].count, 6)
  assert.equal(last.w.admissionCounters['item_input:in_n_2'].perMinuteLimit, 4)
  assert.equal(last.w.admissionCounters['item_input:in_n_2'].limit, 7)
  assert.equal(last.s.deviceState.stateId, 'watering-1')
  assert.equal(last.t.powerStatus, 'out-of-power-range')
  assert.equal(last.real.slotItems.at(-1).count, 2)
  assert.equal(last.p.slotItems.at(-1).count, 12)
  assert.equal(r.frames.flatMap((f) => f.commits).filter((m) => m.id === 'p').length, 12)
  d.slotLinks = darkLink(c, d.slotLinks, d.entities.b)
  d.entities.p.config.waterPurifierManualOutputPerMinute = 0
  const changed = await new ReplayIndustrialMessage(d, 12, 2, false, c).send()
  assert.equal(changed.frames.at(-1).devices.b.slotItems[0].count, 0)
  assert.equal(changed.frames.at(-1).devices.p.slotItems.at(-1).count, 0)
})
test('Reconstituted large replay equals non-interned frames, including every transfer and slot', async () => {
  const entry = JSON.parse(readFileSync('dist/manifest.json')).library[0]
  const d = JSON.parse(readFileSync('dist/' + entry.url))
  const msg = new ReplayIndustrialMessage(d, 8, 3, false, c)
  const full = await msg.send()
  let devices = {},
    i = 0
  for await (const r of msg.records(undefined, true)) {
    if (!r.frame) continue
    devices = { ...devices, ...r.frame.devices }
    assert.deepEqual({ ...r.frame, devices }, full.frames[i++])
  }
  assert.equal(i, 33)
})
