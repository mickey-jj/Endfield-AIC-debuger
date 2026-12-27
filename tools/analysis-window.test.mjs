import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Meter, computeWindowSummary, normalizeRunSummary } from '../frontend/src/apis/simulation/analysis.ts'

function fixture() {
  const entities = {
    machine: { definitionId: 'mill', config: {} },
    start: { definitionId: 'belt', config: {} },
    end: { definitionId: 'belt', config: {} },
  }
  const doc = { entityOrder: Object.keys(entities), entities, aicWarehouse: { cap: 2000 } }
  const c = {
    defs: {
      mill: { id: 'mill', tags: ['Producer'], powerDemand: 90, inspectors: [], storageSlotGroups: [] },
      belt: { id: 'belt', tags: [] },
    },
    recipeDefinitions: [],
    transportByDefinitionId: { belt: { isBelt: true, durationSeconds: 1 } },
  }
  const meter = new Meter(doc, c, [['start', 'end']], 4)
  function push(tickNumber, { occupied, off, moved } = {}) {
    meter.push({
      tickNumber,
      devices: {
        machine: {
          channelRecipes: { a: { isProgressing: !off } },
          slotItems: [],
          powerStatus: off ? 'out-of-power-range' : 'powered',
        },
        start: { slotItems: [] },
        end: { slotItems: occupied ? [{ count: 1 }] : [] },
      },
      commits: [{ id: 'machine', output: [['part', 1]], input: [['raw', 2]] }],
      warehouseStats: { items: { part: { warehouseCount: tickNumber } } },
      transfers: moved ? [{ sourceSlotId: 'entity:' + moved + '/node:0', amount: 1 }] : [],
    })
  }
  push(0)
  return { push, summary: meter.summary, window: (a, b) => computeWindowSummary(meter.summary, a, b) }
}

test('Adjacent (start,end] windows never double-count the boundary tick', () => {
  const f = fixture()
  for (let t = 1; t <= 8; t++) f.push(t, { off: t <= 4 })
  const a = f.window(0, 1)
  const b = f.window(2, 1)
  assert.equal(a.produced.part, 4)
  assert.equal(b.produced.part, 4)
  assert.equal(a.consumed.raw + b.consumed.raw, f.window(0, 2).consumed.raw)
  assert.equal(a.machineTicks.machine.power, 4)
  assert.equal(b.machineTicks.machine.active, 4)
  assert.equal(b.avgPowerKw, 90)
  assert.equal(a.avgPowerKw, 0)
  assert.equal(b.estimated, false)
  assert.equal(f.window(0.25, 2).produced.part, 7)
  assert.equal(f.window(0.25, 2).estimated, true)
  assert.equal(f.window(1, 1).produced.part, undefined)
  assert.equal(f.window(3, 4).startTick, 8)
  assert.equal(f.window(-5, 7).produced.part, 8)
})

test('Machine totals survive bucket merges and window stocks use selected endpoints', () => {
  const f = fixture()
  for (let t = 1; t <= 1600; t++) f.push(t, { off: t % 8 === 0 })
  assert.ok(f.summary.buckets.length <= 240)
  const span = f.window(10, 70)
  assert.deepEqual(span.machineTicks.machine, { active: 210, power: 30, starved: 0, blocked: 0 })
  const stock = span.warehouseForecast.part
  assert.equal(stock.startCount, 40)
  assert.equal(stock.endCount, 280)
  assert.equal(stock.etaSeconds, 430)
  assert.equal(stock.r2, 1)
  const short = f.window(10.25, 12.25).warehouseForecast.part
  assert.equal(short.startCount, 41)
  assert.equal(short.endCount, 49)
  assert.equal(short.etaSeconds, undefined)
  assert.equal(short.text, '观察不足 60 秒')
})

test('Segment head flow counts an item once, with window-local peak and prolonged dwell only', () => {
  const f = fixture()
  for (let t = 1; t <= 160; t++) {
    f.push(t, {
      moved: t === 4 ? 'start' : t === 8 ? 'end' : undefined,
      occupied: (t >= 4 && t < 8) || (t > 80 && t <= 90),
    })
  }
  const a = f.window(0, 20).segments[0]
  const b = f.window(20, 40).segments[0]
  assert.equal(a.totalMoved, 1)
  assert.equal(a.peakLoadPct, 6.67)
  assert.equal(a.stallTicks, 0)
  assert.equal(b.peakLoadPct, 0)
  assert.equal(b.stallTicks, 6)
  assert.equal(b.bottleneckCellId, 'end')
  assert.equal(a.totalMoved + b.totalMoved, f.summary.segments[0].totalMoved)
})

test('Summary-only backend keeps full-run energy and inventory without inventing device tracks', () => {
  const s = normalizeRunSummary({
    ticks: 480, rate: 4, energy: 3,
    warehouse: { ore: { start: 200, count: 80, infinite: false } },
  })
  const win = computeWindowSummary(s, 0, 120)
  assert.equal(win.avgPowerKw, 90)
  assert.equal(win.warehouseForecast.ore.etaSeconds, 80)
  assert.equal(computeWindowSummary(s, 60, 90).machineTicks, undefined)
})
