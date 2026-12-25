import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const BASE_URL = (process.env.AIC_URL ?? 'http://127.0.0.1:18795').replace(/\/$/, '')
const PORT = new URL(BASE_URL).port || '80'
const STRESS_SECONDS = Number(process.env.AIC_STRESS_SECONDS ?? 600)
const TARGET_ENTITIES = Number(process.env.AIC_STRESS_ENTITIES ?? 5000)

function findServerPid() {
  if (process.env.AIC_PID) return Number(process.env.AIC_PID)
  try {
    const out = execSync(`lsof -tiTCP:${PORT} -sTCP:LISTEN`, { encoding: 'utf8' }).trim()
    const first = out.split(/\s+/).find(Boolean)
    return first ? Number(first) : null
  } catch {
    return null
  }
}

function sampleJvm(pid) {
  if (!pid) return { pid: null, rssMiB: null, threads: null, heapUsedMiB: null }
  let rssMiB = null
  let threads = null
  let heapUsedMiB = null
  try {
    const rssOut = execSync(`ps -o rss= -p ${pid}`, { encoding: 'utf8' }).trim()
    const kb = Number(rssOut)
    if (Number.isFinite(kb)) rssMiB = Math.round((kb / 1024) * 100) / 100
  } catch {
    // ignore
  }
  try {
    const thOut = execSync(`ps -M -p ${pid} | tail -n +2 | wc -l`, { encoding: 'utf8' }).trim()
    const n = Number(thOut)
    if (Number.isFinite(n)) threads = n
  } catch {
    // ignore
  }
  try {
    const jcmdBin = process.env.JAVA_HOME ? `${process.env.JAVA_HOME}/bin/jcmd` : 'jcmd'
    const gcOut = execSync(`"${jcmdBin}" ${pid} GC.heap_info`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const m = gcOut.match(/used\s+(\d+)K/)
    if (m) heapUsedMiB = Math.round((Number(m[1]) / 1024) * 100) / 100
  } catch {
    // ignore
  }
  return { pid, rssMiB, threads, heapUsedMiB }
}

function sampleNodeHeapMiB() {
  return Math.round((process.memoryUsage().heapUsed / 1048576) * 100) / 100
}

function loadBlueprint(relPath) {
  return JSON.parse(readFileSync(relPath, 'utf8'))
}

function bounds(doc) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const id of doc.entityOrder) {
    const e = doc.entities[id]
    const x = e.position?.x ?? 0
    const y = e.position?.y ?? 0
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x + 6)
    maxY = Math.max(maxY, y + 6)
  }
  return { minX, minY, width: Math.max(20, maxX - minX + 4), height: Math.max(20, maxY - minY + 4) }
}

function buildTiledBlueprint(templateDoc, targetEntities) {
  // Remove protocol cores / unique base structures when tiling multiple independent production cells
  const baseIds = templateDoc.entityOrder.filter((id) => {
    const defId = templateDoc.entities[id].definitionId
    return defId !== 'protocol_core_1' && !defId.startsWith('protocol_core')
  })
  const perTile = baseIds.length
  const tileCount = Math.max(1, Math.ceil(targetEntities / perTile))
  const cols = Math.ceil(Math.sqrt(tileCount))
  const box = bounds(templateDoc)
  const strideX = box.width + 6
  const strideY = box.height + 6

  const entities = {}
  const entityOrder = []
  const areas = []

  for (let i = 0; i < tileCount; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    const dx = col * strideX
    const dy = row * strideY
    const prefix = `t${i}_`
    const idMap = new Map()
    for (const oldId of baseIds) {
      idMap.set(oldId, prefix + oldId)
    }
    const areaIds = []
    for (const oldId of baseIds) {
      const orig = templateDoc.entities[oldId]
      const newId = idMap.get(oldId)
      const cloned = structuredClone(orig)
      cloned.id = newId
      cloned.position = {
        x: (orig.position?.x ?? 0) + dx,
        y: (orig.position?.y ?? 0) + dy,
      }
      if (cloned.config?.slotLinks) {
        delete cloned.config.slotLinks
      }
      entities[newId] = cloned
      entityOrder.push(newId)
      areaIds.push(newId)
    }
    areas.push({ name: `单元_${i + 1}`, ids: areaIds })
  }

  return {
    ...templateDoc,
    schemaVersion: 7,
    blueprintId: `stress-${tileCount}x-${entityOrder.length}`,
    name: `后端压测合成图 ${entityOrder.length} 实体`,
    baseId: templateDoc.baseId,
    slotLinks: [],
    regions: [],
    entityOrder,
    entities,
    aicAreas: areas,
  }
}

