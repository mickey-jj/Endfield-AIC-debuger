import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalogSchema, manifestSchema } from '../frontend/src/api/model.ts'
import { classifyDeviceTick } from '../frontend/src/apis/simulation/deviceState.ts'
import { Meter, computeWindowSummary } from '../frontend/src/apis/simulation/analysis.ts'
import { ReplayIndustrialMessage } from '../frontend/src/apis/simulation/messages.ts'
import { diagnoseAdvice, formatMajorEvents } from '../frontend/src/pages/workbench/advisor.ts'
import { empty } from '../frontend/src/pages/workbench/demo.ts'
import { create, put, route } from '../frontend/src/pages/workbench/geometry.ts'

const url = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const originalFetch = globalThis.fetch
globalThis.fetch = (path, opts) =>
  typeof path === 'string' && path.startsWith('/') ? originalFetch(url + path, opts) : originalFetch(path, opts)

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

function fullBoxConfig(itemId = 'item_iron_powder', slotCap = 50) {
  const cfg = {}
  for (let i = 0; i < 6; i++) {
    cfg[`storageSlotGroups[${i}].slots[0].initialItemType`] = itemId
    cfg[`storageSlotGroups[${i}].slots[0].initialCount`] = slotCap
  }
  return cfg
}

async function runAndMeasure(doc, seconds) {
  const msg = new ReplayIndustrialMessage(doc, seconds, Math.floor(Math.random() * 100000) + 1, false, c)
  let meter
  let last
  let links = []
  const frames = []
  for await (const r of msg.records(undefined, true)) {
    if (r.type === 'rejected') {
      assert.fail('Simulation rejected: ' + r.issues.join('; '))
    }
    if (r.type === 'prepared') {
      links = r.links
      meter = new Meter(doc, c, r.links, r.rate)
    } else if (r.type === 'frame' || r.type === 'delta') {
      last = last && r.type === 'delta' ? { ...r.frame, devices: { ...last.devices, ...r.frame.devices } } : r.frame
      frames.push(last)
      meter.push(last)
    }
  }
  return { summary: meter.summary, frames, links, last }
}

