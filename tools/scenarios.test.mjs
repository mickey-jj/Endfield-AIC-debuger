import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalogSchema } from '../frontend/src/api/model.ts'
import { Meter } from '../frontend/src/apis/simulation/analysis.ts'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
import { scenarioOptions, runScenario, runScenarios } from '../frontend/src/apis/simulation/scenarios.ts'
import { shoudun } from '../frontend/src/pages/workbench/shoudun.ts'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { link, iron } from './storage-scenes.mjs'

const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const nativeFetch = globalThis.fetch
const requests = []
globalThis.fetch = (path, options) => {
  if (path === '/api/replayindustrial') requests.push(JSON.parse(options.body))
  return nativeFetch(url + path, options)
}
const c = catalogSchema.parse(await (await fetch('/api/getdensecatalog')).json())
c.defs = Object.fromEntries(c.definitions.map(d => [d.id, d]))

async function request(doc, seconds = 30) {
  const replay = new ReplayIndustrialMessage(doc, seconds, 99, false, c)
  let meter, devices = {}
  for await (const r of replay.records(undefined, true)) {
    assert.notEqual(r.type, 'rejected')
    if (r.type === 'prepared') meter = new Meter(doc, c, r.links, r.rate)
    else if (r.type === 'delta' || r.type === 'frame') {
      devices = r.type === 'delta' ? { ...devices, ...r.frame.devices } : r.frame.devices
      meter.push({ ...r.frame, devices })
    }
  }
  requests.length = 0
  return { c, doc, baseline: meter.summary, strictBase: false, itemId: 'item_iron_nugget', signal: new AbortController().signal }
}

test('Full Shoudun box clears blockage in a throwaway submit-only copy', async () => {
  const doc = shoudun('full')
  const req = await request(doc, 120)
  const orig = structuredClone(doc)
  const option = scenarioOptions(doc, req.baseline).find(o => o.entityId === 'store')
  assert.equal(option.kind, 'submit')
  const itemId = Object.keys(req.baseline.produced)[0]
  const { before, after } = await runScenario({ ...req, itemId, optionId: option.id })
  assert.deepEqual(doc, orig)
  assert.deepEqual(requests[0].blueprint, orig)
  const expected = structuredClone(orig)
  expected.entities.store.config.channelRecipes = { warehouse_submit: 'r_warehouse_submit' }
  assert.deepEqual(requests[1].blueprint, expected)
  assert.equal(before.machines.fill.blockedSeconds, 106)
  assert.equal(after.machines.fill.blockedSeconds, 0)
  assert.equal(Object.keys(after.outputs).length, 27)
  assert.equal(after.perMinute, after.outputs[itemId] / 2)
  assert.ok(after.transfers > before.transfers && after.produced > before.produced)
  console.log({ itemId, before: before.produced, after: after.produced, transfers: after.transfers })
})

test('Batch reuses one verified original, keeps power changes on untouched devices, never chains B copies', async () => {
  const doc = example()
  Object.assign(doc.entities.furnace0.config, { aicPowerOffAt: 1, aicRestoreAt: 22 })
  doc.entities.furnace1.config.aicSchedule = [{ atMs: 2000, powered: false }, { atMs: 20000, powered: true }]
  const req = await request(doc)
  const options = scenarioOptions(doc, req.baseline).filter(o => o.kind === 'power').map(o => o.id)
  assert.equal(options.length, 2)
  const seen = []
  const { before, variants } = await runScenarios({ ...req, optionIds: [...options, options[0]], onOption: id => seen.push(id) })
  assert.deepEqual(seen, options)
  assert.deepEqual(requests.map(r => r.revision), [1, 2, 3])
  assert.deepEqual(requests.map(r => r.powerChanges.map(x => x.device)), [
    ['furnace0', 'furnace0', 'furnace1', 'furnace1'], ['furnace1', 'furnace1'], ['furnace0', 'furnace0'],
  ])
  assert.deepEqual(variants.map(r => r.after.powerLossSeconds), [18, 21])
  assert.ok(variants[0].after.produced > before.produced)
  assert.equal(variants[1].after.produced, before.produced)
  assert.ok(variants[0].after.energyKwh > before.energyKwh)
})

test('Only linked finite warehouse material replenished', async () => {
  const doc = link(example(), 'feed0', iron)
  doc.aicWarehouse = { stock: { [iron]: 2 }, rates: {} }
  Object.assign(doc.entities.feed0.config, {
    'storageSlotGroups[0].slots[0].initialCount': 0,
    'storageSlotGroups[0].slots[0].ignoreStock': false,
  })
  const req = await request(doc)
  const option = scenarioOptions(doc, req.baseline).find(o => o.kind === 'stock' && o.itemId === iron)
  assert.equal(option.count, 90000)
  const { before, after } = await runScenario({ ...req, optionId: option.id })
  assert.equal(before.produced, 2)
  assert.ok(after.produced > before.produced)
  assert.equal(doc.aicWarehouse.stock[iron], 2)
})

test('Mismatch, aborted work, stale option and rejected simulation never publish gains', async () => {
  const req = await request(example(), 5)
  const optionId = scenarioOptions(req.doc, req.baseline)[0].id
  await assert.rejects(runScenario({ ...req, optionId: 'deleted' }), /不支持/)
  await assert.rejects(runScenario({ ...req, optionId, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(requests.length, 0)
  await assert.rejects(runScenario({ ...req, optionId, strictBase: true }))
  assert.equal(requests.length, 1)
  assert.equal(requests[0].strictBase, true)
  const abort = new AbortController()
  await assert.rejects(runScenario({ ...req, optionId, signal: abort.signal,
    onProgress: (phase, fraction) => { if (phase === 'A' && fraction > 0) abort.abort() },
  }), { name: 'AbortError' })
  req.baseline.machines.furnace1.active++
  await assert.rejects(runScenario({ ...req, optionId }), /不一致/)
  assert.equal(requests.length, 3)
})
