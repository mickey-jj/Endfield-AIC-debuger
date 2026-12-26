import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { bounds, overlap } from '../frontend/src/pages/workbench/geometry.ts'
import { blueprintSchema } from '../frontend/src/api/model.ts'
import { c, lock } from './terminal/layout.mjs'
import { device, link } from './storage-scenes.mjs'
import { targets, generate } from './terminal/generate.mjs'

const plans = JSON.parse(readFileSync('tools/terminal/plans.json'))
const base = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const raw = new Set(
  [
    'originium_ore',
    'quartz_sand',
    'iron_ore',
    'copper_ore',
    'xiranite_powder',
    'plant_moss_1',
    'plant_moss_2',
    'plant_moss_3',
    'plant_grass_1',
    'plant_grass_2',
    'plant_bbflower_1',
    'corp_strawberry_1',
    'corp_sugarcane_1',
    'corp_canolaflower_1',
    'corp_potato_1',
    'ranch_milk_1',
    'ranch_milk_2',
    'plant_sp_1',
    'plant_sp_2',
    'byproduct_potato_1',
    'byproduct_bean_1',
    'muck_feces_1',
  ].map((s) => 'item_' + s),
)
function check(doc) {
  blueprintSchema.parse(doc)
  const nodes = Object.values(doc.entities)
  const m = doc.aicMeta.terminal
  const recipe = c.recipeDefinitions.find((r) => r.id === doc.aicMeta.recipeId)
  assert.equal(doc.entities[m.finalId].definitionId, recipe.machineId)
  const product = recipe.outputs.find((o) => o.itemId === doc.aicMeta.mainOutputs[0])
  assert.equal(m.rate, (product.amount * 60) / recipe.durationSeconds)
  assert.equal(overlap(c, nodes), undefined)
  const { w, h } = bounds(c, nodes)
  assert.equal(w * h, m.area)
  const inputs = nodes.filter((e) => e.definitionId === 'unloader_1')
  assert.equal(inputs.length, m.pickups)
  assert.equal(inputs.length, doc.slotLinks.length)
  assert.ok(inputs.filter((e) => !raw.has(e.config[lock])).length <= 1)
  for (const e of inputs) {
    const id = e.config[lock]
    assert.ok(raw.has(id) || id === 'item_xiranite_enr_heng')
    const link = doc.slotLinks.find((l) => l.source.entityId === e.id)
    assert.equal(link.target.entityId, 'warehouse')
    assert.equal(link.target.slotId, id)
    assert.equal(doc.aicWarehouse.stock[id], 90000)
  }
  for (const e of nodes) {
    assert.ok(!e.definitionId.startsWith('cheat_'))
    assert.ok(!Object.keys(e.config).some((k) => /ignoreStock|initialCount|initialItemType/.test(k)))
  }
  assert.ok(!Object.hasOwn(doc.aicWarehouse.stock, doc.aicMeta.mainOutputs[0]))
  if (m.mode === 'buffer') {
    const b = m.branch
    assert.ok(b && b.itemId !== doc.aicMeta.mainOutputs[0] && !doc.aicWarehouse.stock[b.itemId])
    assert.notEqual(b.sinkId, m.sinkId)
    const splitter = doc.entities[b.splitterId]
    assert.equal(splitter.config.customPortPriorityGroups, true)
    assert.deepEqual(Object.values(splitter.config.portPriorityGroups).sort(), [1, 9, 9])
    const recipes = Object.values(doc.entities[b.producerId].config.channelRecipes)
    assert.ok(
      c.recipeDefinitions.some((r) => recipes.includes(r.id) && r.outputs.some((o) => o.itemId === b.itemId)),
    )
  }
}
async function post(name, blueprint, extra = {}) {
  const response = await fetch(base + '/api/' + name, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: 77, blueprint, ...extra }),
  })
  assert.equal(response.status, 200)
  return response
}