test('Fixture 1: Two independent disconnected lines blocking simultaneously -> ZERO cross-line causal edges', async () => {
  let doc = empty('双独立产线同时堵塞', 'wuling_protocol_core')
  const entities = []

  // Line A (y = 0): iron ore -> furnaceA -> millA -> full boxA
  entities.push(
    makeDevice('feedA', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
  )
  for (const x of [1, 2, 3]) entities.push(makeDevice(`beltA_in_${x}`, 'belt_straight_1x1', x, 1, 0))
  entities.push(
    makeDevice('furnaceA', 'furnance_1', 4, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
      'storageSlotGroups[1].slots[0].initialItemType': 'item_iron_nugget',
      'storageSlotGroups[1].slots[0].initialCount': 47,
    }),
  )
  for (const x of [7, 8, 9]) entities.push(makeDevice(`beltA_mid_${x}`, 'belt_straight_1x1', x, 1, 0))
  entities.push(
    makeDevice('millA', 'grinder_1', 10, 0, 270, {
      channelRecipes: { default: 'r_crusher_iron_powder_from_iron_nugget_basic' },
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_nugget',
      'storageSlotGroups[0].slots[0].initialCount': 47,
      'storageSlotGroups[1].slots[0].initialItemType': 'item_iron_powder',
      'storageSlotGroups[1].slots[0].initialCount': 48,
    }),
  )
  for (const x of [13, 14, 15]) entities.push(makeDevice(`beltA_out_${x}`, 'belt_straight_1x1', x, 1, 0))
  entities.push(makeDevice('boxA', 'storager_1', 16, 0, 270, fullBoxConfig('item_iron_powder')))
  entities.push(makeDevice('powerA1', 'power_diffuser_1', 5, 4))
  entities.push(makeDevice('powerA2', 'power_diffuser_1', 13, 4))

  // Line B (y = 24, completely disconnected from Line A): quartz sand -> furnaceB -> millB -> full boxB
  const yB = 24
  entities.push(
    makeDevice('feedB', 'unloader_1', 0, yB, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_quartz_sand',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
  )
  for (const x of [1, 2, 3]) entities.push(makeDevice(`beltB_in_${x}`, 'belt_straight_1x1', x, yB + 1, 0))
  entities.push(
    makeDevice('furnaceB', 'furnance_1', 4, yB, 270, {
      channelRecipes: { default: 'r_furnace_quartz_glass_from_quartz_sand_basic' },
      'storageSlotGroups[1].slots[0].initialItemType': 'item_quartz_glass',
      'storageSlotGroups[1].slots[0].initialCount': 47,
    }),
  )
  for (const x of [7, 8, 9]) entities.push(makeDevice(`beltB_mid_${x}`, 'belt_straight_1x1', x, yB + 1, 0))
  entities.push(
    makeDevice('millB', 'grinder_1', 10, yB, 270, {
      channelRecipes: { default: 'r_crusher_quartz_powder_from_quartz_glass_basic' },
      'storageSlotGroups[0].slots[0].initialItemType': 'item_quartz_glass',
      'storageSlotGroups[0].slots[0].initialCount': 47,
      'storageSlotGroups[1].slots[0].initialItemType': 'item_quartz_powder',
      'storageSlotGroups[1].slots[0].initialCount': 48,
    }),
  )
  for (const x of [13, 14, 15]) entities.push(makeDevice(`beltB_out_${x}`, 'belt_straight_1x1', x, yB + 1, 0))
  entities.push(makeDevice('boxB', 'storager_1', 16, yB, 270, fullBoxConfig('item_quartz_powder')))
  entities.push(makeDevice('powerB1', 'power_diffuser_1', 5, yB + 4))
  entities.push(makeDevice('powerB2', 'power_diffuser_1', 13, yB + 4))

  doc = put(doc, entities)
  const { summary, links, frames } = await runAndMeasure(doc, 45)

  // Verify 0-error material balance vs raw commits
  const rawProduced = {}
  const rawConsumed = {}
  for (const f of frames) {
    for (const cm of f.commits ?? []) {
      for (const [k, n] of cm.output) rawProduced[k] = (rawProduced[k] ?? 0) + n
      for (const [k, n] of cm.input) rawConsumed[k] = (rawConsumed[k] ?? 0) + n
    }
  }
  assert.deepEqual({ ...summary.produced }, rawProduced, 'summary.produced must have 0 error vs raw commits')
  assert.deepEqual({ ...summary.consumed }, rawConsumed, 'summary.consumed must have 0 error vs raw commits')

  // Both lines must experience real simultaneous cascade blockage
  assert.ok(summary.machines.millA.blocked > 0, 'millA should block')
  assert.ok(summary.machines.furnaceA.blocked > 0, 'furnaceA should block')
  assert.ok(summary.machines.millB.blocked > 0, 'millB should block')
  assert.ok(summary.machines.furnaceB.blocked > 0, 'furnaceB should block')

  // Verify BOTH with explicit links AND with omitted links fallback
  for (const adviceList of [
    diagnoseAdvice(c, doc.entities, summary, links),
    diagnoseAdvice(c, doc.entities, summary),
  ]) {
    const cascadeAdvices = adviceList.filter((a) => a.id.startsWith('cascade-'))
    assert.equal(cascadeAdvices.length, 2, 'Expected 2 independent cascade root-cause diagnoses')

    const lineAAdvice = cascadeAdvices.find((a) => a.highlightChain?.nodeIds.includes('millA'))
    const lineBAdvice = cascadeAdvices.find((a) => a.highlightChain?.nodeIds.includes('millB'))
    assert.ok(lineAAdvice && lineBAdvice, 'Both Line A and Line B must be recalled')

    // Zero cross-line contamination in highlightChain OR text
    assert.ok(
      lineAAdvice.highlightChain.nodeIds.every((id) => !id.includes('B')),
      'Line A chain must contain ZERO Line B nodes: ' + JSON.stringify(lineAAdvice.highlightChain.nodeIds),
    )
    assert.ok(
      lineBAdvice.highlightChain.nodeIds.every((id) => !id.includes('A')),
      'Line B chain must contain ZERO Line A nodes: ' + JSON.stringify(lineBAdvice.highlightChain.nodeIds),
    )
    assert.ok(!lineAAdvice.cause.includes('millB') && !lineAAdvice.cause.includes('furnaceB'))
    assert.ok(!lineBAdvice.cause.includes('millA') && !lineBAdvice.cause.includes('furnaceA'))
    assert.ok(lineAAdvice.highlightChain.nodeIds.includes('furnaceA'))
    assert.ok(lineBAdvice.highlightChain.nodeIds.includes('furnaceB'))
  }
})

test('Fixture 2: Single-line 3-stage cascade backpressure -> 100% recall, exact temporal root cause and highlightChain', async () => {
  let doc = empty('单线三级连锁反堵', 'wuling_protocol_core')
  const entities = [
    makeDevice('feed', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
    makeDevice('stage1', 'furnance_1', 4, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
      'storageSlotGroups[1].slots[0].initialItemType': 'item_iron_nugget',
      'storageSlotGroups[1].slots[0].initialCount': 47,
    }),
    makeDevice('stage2', 'grinder_1', 10, 0, 270, {
      channelRecipes: { default: 'r_crusher_iron_powder_from_iron_nugget_basic' },
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_nugget',
      'storageSlotGroups[0].slots[0].initialCount': 47,
      'storageSlotGroups[1].slots[0].initialItemType': 'item_iron_powder',
      'storageSlotGroups[1].slots[0].initialCount': 47,
    }),
    // Stage 3 has dead-ended output so stage3 blocks first, then stage2, then stage1
    makeDevice('stage3', 'furnance_1', 16, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_powder_basic' },
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_powder',
      'storageSlotGroups[0].slots[0].initialCount': 47,
      'storageSlotGroups[1].slots[0].initialItemType': 'item_iron_nugget',
      'storageSlotGroups[1].slots[0].initialCount': 49,
    }),
    makeDevice('power1', 'power_diffuser_1', 5, 4),
    makeDevice('power2', 'power_diffuser_1', 13, 4),
    makeDevice('power3', 'power_diffuser_1', 17, 4),
  ]
  for (const x of [1, 2, 3]) entities.push(makeDevice(`b_0_${x}`, 'belt_straight_1x1', x, 1, 0))
  for (const x of [7, 8, 9]) entities.push(makeDevice(`b_1_${x}`, 'belt_straight_1x1', x, 1, 0))
  for (const x of [13, 14, 15]) entities.push(makeDevice(`b_2_${x}`, 'belt_straight_1x1', x, 1, 0))

  doc = put(doc, entities)
  const { summary, links } = await runAndMeasure(doc, 55)

  const t3 = summary.machines.stage3.faults.blocked?.tick
  const t2 = summary.machines.stage2.faults.blocked?.tick
  const t1 = summary.machines.stage1.faults.blocked?.tick
  assert.ok(t3 !== undefined && t2 !== undefined && t1 !== undefined, 'All 3 stages must block')
  assert.ok(t3 <= t2 && t2 <= t1, `Expected temporal order t3(${t3}) <= t2(${t2}) <= t1(${t1})`)

  const advices = diagnoseAdvice(c, doc.entities, summary, links)
  const cascade = advices.find((a) => a.id.startsWith('cascade-line-backpressure'))
  assert.ok(cascade, 'Must recall 3-stage cascade backpressure')
  assert.equal(cascade.entityId, 'stage3', 'Root cause must be downstream stage3')
  assert.equal(cascade.tick, t3)
  assert.ok(cascade.impactScore > 0)
  assert.ok((cascade.lostAmount ?? 0) > 0 && (cascade.lostPct ?? 0) > 0)
  assert.ok(cascade.highlightChain)
  assert.equal(cascade.highlightChain.rootId, 'stage3')
  for (const expectedId of ['stage3', 'stage2', 'stage1', 'b_1_8', 'b_2_14']) {
    assert.ok(
      cascade.highlightChain.nodeIds.includes(expectedId),
      `highlightChain missing ${expectedId}: ${JSON.stringify(cascade.highlightChain.nodeIds)}`,
    )
  }
})

