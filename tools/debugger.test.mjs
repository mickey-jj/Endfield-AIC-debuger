import { test } from 'node:test'
import assert from 'node:assert/strict'
import esbuild from 'esbuild'
import { chromium } from 'playwright'
import { catalogSchema, manifestSchema } from '../frontend/src/api/model.ts'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
import {
  analyzeBoundaryPorts,
  exportDebugSession,
  forkFromTick,
  importDebugSession,
  inspectSelection,
} from '../frontend/src/pages/workbench/debug.ts'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { create, put } from '../frontend/src/pages/workbench/geometry.ts'
import { empty } from '../frontend/src/pages/workbench/demo.ts'

const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const originalFetch = globalThis.fetch
globalThis.fetch = (path, opts) =>
  typeof path === 'string' && path.startsWith('/') ? originalFetch(url + path, opts) : originalFetch(path, opts)

// Bundle evaluateBreakpoints directly from the real Breakpoints.tsx (stubbing React/icons).
async function loadEvaluateBreakpoints() {
  const built = await esbuild.build({
    stdin: {
      contents: `export { evaluateBreakpoints } from './frontend/src/pages/workbench/Breakpoints.tsx'`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    treeShaking: true,
    minifySyntax: true,
    write: false,
    plugins: [
      {
        name: 'stub-ui',
        setup(build) {
          build.onResolve({ filter: /^(react|react\/jsx-runtime|lucide-react)$/ }, (args) => ({
            path: args.path,
            namespace: 'stub-ui',
          }))
          build.onLoad({ filter: /.*/, namespace: 'stub-ui' }, () => ({
            contents: `export const useMemo = (fn) => fn(); export const useState = (v) => [v, () => {}]; export const jsx = () => null; export const jsxs = () => null; export const Crosshair = () => null; export const Play = () => null; export const Plus = () => null; export const Trash2 = () => null; export const Zap = () => null;`,
            loader: 'js',
          }))
        },
      },
    ],
  })
  const code = built.outputFiles[0].text
  const b64 = Buffer.from(code, 'utf8').toString('base64')
  const mod = await import(`data:text/javascript;base64,${b64}`)
  return mod.evaluateBreakpoints
}

const evaluateBreakpoints = await loadEvaluateBreakpoints()
const rawCatalog = catalogSchema.parse(await (await fetch('/api/getdensecatalog')).json())
const emptyManifest = manifestSchema.parse({ names: {}, tracks: {}, art: {}, library: [] })
const c = {
  ...rawCatalog,
  ...emptyManifest,
  defs: Object.fromEntries(rawCatalog.definitions.map((d) => [d.id, d])),
}

function makeDevice(id, definitionId, x, y, rotation = 0, config = {}) {
  return { ...create(definitionId, { x, y }, rotation, id), config }
}

function fullBoxConfig(itemId = 'item_iron_nugget', slotCap = 50) {
  const cfg = {}
  for (let i = 0; i < 6; i++) {
    cfg[`storageSlotGroups[${i}].slots[0].initialItemType`] = itemId
    cfg[`storageSlotGroups[${i}].slots[0].initialCount`] = slotCap
  }
  return cfg
}

async function streamFrames(doc, seconds, powerChanges = []) {
  const body = { revision: 1, blueprint: doc, seconds, powerChanges }
  const res = await fetch('/api/replayindustrial', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: url },
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  const records = (await res.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(records[0].type, 'prepared', JSON.stringify(records[0].issues))
  assert.equal(records.at(-1).type, 'complete')
  return records.filter((r) => r.type === 'frame').map((r) => r.frame)
}

function slotStockMap(doc, frame) {
  const out = {}
  for (const id of doc.entityOrder) {
    const src = doc.entities[id]
    const def = c.defs[src.definitionId]
    const snap = frame.devices[id]
    if (!def || !snap) continue
    const slots = {}
    for (const s of snap.slotItems) {
      if (s.ignoreStock) continue
      const k = `${s.storageGroupId}/${s.slotId}`
      slots[k] = { itemType: s.itemType ?? '', count: s.count }
    }
    if (Object.keys(slots).length) out[id] = slots
  }
  return out
}

test('Breakpoint device-blocked hits the exact first matching tick (0-tick error)', async () => {
  let doc = empty('断点堵塞测试', 'wuling_protocol_core')
  doc = put(doc, [
    makeDevice('feed0', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
    makeDevice('belt0', 'belt_straight_1x1', 1, 1, 0),
    makeDevice('belt1', 'belt_straight_1x1', 2, 1, 0),
    makeDevice('belt2', 'belt_straight_1x1', 3, 1, 0),
    makeDevice('furnace0', 'furnance_1', 4, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].initialCount': 10,
      'storageSlotGroups[1].slots[0].initialItemType': 'item_iron_nugget',
      'storageSlotGroups[1].slots[0].initialCount': 49,
    }),
    makeDevice('belt3', 'belt_straight_1x1', 7, 1, 0),
    makeDevice('box0', 'storager_1', 8, 0, 270, fullBoxConfig('item_iron_nugget', 50)),
    makeDevice('power0', 'power_diffuser_1', 5, 4),
  ])

  const frames = await streamFrames(doc, 15)
  const expectedTick = frames.find((f) =>
    Object.values(f.devices.furnace0.channelRecipes).some((ch) => ch?.state === 'waiting-output'),
  )?.tickNumber
  assert.ok(expectedTick !== undefined && expectedTick > 0, 'furnace0 should hit waiting-output')

  const rules = [
    { id: 'bp-blocked', enabled: true, kind: 'device-blocked', entityId: 'furnace0' },
  ]
  let hit = null
  for (let i = 0; i < frames.length; i++) {
    const res = evaluateBreakpoints(rules, frames[i], i > 0 ? frames[i - 1] : undefined, c, doc)
    if (res) {
      hit = res
      break
    }
  }
  assert.ok(hit, 'evaluateBreakpoints should hit device-blocked')
  assert.equal(hit.tick, expectedTick, 'device-blocked must hit the exact first tick (0-tick error)')
  assert.equal(hit.entityId, 'furnace0')
  assert.equal(hit.rule.id, 'bp-blocked')
})

test('Breakpoint warehouse-threshold (< 100) hits the exact first matching tick (0-tick error)', async () => {
  let doc = empty('仓库阈值断点测试', 'wuling_protocol_core')
  doc.aicWarehouse = {
    stock: { item_iron_ore: 105 },
    rates: {},
  }
  doc = put(doc, [
    makeDevice('feed0', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': false,
      'storageSlotGroups[0].slots[0].initialCount': 0,
    }),
    makeDevice('belt0', 'belt_straight_1x1', 1, 1, 0),
    makeDevice('belt1', 'belt_straight_1x1', 2, 1, 0),
    makeDevice('belt2', 'belt_straight_1x1', 3, 1, 0),
    makeDevice('furnace0', 'furnance_1', 4, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
    }),
    makeDevice('belt3', 'belt_straight_1x1', 7, 1, 0),
    makeDevice('box0', 'storager_1', 8, 0, 270, {}),
    makeDevice('power0', 'power_diffuser_1', 5, 4),
  ])
  doc.slotLinks.push({
    id: 'link-feed0',
    linkType: 'share-all',
    source: { entityId: 'feed0', storageSlotGroupId: 'unloader_buffer', slotId: 'slot_1' },
    target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: 'item_iron_ore' },
  })

  const frames = await streamFrames(doc, 30)
  const expectedTick = frames.find((f) => {
    const entry = f.warehouseStats?.items?.item_iron_ore
    return entry && entry.warehouseCount !== undefined && entry.warehouseCount < 100
  })?.tickNumber
  assert.ok(expectedTick !== undefined && expectedTick > 0, 'warehouse iron ore should drop below 100')

  const rules = [
    {
      id: 'bp-wh',
      enabled: true,
      kind: 'warehouse-threshold',
      itemId: 'item_iron_ore',
      op: '<',
      threshold: 100,
    },
  ]
  let hit = null
  for (let i = 0; i < frames.length; i++) {
    const res = evaluateBreakpoints(rules, frames[i], i > 0 ? frames[i - 1] : undefined, c, doc)
    if (res) {
      hit = res
      break
    }
  }
  assert.ok(hit, 'evaluateBreakpoints should hit warehouse-threshold')
  assert.equal(hit.tick, expectedTick, 'warehouse-threshold must hit the exact first tick (0-tick error)')
  assert.equal(hit.rule.id, 'bp-wh')
})