async function readNdjsonStream(url, bodyObj, { gzip = false, signal, onRecord } = {}) {
  const raw = JSON.stringify(bodyObj)
  const payload = gzip ? gzipSync(Buffer.from(raw, 'utf8')) : Buffer.from(raw, 'utf8')
  const headers = { 'Content-Type': 'application/json' }
  if (gzip) headers['Content-Encoding'] = 'gzip'

  const startedAt = performance.now()
  const res = await fetch(url, { method: 'POST', headers, body: payload, signal })
  if (!res.ok) {
    const text = await res.text()
    return { status: res.status, errorText: text, rawBytes: payload.byteLength, streamBytes: 0, records: 0, complete: null, prepared: null, progressCount: 0, frameCount: 0, firstRecordMs: null }
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let streamBytes = 0
  let records = 0
  let prepared = null
  let complete = null
  let progressCount = 0
  let frameCount = 0
  let firstRecordMs = null
  let lastProgressTick = -1

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    streamBytes += value.byteLength
    buf += decoder.decode(value, { stream: true })
    let nl = buf.indexOf('\n')
    while (nl >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) {
        const rec = JSON.parse(line)
        records++
        if (firstRecordMs === null) firstRecordMs = performance.now() - startedAt
        if (rec.type === 'prepared') prepared = rec
        else if (rec.type === 'progress') {
          progressCount++
          lastProgressTick = rec.tickNumber
        } else if (rec.type === 'frame' || rec.type === 'delta') frameCount++
        else if (rec.type === 'complete') complete = rec
        else if (rec.type === 'rejected') throw new Error(`Rejected: ${JSON.stringify(rec)}`)
        if (onRecord) onRecord(rec, { records, streamBytes, elapsedMs: performance.now() - startedAt })
      }
      nl = buf.indexOf('\n')
    }
  }
  const tail = buf.trim()
  if (tail) {
    const rec = JSON.parse(tail)
    records++
    if (rec.type === 'complete') complete = rec
    if (onRecord) onRecord(rec, { records, streamBytes, elapsedMs: performance.now() - startedAt })
  }
  return {
    status: res.status,
    rawBytes: payload.byteLength,
    uncompressedBytes: Buffer.byteLength(raw, 'utf8'),
    streamBytes,
    records,
    prepared,
    complete,
    progressCount,
    frameCount,
    lastProgressTick,
    firstRecordMs,
    totalMs: performance.now() - startedAt,
  }
}

