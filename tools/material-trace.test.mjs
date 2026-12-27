import assert from 'node:assert/strict'
import { test } from 'node:test'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { shoudun } from '../frontend/src/pages/workbench/shoudun.ts'
import { catalogSchema } from '../frontend/src/api/model.ts'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
import { Meter, normalizeRunSummary } from '../frontend/src/apis/simulation/analysis.ts'
import { MaterialMeter, materialTrace, faultMaterials } from '../frontend/src/apis/simulation/materialTrace.ts'

const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const original = globalThis.fetch
globalThis.fetch = (path, opts) => original(url + path, opts)
const c = catalogSchema.parse(await (await fetch('/api/getdensecatalog')).json())
c.defs = Object.fromEntries(c.definitions.map(d => [d.id, d]))

async function replay(doc) {
  const request = new ReplayIndustrialMessage(doc, 20, 99, false, c)
  let meter
  const transfers = []
  for await (const r of request.records()) {
    if (r.type === 'prepared') meter = new Meter(doc, c, r.links, r.rate)
    if (r.frame) {
      meter.push(r.frame)
      for (const t of r.frame.transfers) transfers.push({ ...t, tick: r.frame.tickNumber })
    }
  }
  const s = normalizeRunSummary(JSON.parse(JSON.stringify(meter.summary)))
  assert.equal(s.materialFlows.truncated, false)
  assert.equal(s.materialFlows.edges.reduce((n, e) => n + e.moves, 0), transfers.length)
  for (const edge of s.materialFlows.edges) {
    const matches = transfers.filter(t => t.sourceSlotId === edge.sourceSlotId && t.targetSlotId === edge.targetSlotId &&
      t.edgeId === edge.edgeId && t.itemType === edge.itemId)
    assert.equal(edge.amount, matches.reduce((n, t) => n + t.amount, 0))
    assert.equal(edge.firstTick, matches[0].tick)
    assert.equal(edge.lastTick, matches.at(-1).tick)
  }
  return s
}

test('Recorded ore follows its own line to a resolved recipe, independently of startup shortage', async () => {
  const s = await replay(example())
  const fault = s.machines.furnace0.faults.starved
  assert.equal(fault.tick, 1)
  assert.deepEqual(fault.materials, [{
    basis: 'required', itemId: 'item_iron_ore', required: 1, available: 0,
    channelId: 'default', slotIds: ['item_input_buffer/input_item_slot_1'],
  }])
  const trace = materialTrace(s, 'item_iron_ore', 'furnace0', 'upstream')
  assert.equal(trace.edges[0].firstTick, 25)
  assert.deepEqual(trace.edges.map(e => e.from), ['belt0-3', 'belt0-2', 'belt0-1', 'feed0'])
  assert.equal(materialTrace(s, 'item_iron_ore', 'furnace0', 'downstream').edges.length, 0)
  const capped = materialTrace(s, 'item_iron_ore', 'furnace0', 'upstream', 2)
  assert.equal(capped.truncated, true)
  assert.equal(capped.edges.length, 2)
})

test('Blocked filling separates pending output, output occupant and unrelated input stock', async () => {
  const s = await replay(shoudun('full'))
  const fault = s.machines.fill.faults.blocked
  assert.equal(fault.tick, 57)
  assert.deepEqual(fault.materials.map(x => [x.basis, x.itemId, ...x.slotIds]), [
    ['waiting-output', 'item_iron_bottle_filled_liquid_xiranite_lowpoly', 'item_output_buffer/output_slot_1'],
    ['occupant', 'item_glass_bottle_filled_liquid_copper', 'item_output_buffer/output_slot_1'],
  ])
  assert.equal(s.events.find(ev => ev.kind === 'block-start' && ev.entityId === 'fill').itemId, fault.materials[0].itemId)
  assert.ok(s.machines.fill.faults.starved.materials.every(m => m.basis === 'candidate'))
  assert.equal(materialTrace(s, fault.materials[0].itemId, 'fill').edges.length, 0)
})

test('Only unreserved stock from the selected ingredient group is available', () => {
  const def = { id: 'm', recipeChannels: [{ id: 'ch', ingredientStorageGroupIds: ['input'] }] }
  const entity = { config: { channelRecipes: { ch: 'r' } } }
  const slot = { slotId: 'a', itemType: 'iron', count: 4, reserved: 3 }
  const snapshot = { channelRecipes: {}, slotItems: [
    { ...slot, storageGroupId: 'input' }, { ...slot, storageGroupId: 'output', count: 100 },
  ] }
  const catalog = { recipeDefinitions: [{ machineId: 'm', id: 'r', inputs: [{ itemId: 'iron', amount: 2 }] }] }
  const [m] = faultMaterials(def, entity, snapshot, catalog, 'starved', ['iron'])
  assert.equal(m.available, 1)
  assert.deepEqual(m.slotIds, ['input/a'])
})

test('Physical slots, transfer order and direction bound each search, including mixed items and loops', () => {
  const meter = new MaterialMeter(7)
  function push(from, to, tick, slot = 'a', itemType = 'ore') {
    meter.push({
      sourceSlotId: 'device:' + from + '/node:g/slot:' + slot,
      targetSlotId: 'device:' + to + '/node:g/slot:' + slot,
      itemType, amount: 2,
    }, tick, from)
  }
  push('past', 'belt', 1)
  push('other-slot', 'belt', 2, 'b')
  push('other-item', 'belt', 3, 'a', 'coal')
  push('belt', 'mill', 4)
  push('belt', 'sibling', 4)
  push('late', 'belt', 6)
  push('mill', 'past', 7)
  const s = { materialFlows: meter.data, segments: [{ cells: ['belt', 'past'] }] }
  const upstream = () => materialTrace(s, 'ore', 'mill', 'upstream')
  assert.deepEqual(upstream().edges.map(e => e.from), ['belt', 'past'])
  assert.equal(upstream().truncated, false)
  push('over-budget', 'belt', 8)
  push('past', 'belt', 9)
  assert.equal(upstream().truncated, true)
  assert.deepEqual(upstream().edges.map(e => e.from), ['belt', 'past'])
  assert.equal(upstream().edges[1].amount, 4)
  assert.equal(materialTrace(normalizeRunSummary({}), 'ore').available, false)
})