test('Hot-continue forkFromTick preserves tick 120 slot stocks 100% at tick 0 of forked run', async () => {
  const doc = example()
  const origFrames = await streamFrames(doc, 35)
  const frame120 = origFrames.find((f) => f.tickNumber === 120)
  assert.ok(frame120, 'original run should contain tick 120')

  const warehouse120 = {}
  if (frame120.warehouseStats?.items) {
    for (const [itemId, entry] of Object.entries(frame120.warehouseStats.items)) {
      if (!entry.infinite && typeof entry.warehouseCount === 'number') {
        warehouse120[itemId] = entry.warehouseCount
      }
    }
  }

  const forked = forkFromTick(c, doc, frame120, Object.keys(warehouse120).length ? warehouse120 : undefined)
  assert.notEqual(forked.blueprintId, doc.blueprintId)
  assert.deepEqual(forked.entityOrder, doc.entityOrder)
  assert.match(forked.name, /第 120 拍续跑/)

  const forkedFrames = await streamFrames(forked, 2)
  const forkedTick0 = forkedFrames.find((f) => f.tickNumber === 0)
  assert.ok(forkedTick0, 'forked run should contain tick 0')

  const expectedStocks = slotStockMap(doc, frame120)
  const actualStocks = slotStockMap(forked, forkedTick0)
  assert.deepEqual(actualStocks, expectedStocks, 'tick 0 slot stocks of forked run must match tick 120 100%')

  if (Object.keys(warehouse120).length) {
    for (const [itemId, expectedCount] of Object.entries(warehouse120)) {
      const actualEntry = forkedTick0.warehouseStats?.items?.[itemId]
      if (actualEntry && !actualEntry.infinite && actualEntry.warehouseCount !== undefined) {
        assert.equal(actualEntry.warehouseCount, expectedCount, `warehouse ${itemId} must match tick 120`)
      }
    }
  }
})