test('Fixture 3: Liquid tank (liquid_storager_1) full -> detected accurately via generic container logic', async () => {
  let doc = empty('储液罐满载检测', 'wuling_protocol_core')
  // water_pump_1 at (0, 10) rot 270 outputs NORTH at (1, 10)->(1, 9)
  // liquid_storager_1 at (0, 4) rot 270 inputs SOUTH at (1, 7)->(1, 6)
  const pump = makeDevice('pump', 'water_pump_1', 0, 10, 270, {
    channelRecipes: { default: 'r_pump_water_basic' },
  })
  // Pre-fill 495 / 500 so tank crosses into full during simulation!
  const tank = makeDevice('tank', 'liquid_storager_1', 0, 4, 270, {
    'storageSlotGroups[0].slots[0].initialItemType': 'item_liquid_water',
    'storageSlotGroups[0].slots[0].initialCount': 495,
  })
  const pipes = route(c, new Map(), { x: 1, y: 9 }, { x: 1, y: 7 }, true, true)
  const power = makeDevice('power', 'power_diffuser_1', 4, 8)
  doc = put(doc, [pump, tank, ...pipes, power])

  const { summary, links, last } = await runAndMeasure(doc, 25)

  const tankState = classifyDeviceTick(
    c.defs.liquid_storager_1,
    last.devices.tank,
    c,
    last.tickNumber,
    doc.entities.tank.config,
  )
  assert.equal(tankState.isContainerFull, true, 'liquid_storager_1 must be classified as full')
  assert.equal(tankState.fillRatio, 1)

  const storageFullEvents = summary.events.filter((e) => e.kind === 'storage-full' && e.entityId === 'tank')
  assert.equal(storageFullEvents.length, 1, 'Meter must emit storage-full for liquid_storager_1')
  assert.equal(storageFullEvents[0].itemId, 'item_liquid_water')

  const formatted = formatMajorEvents(c, doc.entities, summary)
  const tankFormatted = formatted.find((f) => f.entityId === 'tank')
  assert.ok(tankFormatted && tankFormatted.title.includes('储液罐已满'), 'Formatted event must say 储液罐已满')

  const advices = diagnoseAdvice(c, doc.entities, summary, links)
  assert.ok(
    advices.some((a) => a.highlightChain?.rootId === 'tank'),
    'Advisor must identify full liquid_storager_1 as root cause',
  )
})

