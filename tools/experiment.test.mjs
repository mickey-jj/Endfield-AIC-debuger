import { test } from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { shoudun } from '../frontend/src/pages/workbench/shoudun.ts'
import { Meter, forecast } from '../frontend/src/apis/simulation/analysis.ts'
import { catalogSchema } from '../frontend/src/api/model.ts'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const original = globalThis.fetch
globalThis.fetch = (path, opts) => original(url + path, opts)
const c = catalogSchema.parse(await (await fetch('/api/getdensecatalog')).json())
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))

import { compose, compare, totals, boundary } from '../frontend/src/pages/workbench/experiment.ts'
import { inspectSelection } from '../frontend/src/pages/workbench/debug.ts'
import { subgraph, put } from '../frontend/src/pages/workbench/geometry.ts'
import { scene, device } from './storage-scenes.mjs'
async function run(d, n = 70) {
  const r = await new ReplayIndustrialMessage(d, n, 2, false, c).send()
  assert.notEqual(r.verdict, 'Rejected')
  const m = new Meter(d, c, r.links, r.rate)
  for (const f of r.frames) m.push(f)
  return { ...r, summary: m.summary, latest: r.frames.at(-1) }
}
const signal = new AbortController().signal
test('Reference boundary includes exact outside power, transfers and backpressure; child does not mutate parent', async () => {
  const original = example()
  Object.assign(original.entities.furnace0.config, { aicPowerOffAt: 10.25, aicRestoreAt: 10.5 })
  const copy = structuredClone(original)
  const members = ['furnace0']
  const part = subgraph(original, members)
  const reference = await run(original)
  const trial = { members, reference, original, strict: false }
  const same = compose(c, trial, part)
  assert.deepEqual(same, original)
  const replay = await run(same)
  const diff = await compare(c, trial, part, replay, signal)
  assert.equal(diff.changes, 0)
  assert.equal(diff.A.off, 1)
  assert.ok(diff.A.input.item_iron_ore > 10 && diff.A.output.item_iron_nugget > 10)
  const sample = boundary(c, original, reference, members)
  assert.equal(sample(reference.frames[41]).off[0], 'furnace0')
  assert.equal(sample(reference.frames[diff.A.first]).moves[0].n, 1)
  const variant = put(part, [{ ...part.entities.furnace0, rotation: 0 }])
  const modified = await run(compose(c, trial, variant))
  const delta = await compare(c, trial, variant, modified, signal)
  assert.ok(delta.changes > 0 && delta.B.events === 0)
  assert.ok(totals(reference, members).utilisation > totals(modified, members).utilisation)
  assert.deepEqual(copy, original)
  assert.throws(() => compose(c, trial, put(part, [{ ...part.entities.furnace0, config: {} }])), /初始/)
  const backup = shoudun('full')
  const before = await run(backup, 35)
  const adj = before.links.filter(([a, b]) => a === 'fill').map(([a, b]) => b)
  assert.ok(adj.length)
  const observe = boundary(c, backup, before, adj)
  assert.ok(before.frames.map(observe).some((v) => v.waiting.includes('fill')))
  console.log('events', diff.A, 'first change', delta.first)
})
test('Synthetic feeds at 0, 3, 120 have different real deliveries; selection retains covered vent', async () => {
  const actual = []
  for (const rate of [0, 3, 120]) {
    const { isolated } = inspectSelection(c, example(), ['furnace0'], rate)
    const r = await run(isolated)
    actual.push(
      r.frames.flatMap((f) => f.transfers).filter((t) => t.targetSlotId.includes('device:furnace0/')).length,
    )
  }
  console.log('deliveries', actual)
  assert.equal(actual[0], 0)
  assert.ok(actual[1] > 0 && actual[2] > actual[1])
  const d = scene(
    device('v', 'aic_gas_vent', -2, 7, { itemId: 'item_gas_inert', ratePerMin: 20 }),
    device('p', 'gas_pump_1', -3, 6),
  )
  const r = await run(inspectSelection(c, d, ['p']).isolated, 9)
  assert.equal(r.latest.devices.p.slotItems[0].count, 3)
})

test('Selected warehouse links retain original order without duplicating external bindings', () => {
  const original = example()
  original.slotLinks = [0, 1].map((i) => ({
    id: 'warehouse' + i,
    linkType: 'share-all',
    source: { entityId: 'feed' + i, storageSlotGroupId: 'unloader_buffer', slotId: 'slot_1' },
    target: {
      entityId: 'warehouse',
      storageSlotGroupId: 'warehouse',
      slotId: i ? 'item_quartz_sand' : 'item_iron_ore',
    },
  }))
  for (const members of [['feed0'], ['feed1'], original.entityOrder]) {
    const part = subgraph(original, members)
    assert.deepEqual(compose(c, { members, original }, part), original)
  }
})
