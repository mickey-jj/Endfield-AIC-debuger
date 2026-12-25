import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { shoudun, bottles, liquids } from '../frontend/src/pages/workbench/shoudun.ts'
import './build-reference.mjs'
const { runBlueprintSimulation, createRegistryContract } = await import('../.local/reference.mjs')
const registry = createRegistryContract()
const expected = bottles.flatMap((b) =>
  liquids.map((l) => 'item_' + b + '_filled_' + (l === 'water' ? l : 'liquid_' + l)),
)
const endpoint = (process.env.AIC_URL ?? 'http://127.0.0.1:18790') + '/api/replayindustrial'
for (const mode of ['normal', 'full', 'drain']) {
  const blueprint = shoudun(mode),
    seconds = 120,
    frames = []
  await runBlueprintSimulation({
    registry,
    blueprint: structuredClone(blueprint),
    engineKind: 'factorio-dense',
    maxDurationSeconds: seconds,
    onFrame(f) {
      frames.push(JSON.parse(JSON.stringify(f)))
    },
  })
  assert.equal(frames.length, seconds * 4 + 1)
  const start = performance.now()
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blueprint, seconds, compact: true, revision: 37 }),
  })
  let devices = {},
    n = 0,
    wait = 0,
    transfers = 0,
    done = false,
    tail = '',
    last
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (tail + chunk).split('\n')
    tail = lines.pop()
    for (const line of lines) {
      const r = JSON.parse(line)
      assert.equal(r.revision, 37)
      assert.ok(!done)
      if (r.type === 'prepared') {
        assert.equal(r.stride, 1)
        assert.equal(r.rate, 4)
        continue
      }
      if (r.type === 'complete') {
        assert.equal(r.transfers, transfers)
        done = true
        continue
      }
      assert.equal(r.type, n ? 'delta' : 'frame', r.issues?.join(','))
      const { totalTransfers, ...actual } = r.frame
      devices = { ...devices, ...actual.devices }
      actual.devices = devices
      transfers += actual.transfers.length
      assert.equal(totalTransfers, transfers)
      if (!isDeepStrictEqual(actual, frames[n])) {
        for (const key of new Set([...Object.keys(actual), ...Object.keys(frames[n])]))
          assert.deepEqual(actual[key], frames[n][key], mode + ' tick ' + n + ' field ' + key)
      }
      if (devices.fill.channelRecipes.default?.state === 'waiting-output') wait++
      n++
      last = actual
    }
  }
  assert.ok(done && !tail)
  assert.equal(n, frames.length)
  const count = expected.filter((id) => last.warehouseStats.items[id]?.warehouseCount > 0).length
  if (mode === 'full') {
    assert.ok(wait > 0)
    assert.equal(count, 0)
    assert.deepEqual(
      devices.store.slotItems.map((s) => s.count),
      Array(6).fill(50),
    )
  } else {
    assert.equal(count, 27)
    assert.equal(wait, 0)
  }
  console.log(
    'PASS',
    mode,
    n,
    'frames,',
    count,
    'products in warehouse,',
    wait,
    'blocked ticks,',
    Math.round((n * 1000) / (performance.now() - start)),
    'ticks/s',
  )
}
const { request: source } = JSON.parse(readFileSync('godot/data/shoudun.json', 'utf8'))
const ids = source.groups.flat(),
  stock = Object.fromEntries(ids.map((id) => [id, 90000]))
// The hand-transcribed peripheral transfer/overflow policy has no equivalent virtual warehouse cap upstream.
for (const autoClear of [true, false]) {
  const res = await fetch(endpoint.replace('replayindustrial', 'simulateshoudun'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...source, stock, autoClear, seconds: 86400 }),
  })
  const r = await res.json()
  assert.ok(r.filled, JSON.stringify(r).slice(0, 120))
  for (const id of ids) {
    assert.ok(r.stock[id] <= 90000)
    assert.equal(
      stock[id] + (r.filled[id] ?? 0),
      (r.stock[id] ?? 0) + (r.buffered[id] ?? 0) + (r.discarded[id] ?? 0),
    )
  }
  const removed = Object.values(r.discarded).reduce((a, b) => a + b, 0)
  assert.equal(removed > 0, autoClear)
  assert.equal(r.blockedSeconds > 0, !autoClear)
  console.log(
    'PASS 27 x 90000 mass balance, autoClear',
    autoClear,
    'removed',
    removed,
    'blocked',
    r.blockedSeconds,
  )
}