test('Fixture 4: Repeated power loss & restore 3 times -> all 3 occurrences tracked with start/end ticks', async () => {
  let doc = empty('三次反复断电恢复', 'wuling_protocol_core')
  const schedule = [
    { atMs: 4000, powered: false },
    { atMs: 8000, powered: true },
    { atMs: 12000, powered: false },
    { atMs: 16000, powered: true },
    { atMs: 20000, powered: false },
    { atMs: 24000, powered: true },
  ]
  const entities = [
    makeDevice('feed', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
    makeDevice('b1', 'belt_straight_1x1', 1, 1, 0),
    makeDevice('b2', 'belt_straight_1x1', 2, 1, 0),
    makeDevice('b3', 'belt_straight_1x1', 3, 1, 0),
    makeDevice('furnace', 'furnance_1', 4, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
      aicSchedule: schedule,
    }),
    makeDevice('b4', 'belt_straight_1x1', 7, 1, 0),
    makeDevice('box', 'storager_1', 8, 0, 270),
    makeDevice('power', 'power_diffuser_1', 5, 4),
  ]
  doc = put(doc, entities)

  const { summary } = await runAndMeasure(doc, 28)
  const losses = summary.events.filter((e) => e.kind === 'power-loss')
  const restores = summary.events.filter((e) => e.kind === 'power-restore')

  assert.equal(losses.length, 3, 'All 3 power-loss episodes must be recorded')
  assert.equal(restores.length, 3, 'All 3 power-restore events must be recorded')
  assert.deepEqual(
    losses.map((e) => [e.tick, e.endTick, e.occurrences]),
    [
      [16, 32, 1],
      [48, 64, 2],
      [80, 96, 3],
    ],
  )
  // 3 * (32 - 16) = 48 ticks unpowered
  assert.equal(summary.machines.furnace.power, 48)
})

