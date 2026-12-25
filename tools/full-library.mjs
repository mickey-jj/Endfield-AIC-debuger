import fs from 'node:fs'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import {
  runBlueprintSimulation,
  loadBlueprintFromFile,
  createRegistryContract,
} from '../.local/reference.mjs'
const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const root = 'godot/industrial'
const files = fs
  .readdirSync(root, { recursive: true })
  .map((x) => x.replaceAll('\\', '/'))
  .filter((x) => /^(blueprints|fixtures)\//.test(x) && x.endsWith('.json') && !x.endsWith('/index.json'))
  .sort()
assert.equal(files.length, 59)
const registry = createRegistryContract()
const scratch = fs.mkdtempSync('.local/full-check-') + '/reference.ndjson'
let total = 0,
  devices = 0,
  count = 0
function check(a, b, path) {
  if (isDeepStrictEqual(a, b)) return
  if (a && b && typeof a === 'object' && typeof b === 'object')
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) check(a[k], b[k], path + '.' + k)
  throw Error(
    path + ' expected ' + JSON.stringify(a)?.slice(0, 150) + ' received ' + JSON.stringify(b)?.slice(0, 150),
  )
}
try {
  for (const [revision, file] of files.entries()) {
    if (process.argv[2] && !file.includes(process.argv[2])) continue
    const seconds = file.startsWith('blueprints/') ? 210 : 120
    const input = root + '/' + file
    const blueprint = loadBlueprintFromFile(input)
    const fd = fs.openSync(scratch, 'w')
    try {
      await runBlueprintSimulation({
        registry,
        blueprint,
        engineKind: 'factorio-dense',
        maxDurationSeconds: seconds,
        onFrame(f) {
          fs.writeSync(fd, JSON.stringify(f) + '\n')
        },
      })
    } finally {
      fs.closeSync(fd)
    }
    const response = await fetch(url + '/api/replayindustrial', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        blueprint: JSON.parse(fs.readFileSync(input, 'utf8').replace(/^\uFEFF/, '')),
        revision,
        seconds,
        compact: true,
        intern: true,
      }),
    })
    assert.equal(response.status, 200)
    const refs = createInterface({ input: fs.createReadStream(scratch), crlfDelay: Infinity })
    const iter = refs[Symbol.asyncIterator]()
    const state = Object.create(null)
    let n = 0,
      done = false,
      moves = 0,
      prepared = false
    try {
      for await (const line of createInterface({
        input: Readable.fromWeb(response.body),
        crlfDelay: Infinity,
      })) {
        const r = JSON.parse(line)
        assert.equal(r.revision, revision)
        assert.ok(!done)
        if (r.type === 'prepared') {
          assert.ok(!prepared && r.stride === 1 && r.lastTick === seconds * 4)
          prepared = true
          continue
        }
        assert.ok(prepared, JSON.stringify(r.issues))
        if (r.type === 'complete') {
          done = true
          assert.equal(r.transfers, moves)
          continue
        }
        assert.equal(r.type, n === 0 ? 'frame' : 'delta')
        const { aliases, devices: changes, totalTransfers, ...other } = r.frame
        moves += other.transfers.length
        assert.equal(totalTransfers, moves)
        Object.assign(state, changes)
        for (const [key, ref] of Object.entries(aliases ?? {})) {
          assert.ok(Object.hasOwn(changes, ref))
          state[key] = changes[ref]
        }
        const original = await iter.next()
        assert.ok(!original.done)
        assert.equal(other.tickNumber, n)
        check(JSON.parse(original.value), { ...other, devices: { ...state } }, file + ' #' + n)
        n++
        total++
        devices += Object.keys(state).length
      }
      assert.ok(done && (await iter.next()).done)
      assert.equal(n, seconds * 4 + 1)
      console.log('PASS', ++count, revision, file, n, moves)
    } finally {
      refs.close()
    }
  }
  console.log('PASS', count, 'files', total, 'frames', devices, 'device snapshots')
} finally {
  if (fs.existsSync(scratch)) fs.unlinkSync(scratch)
  fs.rmdirSync(scratch.slice(0, scratch.lastIndexOf('/')))
}
