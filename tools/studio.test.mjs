import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { catalogSchema } from '../frontend/src/api/model.ts'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { inspectSelection } from '../frontend/src/pages/workbench/debug.ts'
import { combine, demonstration } from '../frontend/src/pages/workbench/cases.ts'
import { scene, iron, box, link, device, pylon, simulate } from './storage-scenes.mjs'
const c = catalogSchema.parse(
  JSON.parse(readFileSync('backend/src/main/resources/dense-static-catalog.json', 'utf8')),
)
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))
test('First furnace isolated with ingress, sink, power and real dense throughput', async () => {
  const doc = example()
  const before = JSON.stringify(doc)
  const info = inspectSelection(c, doc, ['furnace0'])
  assert.equal(info.crossings.length, 2)
  assert.equal(info.crossings.find((p) => p.input).item, iron)
  assert.ok(info.supplies)
  const r = await simulate(info.isolated, 12)
  assert.equal(r.header.verdict, 'Accepted', JSON.stringify(r.header.issues))
  assert.ok(r.end.totalTransfers > 0, JSON.stringify(r.end.devices.furnace0))
  assert.ok(r.end.devices.furnace0.channelRecipes.default)
  assert.equal(JSON.stringify(doc), before)
})
test('Two distinct bases with duplicate local IDs share a finite warehouse in one dense replay', async () => {
  const supply = scene(box([[iron, 4]], true), pylon)
  const consumer = link(
    scene(
      device('out', 'unloader_1', 0, 0),
      device('line', 'belt_straight_1x1', 1, 1, {}, 90),
      device('box', 'storager_1', 0, 2),
      pylon,
    ),
    'out',
    iron,
  )
  const doc = combine(c, [supply, consumer])
  const r = await simulate(doc, 24)
  assert.equal(r.header.verdict, 'Accepted', JSON.stringify(r.header.issues))
  const to = doc.aicAreas[1].ids[2]
  assert.equal(r.end.devices[to].slotItems[0].count, 4)
  assert.equal(r.end.warehouseStats.items[iron]?.warehouseCount ?? 0, 0)
})
test('All thirteen preset copies convert and emit dense frames', async () => {
  const root = (process.env.AIC_URL ?? 'http://127.0.0.1:18790') + '/api/'
  const cases = await (await fetch(root + 'getpresets')).json()
  const list = [...cases.modularLines, ...cases.techLab]
  assert.equal(list.length, 13)
  for (const entry of list) {
    const { blueprint, error } = await (
      await fetch(root + 'importlayout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry.layout),
      })
    ).json()
    assert.ok(blueprint, error)
    const doc = demonstration(c, blueprint, entry)
    const changes = entry.options.changes.filter((t) => t.atMs <= 12000)
    const r = await simulate(doc, 12, changes)
    assert.equal(r.header.verdict, 'Accepted', entry.title + JSON.stringify(r.header.issues))
    assert.equal(r.end.tickNumber, 48)
    console.log(entry.title, r.end.totalTransfers)
    assert.ok(r.end.totalTransfers > 0, entry.title + ' 未发生运输')
  }
})