test('100% state parity between classifyDeviceTick and Meter across single-channel, dual-channel, half-starved, and power-loss', async () => {
  // 1. Live single-channel + power-loss + half-starved parity check tick-by-tick against Meter
  let doc = empty('状态机双口径一致性', 'wuling_protocol_core')
  // furnance_1_liquid recipe with 2 ingredients -> provide only solid item, leave fluid disconnected (half-starved!)
  const liquidFurnaceRecipe = c.recipeDefinitions.find(
    (r) => (r.ownerDeviceId ?? r.machineId) === 'furnance_1_liquid' && r.inputs.length >= 2,
  )
  assert.ok(liquidFurnaceRecipe, 'Expected a 2-input furnance_1_liquid recipe in catalog')
  const solidInput = liquidFurnaceRecipe.inputs.find((i) => (c.itemDomains[i.itemId] ?? 1) === 1)
  const fluidInput = liquidFurnaceRecipe.inputs.find((i) => i.itemId !== solidInput.itemId)
  assert.ok(solidInput && fluidInput)

  // mix_pool_1 dual-channel: ch1 has initial ingredients in shared_input_buffer, ch2 configured with another recipe missing ingredients!
  const poolRecipes = c.recipeDefinitions.filter(
    (r) => (r.ownerDeviceId ?? r.machineId) === 'mix_pool_1' && r.inputs.length >= 1,
  )
  const rPool1 = poolRecipes[0]
  const rPool2 = poolRecipes.find(
    (r) =>
      r.id !== rPool1.id &&
      r.inputs.some((inp) => !rPool1.inputs.some((x) => x.itemId === inp.itemId)),
  )
  assert.ok(rPool1 && rPool2)
  const poolConfig = {
    channelRecipes: { ch1: rPool1.id, ch2: rPool2.id },
  }
  rPool1.inputs.forEach((inp, idx) => {
    poolConfig[`storageSlotGroups[0].slots[${idx}].initialItemType`] = inp.itemId
    poolConfig[`storageSlotGroups[0].slots[${idx}].initialCount`] = inp.amount * 4
  })

  const entities = [
    // Single-channel with scheduled power loss
    makeDevice('single', 'furnance_1', 0, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
      aicPowerOffAt: 3,
      aicRestoreAt: 5,
    }),
    // Half-starved 2-input machine: solid slot pre-loaded, fluid slot empty!
    makeDevice('halfStarved', 'furnance_1_liquid', 0, 8, 270, {
      channelRecipes: { default: liquidFurnaceRecipe.id },
      'storageSlotGroups[0].slots[0].initialItemType': solidInput.itemId,
      'storageSlotGroups[0].slots[0].initialCount': solidInput.amount * 5,
    }),
    // Dual-channel machine: ch1 progressing while ch2 is starved!
    makeDevice('dualPool', 'mix_pool_1', 10, 0, 270, poolConfig),
    makeDevice('power1', 'power_diffuser_1', 3, 4),
    makeDevice('power2', 'power_diffuser_1', 12, 6),
  ]
  doc = put(doc, entities)

  const { summary, frames } = await runAndMeasure(doc, 10)

  // Verify half-starved machine reports exact missing fluid item even though solid slot has count > 0!
  const halfSnap = frames[4].devices.halfStarved
  assert.ok(halfSnap.slotItems.some((s) => s.count > 0), 'Solid input slot is non-empty')
  const halfState = classifyDeviceTick(
    c.defs.furnance_1_liquid,
    halfSnap,
    c,
    4,
    doc.entities.halfStarved.config,
  )
  assert.equal(halfState.kind, 'starved')
  assert.ok(
    halfState.missingItemIds.includes(fluidInput.itemId),
    `Expected missing ${fluidInput.itemId}, got ${JSON.stringify(halfState.missingItemIds)}`,
  )
  assert.ok(!halfState.missingItemIds.includes(solidInput.itemId))

  // Verify dual-channel pool reports ch1 progressing AND ch2 starved simultaneously!
  const dualActiveAndStarvedFrame = frames.find(
    (f) => f.tickNumber > 0 && f.devices.dualPool.channelRecipes.ch1?.isProgressing,
  )
  assert.ok(dualActiveAndStarvedFrame, 'dualPool ch1 should progress')
  const dualState = classifyDeviceTick(
    c.defs.mix_pool_1,
    dualActiveAndStarvedFrame.devices.dualPool,
    c,
    dualActiveAndStarvedFrame.tickNumber,
    doc.entities.dualPool.config,
  )
  assert.equal(dualState.kind, 'starved', 'dualPool must detect ch2 starvation while ch1 runs')
  assert.equal(dualState.fault, 'starved')
  assert.ok(dualState.missingItemIds.length > 0)

  // Verify 100% tick-by-tick fault count parity between classifyDeviceTick and Meter across ALL 3 devices!
  for (const id of ['single', 'halfStarved', 'dualPool']) {
    const def = c.defs[doc.entities[id].definitionId]
    const cfg = doc.entities[id].config
    const counts = { power: 0, blocked: 0, starved: 0 }
    for (const f of frames) {
      if (f.tickNumber === 0) continue
      const st = classifyDeviceTick(def, f.devices[id], c, f.tickNumber, cfg)
      if (st.fault) counts[st.fault]++
    }
    assert.equal(summary.machines[id].power, counts.power, `${id} power parity`)
    assert.equal(summary.machines[id].blocked, counts.blocked, `${id} blocked parity`)
    assert.equal(summary.machines[id].starved, counts.starved, `${id} starved parity`)
  }
  assert.ok(summary.machines.single.power > 0 && summary.machines.single.starved > 0)
  assert.equal(summary.machines.halfStarved.starved, summary.ticks)
  assert.equal(summary.machines.dualPool.starved, summary.ticks)
})