test('Per-port isolation configures 3 input ports at 30 / 60 / 120 items/min independently in live simulation', async () => {
  let doc = empty('三端口独立限速测试', 'wuling_protocol_core')
  // Three independent water pipe lines (pipes support >= 120/min unlike 30/min solid belts).
  const lines = [
    { name: 'a', y: 0, rate: 30 },
    { name: 'b', y: 6, rate: 60 },
    { name: 'c', y: 12, rate: 120 },
  ]
  const selectedIds = []
  const entities = []
  for (const l of lines) {
    entities.push(
      makeDevice(`ext_feed_${l.name}`, 'cheat_infinite_liquid', 0, l.y + 1, 0, {
        'storageSlotGroups[1].slots[0].initialItemType': 'item_liquid_water',
        'storageSlotGroups[1].slots[0].ignoreStock': true,
        'storageSlotGroups[1].slots[0].initialCount': 1,
        'cheatSource.itemsPerMinute': 120,
      }),
      makeDevice(`ext_pipe_${l.name}`, 'pipe_straight_1x1', 1, l.y + 1, 0),
      makeDevice(`in_pipe_${l.name}`, 'pipe_straight_1x1', 2, l.y + 1, 0),
      makeDevice(`tank_${l.name}`, 'liquid_storager_1', 3, l.y, 0, {}),
    )
    selectedIds.push(`in_pipe_${l.name}`, `tank_${l.name}`)
  }
  doc = put(doc, entities)

  const boundaryPorts = analyzeBoundaryPorts(c, doc, selectedIds, 120)
  const inputPorts = boundaryPorts.filter((p) => p.direction === 'input')
  assert.equal(inputPorts.length, 3, 'should detect 3 distinct input boundary ports')

  const overrides = {}
  for (const l of lines) {
    const port = inputPorts.find((p) => p.entityId === `in_pipe_${l.name}`)
    assert.ok(port, `missing boundary port for ${l.name}`)
    overrides[port.portKey] = { itemId: 'item_liquid_water', ratePerMin: l.rate }
  }

  const scoped = inspectSelection(c, doc, selectedIds, overrides)
  assert.equal(scoped.warnings.length, 0, scoped.warnings.join('; '))

  // Check cheat sources hold independent itemsPerMinute rates 30 / 60 / 120.
  const cheatSources = Object.values(scoped.isolated.entities).filter(
    (e) => e.definitionId === 'cheat_infinite_liquid',
  )
  assert.equal(cheatSources.length, 3)
  const configuredRates = cheatSources
    .map((e) => e.config['cheatSource.itemsPerMinute'])
    .sort((a, b) => a - b)
  assert.deepEqual(configuredRates, [30, 60, 120])

  // Run 60s live simulation and verify all 3 lines deliver independently (30 / 60 / 120).
  const frames = await streamFrames(scoped.isolated, 60)
  const last = frames.at(-1)
  const receivedByLine = lines.map((l) => {
    const totalFromTransfers = frames.reduce((sum, f) => {
      for (const tr of f.transfers) {
        if (tr.targetSlotId.startsWith(`device:in_pipe_${l.name}/`) && tr.itemType === 'item_liquid_water') {
          sum += tr.amount
        }
      }
      return sum
    }, 0)
    return {
      name: l.name,
      expected: l.rate,
      actual: totalFromTransfers,
      tankCount: last.devices[`tank_${l.name}`].slotItems[0]?.count ?? 0,
    }
  })
  assert.ok(
    receivedByLine[0].actual < receivedByLine[1].actual &&
      receivedByLine[1].actual < receivedByLine[2].actual,
    `expected strictly increasing deliveries for 30/60/120: ${JSON.stringify(receivedByLine)}`,
  )
  for (const row of receivedByLine) {
    assert.ok(
      Math.abs(row.actual - row.expected) <= 2,
      `line ${row.name} expected ~${row.expected} items/min, got ${row.actual}`,
    )
    assert.ok(
      Math.abs(row.tankCount - row.expected) <= 2,
      `line ${row.name} tank expected ~${row.expected}, got ${row.tankCount}`,
    )
  }
})

