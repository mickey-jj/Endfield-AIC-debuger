import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'

const URL_BASE = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const GEN_DIR = path.join(process.cwd(), 'godot/industrial/generated')
const SECONDS = Number(process.env.AIC_VERIFY_SECONDS ?? 60)
const CONCURRENCY = Number(process.env.AIC_VERIFY_CONCURRENCY ?? 6)
const PRUNE = process.argv.includes('--prune')

const files = fs
  .readdirSync(GEN_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()

if (files.length === 0) {
  console.error('No generated blueprints found in', GEN_DIR)
  process.exit(1)
}

async function verifyOne(file) {
  const fullPath = path.join(GEN_DIR, file)
  const doc = JSON.parse(fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, ''))
  const targets = new Set(doc.aicMeta?.mainOutputs || [])
  if (targets.size === 0) {
    return { file, ok: false, reason: 'missing aicMeta.mainOutputs' }
  }

  // 1. NormalizeIndustrialBlueprintMessage
  const normRes = await fetch(`${URL_BASE}/api/normalizeindustrialblueprint`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: 1, blueprint: doc }),
  })
  if (!normRes.ok) {
    const txt = await normRes.text().catch(() => '')
    return { file, ok: false, reason: `normalize HTTP ${normRes.status}: ${txt.slice(0, 140)}` }
  }

  // 2. ReplayIndustrialMessage (standard NDJSON streaming, compatible with old & new jar)
  const repRes = await fetch(`${URL_BASE}/api/replayindustrial`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      blueprint: doc,
      revision: 1,
      seconds: SECONDS,
      compact: true,
      intern: true,
    }),
  })
  if (!repRes.ok) {
    return { file, ok: false, reason: `replay HTTP ${repRes.status}` }
  }

  let verdict = null
  let done = false
  let transfers = 0
  let powerOffTicks = 0
  const maxWarehouse = new Map()
  const maxSlotByItem = new Map()
  const targetProduced = new Set()
  const deviceState = Object.create(null)

  // Track initial ignoreStock slots so we don't mistake preloaded input stock for output!
  const initialIgnore = new Set()
  for (const [eid, ent] of Object.entries(doc.entities || {})) {
    for (const [k, v] of Object.entries(ent.config || {})) {
      if (k.endsWith('.ignoreStock') && v === true) {
        initialIgnore.add(eid)
      }
    }
  }

  // Track output sinks / loaders / non-ignoreStock tanks
  const rl = createInterface({ input: Readable.fromWeb(repRes.body), crlfDelay: Infinity })
  let isFirstFrame = true
  const initialWh = new Map()

  for await (const line of rl) {
    if (!line) continue
    const rec = JSON.parse(line)
    if (rec.type === 'rejected') {
      return { file, ok: false, reason: `rejected: ${JSON.stringify(rec.issues || rec.message).slice(0, 160)}` }
    }
    if (rec.type === 'prepared') {
      verdict = rec.verdict
      if (verdict !== 'Accepted') {
        return { file, ok: false, reason: `verdict=${verdict} issues=${JSON.stringify(rec.issues)}` }
      }
      continue
    }
    if (rec.type === 'complete') {
      done = true
      transfers = rec.transfers ?? transfers
      continue
    }
    if (rec.type !== 'frame' && rec.type !== 'delta') continue

    const f = rec.frame
    const changes = f.devices || {}
    for (const [id, snap] of Object.entries(changes)) {
      deviceState[id] = snap
    }
    for (const [id, ref] of Object.entries(f.aliases || {})) {
      deviceState[id] = changes[ref]
    }

    // Check power-off across ALL devices on every tick
    for (const snap of Object.values(deviceState)) {
      if (snap && snap.powerStatus === 'out-of-power-range') {
        powerOffTicks++
      }
    }

    // Check warehouse deltas
    const whItems = f.warehouseStats?.items || {}
    if (isFirstFrame) {
      for (const [itemId, info] of Object.entries(whItems)) {
        initialWh.set(itemId, info.warehouseCount ?? 0)
      }
      isFirstFrame = false
    } else {
      for (const [itemId, info] of Object.entries(whItems)) {
        const count = info.warehouseCount ?? 0
        if (count > (maxWarehouse.get(itemId) ?? 0)) maxWarehouse.set(itemId, count)
        if (targets.has(itemId) && count > (initialWh.get(itemId) ?? 0)) {
          targetProduced.add(itemId)
        }
      }
    }

    // Also detect target items placed into non-ignoreStock devices (tanks, storagers, belts, pipes, machine outputs)
    for (const [id, snap] of Object.entries(changes)) {
      if (initialIgnore.has(id)) continue
      for (const sl of snap?.slotItems || []) {
        if (sl.itemType && sl.count > 0 && !sl.ignoreStock && targets.has(sl.itemType)) {
          maxSlotByItem.set(sl.itemType, Math.max(maxSlotByItem.get(sl.itemType) ?? 0, sl.count))
          targetProduced.add(sl.itemType)
        }
      }
    }
  }

  if (verdict !== 'Accepted') return { file, ok: false, reason: 'no Accepted prepared record' }
  if (!done) return { file, ok: false, reason: 'stream did not complete' }
  if (powerOffTicks > 0) return { file, ok: false, reason: `powerOffTicks=${powerOffTicks}` }

  // Require at least the primary target output to actually be produced > 0
  const primary = doc.aicMeta.mainOutputs[0]
  if (!targetProduced.has(primary)) {
    const whCount = maxWarehouse.get(primary) ?? 0
    const slCount = maxSlotByItem.get(primary) ?? 0
    return {
      file,
      ok: false,
      reason: `target ${primary} not produced > 0 (wh=${whCount}, slot=${slCount}, transfers=${transfers})`,
    }
  }

  return { file, ok: true, transfers, produced: [...targetProduced] }
}

const t0 = Date.now()
const results = []
let idx = 0

async function worker() {
  while (true) {
    const i = idx++
    if (i >= files.length) break
    try {
      const res = await verifyOne(files[i])
      results.push(res)
    } catch (e) {
      results.push({ file: files[i], ok: false, reason: String(e) })
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker))

const passed = results.filter((r) => r.ok)
const failed = results.filter((r) => !r.ok).sort((a, b) => a.file.localeCompare(b.file))
const elapsed = ((Date.now() - t0) / 1000).toFixed(1)

console.log(`Verified ${results.length} generated blueprints in ${elapsed}s: PASS=${passed.length}, FAIL=${failed.length}`)
if (failed.length > 0) {
  console.log('Failures:')
  for (const f of failed) {
    console.log(`  FAIL ${f.file}: ${f.reason}`)
    if (PRUNE) {
      fs.unlinkSync(path.join(GEN_DIR, f.file))
    }
  }
  if (PRUNE) {
    console.log(`Pruned ${failed.length} failing blueprint(s). Remaining: ${passed.length}`)
  } else {
    process.exit(1)
  }
}