async function run() {
  const pid = findServerPid()
  console.log(`Target server: ${BASE_URL} (JVM PID: ${pid ?? 'unknown'})`)
  const healthRes = await fetch(`${BASE_URL}/health`)
  assert.equal(healthRes.status, 200, 'Server /health must return 200')
  const beforeAll = sampleJvm(pid)
  const report = { url: BASE_URL, pid, baseline: beforeAll, nodeBaselineMiB: sampleNodeHeapMiB() }

  const tutorial = loadBlueprint('godot/industrial/blueprints/getting-started-tutorial.json')
  const dualOven = loadBlueprint('godot/industrial/blueprints/dual-oven-xiranite.json')

  // 1. Gzip & 4 MiB body limit tests
  console.log('\n[1/4] Testing gzip decompression and 4 MiB raw body limit...')
  const bigPad = 'A'.repeat(4 * 1024 * 1024 + 512 * 1024)
  const bigPayload = {
    revision: 1,
    blueprint: { ...tutorial, stressPadding: bigPad },
    seconds: 2,
    summaryOnly: true,
  }
  const rawBigRes = await readNdjsonStream(`${BASE_URL}/api/replayindustrial`, bigPayload, { gzip: false })
  assert.equal(rawBigRes.status, 400, `Expected 400 for raw >4MiB request, got ${rawBigRes.status}`)

  const gzBigRes = await readNdjsonStream(`${BASE_URL}/api/replayindustrial`, bigPayload, { gzip: true })
  assert.equal(gzBigRes.status, 200, `Expected 200 for gzipped >4MiB request, got ${gzBigRes.status}: ${gzBigRes.errorText}`)
  assert.ok(gzBigRes.complete, 'Gzipped >4MiB request must complete cleanly')
  assert.equal(gzBigRes.frameCount, 0, 'summaryOnly must emit zero frame/delta records')

  const badGzRes = await fetch(`${BASE_URL}/api/replayindustrial`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
    body: Buffer.from('not-valid-gzip-bytes'),
  })
  assert.equal(badGzRes.status, 400, `Expected 400 for corrupt gzip, got ${badGzRes.status}`)

  report.gzipCheck = {
    rawRejectedStatus: rawBigRes.status,
    gzipAcceptedStatus: gzBigRes.status,
    uncompressedMiB: Math.round((gzBigRes.uncompressedBytes / 1048576) * 100) / 100,
    compressedMiB: Math.round((gzBigRes.rawBytes / 1048576) * 100) / 100,
    corruptGzipStatus: badGzRes.status,
  }
  console.log('  PASS:', JSON.stringify(report.gzipCheck))

  // 2. Contract A parity check: default (no traces key), traceEntityIds, summaryOnly
  console.log('\n[2/4] Testing default / traceEntityIds / summaryOnly protocol contracts...')
  let sawTracesKeyInDefault = false
  const defRes = await readNdjsonStream(
    `${BASE_URL}/api/replayindustrial`,
    { revision: 2, blueprint: tutorial, seconds: 20 },
    {
      onRecord(rec) {
        if (rec.frame && Object.hasOwn(rec.frame, 'traces')) sawTracesKeyInDefault = true
      },
    },
  )
  assert.equal(defRes.status, 200)
  assert.equal(sawTracesKeyInDefault, false, 'Default replay MUST NOT emit frame.traces key!')
  assert.ok(defRes.complete && defRes.frameCount === 20 * defRes.prepared.rate + 1)

  const targetIds = tutorial.entityOrder.slice(0, 3)
  let traceEventsSeen = 0
  let nonTargetSeen = false
  const allowedKinds = new Set(['port-accept', 'port-reject', 'priority-hit', 'recipe-start', 'recipe-starved', 'output-blocked'])
  const traceRes = await readNdjsonStream(
    `${BASE_URL}/api/replayindustrial`,
    { revision: 3, blueprint: tutorial, seconds: 20, traceEntityIds: targetIds },
    {
      onRecord(rec) {
        if (rec.frame?.traces) {
          for (const [eid, list] of Object.entries(rec.frame.traces)) {
            if (!targetIds.includes(eid)) nonTargetSeen = true
            for (const ev of list) {
              assert.ok(allowedKinds.has(ev.kind), `Unexpected trace kind: ${ev.kind}`)
              assert.equal(typeof ev.reason, 'string')
              traceEventsSeen++
            }
          }
        }
      },
    },
  )
  assert.equal(traceRes.status, 200)
  assert.equal(nonTargetSeen, false, 'traces must only contain requested traceEntityIds')
  assert.ok(traceEventsSeen > 0, 'Expected at least one trace event for active entities')

  const sumRes = await readNdjsonStream(
    `${BASE_URL}/api/replayindustrial`,
    { revision: 4, blueprint: tutorial, seconds: 20, summaryOnly: true },
  )
  assert.equal(sumRes.status, 200)
  assert.equal(sumRes.frameCount, 0, 'summaryOnly must not emit frame/delta records')
  assert.ok(sumRes.progressCount >= 20, `Expected progress events >= 20, got ${sumRes.progressCount}`)
  assert.equal(sumRes.lastProgressTick, sumRes.prepared.lastTick, 'Must emit progress at lastTick')
  assert.equal(sumRes.complete.transfers, defRes.complete.transfers, 'summaryOnly transfers must exactly match full replay')
  const s = sumRes.complete.summary
  for (const key of ['ticks', 'rate', 'produced', 'consumed', 'energy', 'machines', 'warehouse', 'events', 'warehouseHistory', 'byArea']) {
    assert.ok(Object.hasOwn(s, key), `BackendSummary missing field: ${key}`)
  }
  assert.equal(s.ticks, 20 * sumRes.prepared.rate)
  assert.ok(s.energy > 0 || Object.keys(s.machines).length > 0)

  report.contractCheck = {
    defaultFrames: defRes.frameCount,
    defaultStreamBytes: defRes.streamBytes,
    summaryProgressCount: sumRes.progressCount,
    summaryStreamBytes: sumRes.streamBytes,
    bandwidthReductionPct: Math.round((1 - sumRes.streamBytes / defRes.streamBytes) * 10000) / 100,
    traceEventsSeen,
    transfersMatched: sumRes.complete.transfers,
  }
  console.log('  PASS:', JSON.stringify(report.contractCheck))

  // 3. 8 concurrent streams + random mid-stream Abort
  console.log('\n[3/4] Running 8 concurrent HTTP NDJSON streams with random mid-stream Abort...')
  const jvmBeforeConcurrent = sampleJvm(pid)
  const abortIndexes = new Set([1, 3, 5, 7])
  let server500s = 0
  let completedOk = 0
  let abortedOk = 0

  const tasks = Array.from({ length: 8 }, async (_, idx) => {
    const controller = new AbortController()
    const shouldAbort = abortIndexes.has(idx)
    const abortAfter = 2 + (idx % 4)
    const useSummary = idx % 2 === 0
    const bp = idx % 3 === 0 ? dualOven : tutorial
    try {
      const res = await readNdjsonStream(
        `${BASE_URL}/api/replayindustrial`,
        { revision: 100 + idx, blueprint: bp, seconds: 120, summaryOnly: useSummary, compact: !useSummary },
        {
          signal: controller.signal,
          onRecord(_rec, meta) {
            if (shouldAbort && meta.records >= abortAfter) controller.abort()
          },
        },
      )
      if (res.status >= 500) server500s++
      if (res.complete) completedOk++
      return { idx, status: res.status, completed: !!res.complete, aborted: false }
    } catch (err) {
      if (shouldAbort && err?.name === 'AbortError') {
        abortedOk++
        return { idx, status: 'aborted', completed: false, aborted: true }
      }
      throw err
    }
  })

  const concurrentResults = await Promise.all(tasks)
  assert.equal(server500s, 0, 'Zero HTTP 500 errors allowed')
  assert.equal(abortedOk, abortIndexes.size, 'All targeted streams must abort cleanly')
  assert.equal(completedOk, 8 - abortIndexes.size, 'All non-aborted streams must complete cleanly')

  // Allow 5s cleanup window after aborts
  await new Promise((r) => setTimeout(r, 5000))
  const jvmAfterConcurrent = sampleJvm(pid)
  const healthAfter = await fetch(`${BASE_URL}/health`)
  assert.equal(healthAfter.status, 200, 'Server must stay healthy after concurrent aborts')
  const threadDelta =
    jvmBeforeConcurrent.threads !== null && jvmAfterConcurrent.threads !== null
      ? jvmAfterConcurrent.threads - jvmBeforeConcurrent.threads
      : null
  if (threadDelta !== null) {
    assert.ok(threadDelta <= 16, `Possible thread leak: thread delta after 5s = ${threadDelta}`)
  }

  report.concurrentCheck = {
    streams: 8,
    completedOk,
    abortedOk,
    server500s,
    threadDeltaAfter5s: threadDelta,
    jvmBefore: jvmBeforeConcurrent,
    jvmAfter: jvmAfterConcurrent,
    nodeHeapMiB: sampleNodeHeapMiB(),
    results: concurrentResults,
  }
  console.log('  PASS:', JSON.stringify(report.concurrentCheck))

  // 4. 5,000-entity synthetic blueprint summaryOnly stress test
  console.log(`\n[4/4] Building ~${TARGET_ENTITIES}-entity blueprint and running summaryOnly for ${STRESS_SECONDS}s...`)
  const bigBp = buildTiledBlueprint(dualOven, TARGET_ENTITIES)
  console.log(`  Built blueprint: ${bigBp.entityOrder.length} entities across ${bigBp.aicAreas.length} areas`)
  const jvmBeforeLarge = sampleJvm(pid)
  const nodeBeforeLarge = sampleNodeHeapMiB()
  const largeRes = await readNdjsonStream(
    `${BASE_URL}/api/replayindustrial`,
    { revision: 999, blueprint: bigBp, seconds: STRESS_SECONDS, summaryOnly: true },
    { gzip: true },
  )
  assert.equal(largeRes.status, 200, `Large stress HTTP error ${largeRes.status}: ${largeRes.errorText}`)
  assert.equal(largeRes.frameCount, 0, 'summaryOnly must not emit frame/delta records')
  assert.ok(largeRes.complete, 'Large stress test must complete cleanly')
  const jvmAfterLarge = sampleJvm(pid)
  const nodeAfterLarge = sampleNodeHeapMiB()
  const totalTicks = STRESS_SECONDS * largeRes.prepared.rate

  report.largeStress = {
    entities: bigBp.entityOrder.length,
    areas: bigBp.aicAreas.length,
    seconds: STRESS_SECONDS,
    totalTicks,
    gzipRequestKiB: Math.round((largeRes.rawBytes / 1024) * 100) / 100,
    uncompressedRequestMiB: Math.round((largeRes.uncompressedBytes / 1048576) * 100) / 100,
    streamBytes: largeRes.streamBytes,
    progressCount: largeRes.progressCount,
    transfers: largeRes.complete.transfers,
    producedItems: Object.keys(largeRes.complete.summary.produced).length,
    byAreaCount: Object.keys(largeRes.complete.summary.byArea).length,
    firstRecordMs: Math.round(largeRes.firstRecordMs),
    totalMs: Math.round(largeRes.totalMs),
    ticksPerSec: Math.round((totalTicks * 1000) / largeRes.totalMs * 100) / 100,
    jvmBefore: jvmBeforeLarge,
    jvmAfter: jvmAfterLarge,
    nodeHeapBeforeMiB: nodeBeforeLarge,
    nodeHeapAfterMiB: nodeAfterLarge,
  }
  console.log('  PASS:', JSON.stringify(report.largeStress))
  console.log('\n=== ALL STRESS CHECKS PASSED ===')
}

run().catch((err) => {
  console.error('STRESS FAILED:', err)
  process.exit(1)
})