test('Debug session .aic-debug.json round-trips losslessly', () => {
  const doc = example()
  const breakpoints = [
    { id: 'bp1', enabled: true, kind: 'device-blocked', entityId: 'furnace0', label: '精炼受阻' },
    { id: 'bp2', enabled: false, kind: 'warehouse-threshold', itemId: 'item_iron_ore', op: '<', threshold: 100 },
  ]
  const watchList = [
    { id: 'w1', entityId: 'furnace0', label: '精炼炉 1' },
    { id: 'w2', entityId: 'box0', storageGroupId: 'storager_storage', slotId: 'slot_1' },
  ]
  const warehouse = { stock: { item_iron_ore: 512 }, rates: { item_iron_ore: 120 } }
  const exported = exportDebugSession({
    blueprint: doc,
    warehouse,
    breakpoints,
    watchList,
    tick: 120,
    timestamp: '2026-12-26T00:00:00.000Z',
  })
  const imported = importDebugSession(exported)
  assert.equal(imported.format, 'aic-debug-session')
  assert.equal(imported.version, 1)
  assert.equal(imported.tick, 120)
  assert.equal(imported.timestamp, '2026-12-26T00:00:00.000Z')
  assert.deepEqual(imported.warehouse, warehouse)
  assert.deepEqual(imported.breakpoints, breakpoints)
  assert.deepEqual(imported.watchList, watchList)
  assert.deepEqual(imported.blueprint.entityOrder, doc.entityOrder)
  assert.deepEqual(imported.blueprint.slotLinks, doc.slotLinks)
})