// Only in this test: a higher-priority finite delivery occupies a merge
// until ~780 s. After it drains, the second pickup starts taking batteries
// out of the same warehouse. No stock edits or restarts during the replay.
function delayedWithdrawal(doc, output) {
  const delay = 'item_iron_ore'
  doc.aicWarehouse.stock[delay] = 390
  const add = (id, kind, x, y, config = {}, rotation = 0) => {
    doc.entities[id] = device(id, kind, x + 20, y, config, rotation)
    doc.entityOrder.push(id)
  }
  add('timer', 'unloader_1', 1, 0, { [lock]: delay })
  add('withdraw', 'unloader_1', 4, 1, { [lock]: output }, 90)
  link(doc, 'timer', delay)
  link(doc, 'withdraw', output)
  add('timerLine', 'belt_straight_1x1', 2, 1, {}, 90)
  add('withdrawLine', 'belt_straight_1x1', 3, 2, {}, 180)
  add('merge', 'log_converger', 2, 2, {
    customPortPriorityGroups: true,
    portPriorityGroups: { 'item_input:in_n': 1, 'item_input:in_e': 9 },
  })
  add('outLine', 'belt_straight_1x1', 2, 3, {}, 90)
  add('outLine2', 'belt_straight_1x1', 2, 4, {}, 90)
  add('distribute', 'log_splitter', 2, 5)
  add('left', 'storager_1', -1, 4, {}, 90)
  add('right', 'storager_1', 3, 4, {}, 270)
  add('power', 'power_diffuser_1', 2, 8)
}
async function verify(doc, full) {
  const {
    terminal: t,
    recipeId,
    mainOutputs: [output],
  } = doc.aicMeta
  const { blueprint, message } = await (await post('normalizeindustrialblueprint', doc)).json()
  assert.ok(blueprint, message)
  assert.deepEqual(blueprint.entityOrder, doc.entityOrder)
  assert.deepEqual(blueprint.slotLinks, doc.slotLinks)
  const recovery = full === 'recover'
  const b = t.branch
  if (recovery) delayedWithdrawal(blueprint, output)
  if (full) blueprint.aicWarehouse.stock[output] = recovery ? 89998 : 90000
  const seconds = recovery ? 1140 : full ? b.seconds : b ? Math.max(doc.aicRunSeconds, 480) : doc.aicRunSeconds
  assert.ok(seconds >= 120)
  const response = await post('replayindustrial', blueprint, { seconds, compact: true, intern: true })
  const lines = createInterface({ input: Readable.fromWeb(response.body), crlfDelay: Infinity })
  let header,
    final,
    sink,
    count = -1,
    running = 0,
    start,
    producer,
    last,
    side = 0,
    previousSide,
    first,
    producing = false,
    saturated = false,
    released = false,
    done
  const window = 60 * c.standardTickRate
  for await (const line of lines) {
    if (!line) continue
    const rec = JSON.parse(line)
    assert.equal(rec.revision, 77)
    if (rec.type === 'prepared') {
      header = rec
      assert.equal(rec.verdict, 'Accepted', JSON.stringify(rec.issues))
    } else if (rec.type === 'frame' || rec.type === 'delta') {
      assert.ok(header && !done)
      const f = rec.frame
      assert.equal(f.tickNumber, ++count)
      const read = (id) => f.devices[f.aliases?.[id] ?? id]
      final = read(t.finalId) ?? final
      if (b) {
        sink = read(b.sinkId) ?? sink
        producer = read(b.producerId) ?? producer
      }
      for (const d of Object.values(f.devices)) assert.notEqual(d.powerStatus, 'out-of-power-range')
      last = f.warehouseStats.items[output]?.warehouseCount ?? 0
      if (full && !recovery) assert.equal(last, 90000)
      if (last === 90000) saturated = true
      if (recovery && first && last < 90000) released = true
      if (b) {
        side =
          (f.warehouseStats.items[b.itemId]?.warehouseCount ?? 0) +
          sink.slotItems.reduce((n, s) => n + (s.itemType === b.itemId ? s.count : 0), 0)
        if (side > 0 && !first) {
          first = count
          assert.ok(full && saturated && last === 90000, '主仓未满就转产，拍号 ' + count)
          assert.ok(count > window, '回堵前就转产')
        }
        if (first && Object.values(producer.channelRecipes).some((ch) => ch?.isProgressing)) producing = true
        if (count === header.lastTick - window) previousSide = side
      }
      if (count === header.lastTick - window) start = last
      if (
        count > header.lastTick - window &&
        Object.values(final.channelRecipes).some((ch) => ch?.recipeId === recipeId && ch.isProgressing)
      )
        running++
    } else if (rec.type === 'complete') done = rec
    else assert.equal(rec.type, 'progress', JSON.stringify(rec.issues))
  }
  assert.ok(done?.transfers > 0)
  assert.equal(count, seconds * c.standardTickRate)
  assert.equal(count, header.lastTick)
  if (full) {
    assert.ok(first && producing, '未触发分支生产')
    if (recovery) {
      assert.ok(released && last < 90000, '未腾出仓位')
      assert.equal(side, previousSide, '主线恢复后仍在分流')
      assert.equal(running, window, '腾出仓位后末机未恢复')
    } else {
      assert.equal(running, 0, '主仓满后末机仍在生产')
      assert.ok(side > previousSide, '分支未持续产出')
    }
    return b.itemId + ' 首次入库 ' + first / c.standardTickRate + ' 秒，末分钟 +' + (side - previousSide)
  }
  assert.ok(last > 0, '成品没有入仓')
  if (t.mode !== 'minimal') {
    assert.equal(running, window, '末机运行拍 ' + running + '/' + window)
    assert.equal(last - start, t.rate, '末分钟回仓 ' + (last - start) + '，应为 ' + t.rate)
  }
  return ''
}

const selected = targets.filter((key) => !process.argv[2] || key.includes(process.argv[2]))
assert.ok(selected.length > 0)
const jobs = []
for (const key of selected) {
  const docs = generate(key, plans)
  const [, a, p] = docs.map((d) => d.aicMeta.terminal)
  assert.ok(a.area <= p.area && p.pickups <= a.pickups)
  for (const d of docs) {
    check(d)
    jobs.push([d, false])
    if (d.aicMeta.terminal.mode === 'buffer') {
      jobs.push([d, true])
      if (key === 'proc_battery_1') jobs.push([d, 'recover'])
    }
  }
}
const total = jobs.length,
  failures = []
await Promise.all(
  Array.from({ length: 3 }, async () => {
    while (jobs.length) {
      const [doc, full] = jobs.shift()
      const title = doc.name + (full === 'recover' ? ' · 满仓再取货' : full ? ' · 90,000' : '')
      try {
        const result = await verify(doc, full)
        console.log('PASS', title, result)
      } catch (e) {
        failures.push(title + ' ' + e.message)
        console.error('FAIL', title, e.message)
      }
    }
  }),
)
assert.deepEqual(failures, [])
console.log('PASS', selected.length, '种终端产物', total, '个仿真工况')
