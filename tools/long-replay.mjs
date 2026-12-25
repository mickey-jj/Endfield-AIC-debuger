import { scene, pylon } from './storage-scenes.mjs'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
import assert from 'node:assert/strict'
const original = globalThis.fetch
globalThis.fetch = (path, opts) => original((process.env.AIC_URL ?? 'http://127.0.0.1:18790') + path, opts)
const start = Date.now()
const seconds = Number(process.argv[2] ?? 864000)
let count = 0,
  done = false
for await (const r of new ReplayIndustrialMessage(scene(pylon), seconds, 1).records(undefined, true)) {
  if (r.frame) count++
  if (!r.frame || r.frame.tickNumber % 100000 === 0)
    console.log(r.type, r.frame?.tickNumber ?? count, r.lastTick ?? '', Date.now() - start)
  if (r.type === 'complete') done = true
}
assert.ok(done)
assert.equal(count, seconds * 4 + 1)
