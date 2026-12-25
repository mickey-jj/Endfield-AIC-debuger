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
async function measure(doc, seconds) {
  const m = new ReplayIndustrialMessage(doc, seconds, 17, false, c)
  let meter,
    last,
    total = 0
  for await (const r of m.records(undefined, true)) {
    if (r.type === 'prepared') meter = new Meter(doc, c, r.links, r.rate)
    else if (r.type === 'complete') assert.equal(total, r.transfers)
    else {
      assert.notEqual(r.type, 'rejected')
      last = { ...r.frame, devices: { ...last?.devices, ...r.frame.devices } }
      assert.ok(last.commits)
      total += last.transfers.length
      meter.push(last)
    }
  }
  return { s: meter.summary, last }
}
test('Single-tick loss retained across >1200 ticks, real output and line load', async () => {
  const d = example()
  Object.assign(d.entities.furnace0.config, { aicPowerOffAt: 31.25, aicRestoreAt: 31.5 })
  const { s } = await measure(d, 305)
  const f = s.machines.furnace0
  assert.equal(s.ticks, 1220)
  assert.equal(f.faults.power.tick, 125)
  assert.equal(f.power, 1)
  assert.ok(f.produced.item_iron_nugget > 0)
  assert.ok(f.active > 0 && f.starved > 0)
  assert.ok(f.faults.starved.path.includes('belt0-3'))
  assert.equal(s.machines['belt0-1'].capacity, 30)
  assert.ok(s.machines['belt0-1'].transport > 100)
  assert.ok(s.energy > 0)
  console.log('furnace', f.produced.item_iron_nugget, 'belt', s.machines['belt0-1'].transport)
})
test('Real blocked output with downstream trace and real mixed fills', async () => {
  const full = await measure(shoudun('full'), 120)
  assert.equal(full.s.machines.fill.blocked, 424)
  assert.ok(full.s.machines.fill.faults.blocked.path.includes('out'))
  const normal = await measure(shoudun(), 120)
  assert.equal(Object.keys(normal.s.machines.fill.produced).length, 27)
  assert.equal(normal.s.machines.in1.capacity, 120)
  for (const [id, n] of Object.entries(normal.s.machines.fill.produced))
    assert.ok(n >= normal.last.warehouseStats.items[id].warehouseCount)
})
test('Forecast distinguishes direction, no cap, infinite and short windows', () => {
  const w = { start: 20, count: 5, cap: 100, infinite: false }
  assert.equal(forecast(w, 60).eta, 20)
  assert.equal(forecast({ ...w, count: 60 }, 60).eta, 60)
  assert.equal(forecast({ ...w, count: 60, cap: undefined }, 60).eta, undefined)
  assert.equal(forecast(w, 59).net, undefined)
  assert.equal(forecast({ ...w, infinite: true }, 60).net, undefined)
  assert.equal(forecast({ ...w, count: 20 }, 60).net, 0)
})