test('50-cell continuous straight belt collapses to 1 LogisticsSegment with avg & peak load and steady-state window', async () => {
  let doc = empty('50格连续直带干线压缩', 'wuling_protocol_core')
  const entities = [
    makeDevice('feed', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
  ]
  for (let i = 1; i <= 50; i++) {
    entities.push(makeDevice(`belt_${i}`, 'belt_straight_1x1', i, 1, 0))
  }
  entities.push(makeDevice('sink', 'storager_1', 51, 0, 270))
  doc = put(doc, entities)

  const { summary } = await runAndMeasure(doc, 30)
  assert.equal(summary.segments.length, 1, '50 continuous belt cells must collapse to 1 LogisticsSegment')
  const seg = summary.segments[0]
  assert.equal(seg.cells.length, 50)
  assert.equal(seg.pipe, false)
  assert.equal(seg.capacityPerMin, 30)
  assert.ok(seg.totalMoved >= 14, `Expected >= 14 items moved, got ${seg.totalMoved}`)
  assert.ok(seg.avgLoadPct >= 90 && seg.avgLoadPct <= 100, `Unexpected avgLoadPct: ${seg.avgLoadPct}`)
  assert.ok(seg.peakLoadPct >= seg.avgLoadPct && seg.peakLoadPct <= 100, `Unexpected peakLoadPct: ${seg.peakLoadPct}`)
  assert.ok(seg.cells.includes(seg.bottleneckCellId))

  const win = computeWindowSummary(summary, 5, 25)
  assert.equal(win.segments.length, 1)
  assert.ok(win.durationSeconds === 20)
})

test('gas_pump_1 collection stats, byArea attribution, and Contract A/B (summaryOnly, traceEntityIds, gzip, BlueprintIndexEntry)', async () => {
  const { encodeJsonBody } = await import('../frontend/src/api/http.ts')
  const { combine } = await import('../frontend/src/pages/workbench/cases.ts')

  // 1. Contract B: both minimal legacy manifest entries and full BlueprintIndexEntry parse cleanly
  const parsedManifest = manifestSchema.parse({
    names: {},
    tracks: {},
    art: {},
    library: [
      { url: 'blueprints/demo.json', name: '三线精炼与粉碎', count: 43, baseId: 'wuling_protocol_core', fixture: false },
      {
        id: 'bp-unit-iron',
        name: '精炼炉标准单元',
        url: 'generated/unit-iron.json',
        baseId: 'wuling_protocol_core',
        category: 'unit',
        author: 'AIC',
        tags: ['紧凑'],
        width: 12,
        height: 6,
        entityCount: 15,
        count: 15,
        fixture: false,
        machineCount: 1,
        wireCount: 6,
        powerDemandKw: 50,
        mainInputs: ['item_iron_ore'],
        mainOutputs: ['item_iron_nugget'],
        thumbSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"></svg>',
      },
    ],
  })
  assert.equal(parsedManifest.library[0].id, 'blueprints/demo.json')
  assert.equal(parsedManifest.library[0].category, 'mechanism')
  assert.equal(parsedManifest.library[0].entityCount, 43)
  assert.equal(parsedManifest.library[1].category, 'unit')
  assert.equal(parsedManifest.library[1].id, 'bp-unit-iron')

  // 2. gas_pump_1 + multi-area combine() attribution
  let gasBase = empty('气矿基地', 'wuling_protocol_core')
  gasBase = put(gasBase, [
    makeDevice('vent0', 'aic_gas_vent', 1, 1, 0, { itemId: 'item_gas_inert', ratePerMin: 60 }),
    makeDevice('pump0', 'gas_pump_1', 0, 0, 270),
    makeDevice('power0', 'power_diffuser_1', 4, 1),
  ])
  let smeltBase = empty('精炼基地', 'wuling_protocol_core')
  smeltBase = put(smeltBase, [
    makeDevice('feedS', 'unloader_1', 0, 0, 270, {
      'storageSlotGroups[0].slots[0].initialItemType': 'item_iron_ore',
      'storageSlotGroups[0].slots[0].ignoreStock': true,
      'storageSlotGroups[0].slots[0].initialCount': 1,
    }),
    makeDevice('beltS1', 'belt_straight_1x1', 1, 1, 0),
    makeDevice('furnS', 'furnance_1', 2, 0, 270, {
      channelRecipes: { default: 'r_furnace_iron_nugget_from_iron_ore_basic' },
    }),
    makeDevice('powerS', 'power_diffuser_1', 3, 4),
  ])
  const combined = combine(c, [gasBase, smeltBase])
  const { summary: combSummary } = await runAndMeasure(combined, 10)
  const pumpId = combined.aicAreas[0].ids.find((id) => combined.entities[id].definitionId === 'gas_pump_1')
  assert.ok(pumpId)
  assert.equal(combSummary.machines[pumpId].producer, true, 'gas_pump_1 must be marked as producer')
  assert.ok((combSummary.machines[pumpId].produced.item_gas_inert ?? 0) > 0, 'gas_pump_1 collection tracked')
  assert.ok(combSummary.machines[pumpId].active > 0)
  assert.ok((combSummary.byArea['精炼基地'].produced.item_iron_nugget ?? 0) > 0, 'byArea tracks smeltBase output')

  // 3. Contract A: gzip encoding helper, summaryOnly, and traceEntityIds
  const gz = await encodeJsonBody({ hello: 'world' }, true)
  assert.equal(gz.headers['Content-Encoding'], 'gzip')
  const furnId = combined.aicAreas[1].ids.find((id) => combined.entities[id].definitionId === 'furnance_1')
  const tracedMsg = new ReplayIndustrialMessage(combined, 6, 991, false, c, {
    traceEntityIds: [furnId],
    compress: true,
  })
  let sawTrace = false
  for await (const rec of tracedMsg.records(undefined, true)) {
    if ((rec.type === 'frame' || rec.type === 'delta') && rec.frame.traces?.[furnId]?.length) {
      sawTrace = true
    }
  }
  assert.ok(sawTrace, 'Expected per-tick arbitration trace for requested traceEntityIds')

  const sumOnlyRes = await new ReplayIndustrialMessage(combined, 6, 992, false, c, {
    summaryOnly: true,
  }).send()
  assert.notEqual(sumOnlyRes.verdict, 'Rejected')
  assert.ok(sumOnlyRes.summary)
  assert.equal(sumOnlyRes.summary.ticks, 24)
  assert.ok((sumOnlyRes.summary.produced.item_iron_nugget ?? 0) > 0)
})