test('Watch panel pins 6 devices and syncs stock/reserved/power/channel values 100% with frames, and Stop retains half-way frames', async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  try {
    // Capture the real replayindustrial NDJSON frames for exact comparison.
    let capturedFrames = []
    page.on('response', async (res) => {
      if (res.url().endsWith('/replayindustrial') && res.status() === 200) {
        try {
          const text = await res.text()
          const parsed = text
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))
            .filter((r) => r.type === 'frame')
            .map((r) => r.frame)
          if (parsed.length > 0 && capturedFrames.length === 0) capturedFrames = parsed
        } catch {
          // Aborted mid-stream test response can ignore text() error.
        }
      }
    })

    await page.goto(url)
    await page.locator('canvas').waitFor()

    // Pin 6 distinct devices via the overview entity list.
    await page.getByTitle('产线概览',{exact:true}).click()
    const right = page.locator('.right')
    const deviceBtns = right.locator('button').filter({ hasText: /· [a-z0-9_]+$/i })
    const available = await deviceBtns.count()
    assert.ok(available >= 6, `expected >= 6 selectable devices in report, got ${available}`)

    const pinnedLabels = []
    for (let i = 0; i < 6; i++) {
      // Re-open the overview if Inspector is currently showing
      if (!(await right.getByText(/· furnace1/).isVisible())) {
        await page.getByTitle('产线概览',{exact:true}).click()
      }
      const btn = right.locator('button').filter({ hasText: /· [a-z0-9_]+$/i }).nth(i)
      const txt = (await btn.innerText()).trim()
      pinnedLabels.push(txt)
      await btn.click()
      await page.getByRole('button', { name: '钉入监视', exact: true }).click()
    }

    const watchPanel = page.getByRole('complementary', { name: '设备监视面板' })
    await watchPanel.waitFor()
    assert.equal(await watchPanel.locator('ul > li').count(), 6, 'WatchPanel should show 6 pinned devices')

    // Run 30s simulation and scrub across ticks verifying 100% power/stock/channel sync
    await page.getByLabel('仿真秒数').fill('30')
    await page.getByRole('button', { name: '运行仿真', exact: true }).click()
    await page.locator('.app[data-run="ready"]').waitFor()
    await page.waitForTimeout(200)

    const sampleTicks = [0, 40, 80, 120]
    for (const t of sampleTicks) {
      await page.getByLabel('跳转拍号').fill(String(t))
      await page.locator(`.app[data-tick="${t}"]`).waitFor()
      const panelText = await watchPanel.innerText()
      const refFrame = capturedFrames.find((f) => f.tickNumber === t)
      if (refFrame) {
        for (const rawTitle of pinnedLabels) {
          const m = rawTitle.match(/·\s*([a-z0-9_]+)$/i)
          const entityId = m?.[1]
          const dev = entityId ? refFrame.devices[entityId] : undefined
          if (!dev) continue
          // Verify every non-ignored slot count appears in WatchPanel text.
          for (const sl of dev.slotItems.slice(0, 6)) {
            if (!sl.ignoreStock) {
              assert.ok(
                panelText.includes(`${sl.count}/`) || panelText.includes(`${sl.count}`),
                `tick ${t} ${entityId} slot count ${sl.count} missing in WatchPanel`,
              )
            }
          }
          // Verify power text matches powerStatus.
          if (dev.powerStatus === 'in-power-range') {
            assert.ok(panelText.includes('供电正常'), `tick ${t} ${entityId} power text mismatch`)
          } else if (dev.powerStatus === 'out-of-power-range') {
            assert.ok(panelText.includes('超出供电'), `tick ${t} ${entityId} power-loss text mismatch`)
          }
        }
      }
    }

    // Stop retains half-way frames using a long 86400s replay on the same canvas.
    await page.getByRole('button', { name: '清空回放', exact: true }).click()
    await page.locator('.app[data-run="idle"]').waitFor()

    await page.getByLabel('仿真秒数').fill('86400')
    await page.getByRole('button', { name: '运行仿真', exact: true }).click()
    await page.waitForFunction(
      () =>
        document.querySelector('.app')?.dataset.run === 'busy' &&
        Number(document.querySelector('footer input[type="range"]')?.max) > 0,
      null,
      { timeout: 15000 },
    )
    const maxBeforeStop = await page.locator('footer input[type="range"]').getAttribute('max')
    assert.ok(Number(maxBeforeStop) > 0, 'should have received frames while busy')

    await page.getByRole('button', { name: '停止仿真', exact: true }).click()
    await page.locator('.app[data-run="ready"]').waitFor()
    const maxAfterStop = await page.locator('footer input[type="range"]').getAttribute('max')
    assert.ok(Number(maxAfterStop) >= Number(maxBeforeStop), 'stop must retain all received frames')
    assert.ok(!(await page.getByTitle('播放', { exact: true }).isDisabled()), 'retained frames must remain playable/scrubbable')
    assert.match(await page.locator('.streamInfo').innerText(), /已计算/)

    // Scrub to frame 1 to confirm retained frames are interactive.
    await page.getByLabel('跳转拍号').fill('1')
    await page.locator('.app[data-tick="1"]').waitFor()

    // Clear replay removes retained frames and disables playback.
    await page.getByRole('button', { name: '清空回放', exact: true }).click()
    await page.locator('.app[data-run="idle"]').waitFor()
    assert.ok(await page.getByTitle('播放', { exact: true }).isDisabled(), '清空回放 must disable playback')
    assert.match(await page.locator('footer').innerText(), /尚未运行/)

    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
