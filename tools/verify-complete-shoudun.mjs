import fs from 'node:fs'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { completeShoudun } from '../frontend/src/pages/workbench/completeShoudun.ts'
import './build-reference.mjs'
const { runBlueprintSimulation, createRegistryContract } = await import('../.local/reference.mjs')
const c = JSON.parse(fs.readFileSync('backend/src/main/resources/dense-static-catalog.json'))
const ids = c.rules.virtualWarehouseItems.filter((id) => !c.routeRules.infiniteItems.includes(id))
const url = (process.env.AIC_URL ?? 'http://127.0.0.1:18790') + '/api/replayindustrial'
for (const mode of process.argv.length > 2 ? process.argv.slice(2) : ['raw', 'full', 'blocked', 'recovery']) {
  const blueprint = completeShoudun(mode),
    seconds = mode === 'raw' || mode === 'full' ? 630 : 150
  const initial = mode === 'raw' ? blueprint.entities.core.config.aicWarehouse90000 : ids
  globalThis.aicFullItems = initial
  assert.ok(
    Object.values(blueprint.entities).every(
      (e) =>
        !e.definitionId.startsWith('cheat_') &&
        !Object.entries(e.config).some(([k, v]) => k.endsWith('.ignoreStock') && v),
    ),
  )
  const expected = [],
    previous = new Map()
  await runBlueprintSimulation({
    registry: createRegistryContract(),
    blueprint,
    engineKind: 'factorio-dense',
    maxDurationSeconds: seconds,
    onFrame(f) {
      const { devices, ...rest } = f,
        delta = {}
      for (const [id, d] of Object.entries(devices)) {
        const s = JSON.stringify(d)
        if (previous.get(id) !== s) {
          delta[id] = s
          previous.set(id, s)
        }
      }
      expected.push({ delta, rest: JSON.stringify(rest) })
    },
  })
  assert.equal(expected.length, seconds * 4 + 1)
  const start = performance.now()
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blueprint, seconds, revision: 42, compact: true }),
  })
  let tail = '',
    n = 0,
    wait = 0,
    total = 0,
    done = false,
    resumed = false,
    firstWait,
    firstResume,
    reach,
    first
  const products = new Set(),
    cleared = new Set(),
    feeding = new Set(),
    actual = {},
    target = {}
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (tail + chunk).split('\n')
    tail = lines.pop()
    for (const line of lines) {
      const r = JSON.parse(line)
      assert.equal(r.revision, 42)
      if (r.type === 'prepared') {
        assert.deepEqual(r.issues, [])
        assert.equal(r.rate, 4)
        continue
      }
      if (r.type === 'complete') {
        assert.equal(r.transfers, total)
        done = true
        continue
      }
      assert.equal(r.type, n ? 'delta' : 'frame', r.issues?.join())
      const { devices, totalTransfers, ...f } = r.frame
      total += f.transfers.length
      assert.equal(totalTransfers, total)
      assert.equal(f.tickNumber, n)
      if (!n) {
        first = performance.now() - start
        for (const id of initial) assert.equal(f.warehouseStats.items[id].warehouseCount, 90000, id)
      }
      for (const item of Object.values(f.warehouseStats.items))
        assert.ok(item.infinite || item.warehouseCount <= 90000, n + ' ' + JSON.stringify(item))
      const ref = expected[n]
      const other = JSON.parse(ref.rest)
      if (!isDeepStrictEqual(f, other)) {
        for (const k of new Set([...Object.keys(f), ...Object.keys(other)])) {
          if (!isDeepStrictEqual(f[k], other[k])) {
            const id = Object.keys(f[k]?.items ?? {}).find(
              (id) => !isDeepStrictEqual(f[k].items[id], other[k].items[id]),
            )
            throw Error(
              mode +
                ' tick ' +
                n +
                ' ' +
                k +
                ' ' +
                id +
                ' ' +
                JSON.stringify(id ? [f[k].items[id], other[k].items[id]] : [f[k], other[k]]).slice(0, 650),
            )
          }
        }
      }
      // Comparing the union of changed IDs is equivalent to checking every device after a matching keyframe.
      for (const id of new Set([...Object.keys(ref.delta), ...Object.keys(devices)])) {
        if (devices[id]) actual[id] = devices[id]
        if (ref.delta[id]) target[id] = JSON.parse(ref.delta[id])
        if (!isDeepStrictEqual(actual[id], target[id]))
          throw Error(
            mode + ' tick ' + n + ' ' + id + ' ' + JSON.stringify([actual[id], target[id]]).slice(0, 1100),
          )
      }
      for (let j = 0; j < 9; j++) {
        const id = 'clear' + j
        if (
          n &&
          devices[id]?.slotItems.every((s) => !s.count) &&
          Object.values(devices[id].channelRecipes).filter((ch) => ch?.state === 'waiting-output').length >= 2
        )
          cleared.add(id)
      }
      for (const m of f.transfers) {
        const id = m.sourceSlotId.split('/')[0].slice(7)
        feeding.add(id)
        if (id === 'fill') {
          products.add(m.itemType)
          if (products.size === 27) reach ??= n
          if (wait) {
            resumed = true
            firstResume ??= n
          }
        }
      }
      if (actual.fill.channelRecipes.default?.state === 'waiting-output') {
        wait++
        firstWait ??= n
      }
      n++
    }
  }
  console.log({
    mode,
    n,
    initial: initial.length,
    products: products.size,
    reach,
    wait,
    firstWait,
    firstResume,
    cleared: cleared.size,
    ticksPerSecond: Math.round((n * 1000) / (performance.now() - start)),
    first,
  })
  assert.ok(done && !tail)
  assert.equal(n, expected.length)
  for (const id of ['grind', 'herb', 'xiranite', 'copper', 'break', 'waste', 'purify', 'fill'])
    assert.ok(feeding.has(id), id)
  if (mode === 'blocked') {
    assert.ok(wait && !resumed)
    assert.equal(cleared.size, 0)
  } else if (mode === 'recovery') {
    assert.ok(wait && resumed)
    assert.equal(cleared.size, 9)
  } else assert.equal(products.size, 27)
}
