import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const base = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
async function post(name, payload) {
  const r = await fetch(base + '/api/' + name, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base },
    body: JSON.stringify(payload),
  })
  assert.equal(r.status, 200)
  if (name !== 'replayindustrial') return r.json()
  assert.match(r.headers.get('content-type'), /ndjson/)
  const records = (await r.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(records[0].type, 'prepared', JSON.stringify(records[0].issues))
  assert.equal(records.at(-1).type, 'complete')
  return { ...records[0], frames: records.slice(1, -1).map((r) => r.frame) }
}
const { library } = JSON.parse(readFileSync('dist/manifest.json', 'utf8'))
assert.equal(library.filter(f => f.source === 'blueprints' || f.source === 'fixtures').length, 59)
assert.equal(library.filter(f => f.source === 'terminal').length, 39 * 4)
for (const [revision, entry] of library.entries()) {
  const doc = JSON.parse(readFileSync('dist/' + entry.url, 'utf8'))
  const { blueprint, message } = await post('normalizeindustrialblueprint', { revision, blueprint: doc })
  assert.ok(blueprint, message)
  assert.deepEqual(blueprint.entityOrder, doc.entityOrder)
  assert.equal(blueprint.slotLinks.length, doc.slotLinks.length)
  const result = await post('replayindustrial', { revision, blueprint, seconds: 1 })
  assert.notEqual(result.verdict, 'Rejected', entry.name + ' ' + result.issues)
  assert.equal(result.frames.at(-1).tickNumber, result.rate)
  assert.equal(result.revision, revision)
  assert.ok(
    blueprint.entityOrder.every((id) => blueprint.entities[id].definitionId === 'aic_gas_vent' || result.frames.at(-1).devices[id]),
    entry.name,
  )
  console.log(revision + 1, entry.name, result.verdict, result.links.length)
}
console.log('PASS', library.length, 'native schema 7 imports + 1s replay')
