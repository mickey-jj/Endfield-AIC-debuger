import { baseDoc, diagnose, isCore } from '../frontend/src/pages/workbench/bases.ts'
import { shoudun } from '../frontend/src/pages/workbench/shoudun.ts'
import { initialStack, transfer } from '../frontend/src/pages/workbench/transfer.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blueprintSchema, catalogSchema, resultSchema } from '../frontend/src/api/model.ts'
import {
  create,
  ports,
  occupancy,
  route,
  put,
  subgraph,
  duplicate,
  overlap,
} from '../frontend/src/pages/workbench/geometry.ts'
import { example } from '../frontend/src/pages/workbench/demo.ts'
import { capabilities } from '../frontend/src/pages/workbench/capabilities.ts'
import { snap } from '../frontend/src/pages/workbench/geometry.ts'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const c = catalogSchema.parse(read('backend/src/main/resources/dense-static-catalog.json'))
c.names = {}
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))
test('Full inspector, port binding and placement metadata survives parsing', () => {
  for (const def of read('backend/src/main/resources/dense-static-catalog.json').definitions) {
    for (const key of ['inspectors', 'portStorageBindings', 'placementBehaviors']) {
      assert.deepEqual(c.defs[def.id][key], def[key], def.id + ' ' + key)
    }
  }
  const storage = c.defs.storager_1
  assert.ok(storage.recipeChannels.some((x) => x.id === 'warehouse_submit'))
  assert.ok(!capabilities(storage).producer)
  assert.deepEqual(
    capabilities(storage).slots.map((s) => s.capacity),
    [50, 50, 50, 50, 50, 50],
  )
  assert.ok(ports(c, example().entities.box0).every((p) => p.stores.length === 6))
  for (const id of [
    'unloader_1',
    'loader_1',
    'liquid_storager_1',
    'gas_storager_1',
    'log_splitter',
    'power_diffuser_1',
  ]) {
    assert.ok(!capabilities(c.defs[id]).producer)
  }
})
test('Placement policies drive snapping and permitted overlaps', () => {
  const p = { x: 0, y: 0 },
    pipe = create('pipe_straight_1x1', p)
  assert.equal(overlap(c, [pipe, create('unloader_1', p)]), undefined)
  assert.ok(overlap(c, [pipe, create('storager_1', p)]))
  const source = create('belt_straight_1x1', { x: 0, y: -1 }, 90)
  const gate = snap(c, occupancy(c, [source]), create('log_admission', p))
  assert.deepEqual(ports(c, gate).find((t) => t.input).neighbor, source.position)
  const bus = create('log_hongs_bus', { x: 1, y: 0 })
  const port = snap(c, occupancy(c, [bus]), create('unloader_1', p))
  assert.equal(port.rotation, 90)
})
test('All 59 reference layouts, generated lines and demo satisfy the editor contract', () => {
  const files = read('dist/manifest.json').library
  assert.equal(files.filter(f => f.source === 'blueprints' || f.source === 'fixtures').length, 59)
  assert.equal(files.filter(f => f.source === 'terminal').length, 39 * 4)
  assert.equal(new Set(files.map(f => f.url)).size, files.length)
  for (const file of files) {
    const d = blueprintSchema.parse(read('dist/' + file.url))
    if (file.source === 'terminal') {
      const { branch, mode, summary } = file.terminal
      assert.equal(Boolean(branch), mode === 'buffer')
      assert.ok(!summary.includes('undefined'))
      if (branch) {
        assert.ok(d.entities[branch.producerId] && d.entities[branch.sinkId])
        assert.ok(d.entities[branch.splitterId].config.customPortPriorityGroups)
        assert.notEqual(branch.itemId, file.mainOutputs[0])
      }
    }
    assert.equal(file.count, d.entityOrder.length)
    assert.ok(d.entityOrder.every((id) => Object.hasOwn(c.defs, d.entities[id].definitionId)))
  }
  assert.equal(blueprintSchema.parse(example()).entityOrder.length, 43)
})
test('Furnace variant changes port count and rotation changes direction', () => {
  const e = example().entities.furnace0
  assert.equal(ports(c, e).length, 6)
  assert.deepEqual(
    ports(c, e).map((p) => p.dir),
    [3, 3, 3, 1, 1, 1],
  )
  assert.equal(ports(c, { ...e, definitionId: 'furnance_1_liquid' }).length, 8)
})
test('Every bend and both media connect to the preceding and next cell', () => {
  for (const pipe of [true, false])
    for (const vertical of [true, false])
      for (const x of [-4, 4])
        for (const y of [-4, 4]) {
          const path = route(c, new Map(), { x: 0, y: 0 }, { x, y }, pipe, vertical)
          assert.equal(path.length, 9)
          for (const [i, e] of path.entries()) {
            for (const p of ports(c, e)) {
              const other = path[i + (p.input ? -1 : 1)]
              if (other) assert.deepEqual(p.neighbor, other.position)
              assert.equal(p.pipe, pipe)
            }
          }
        }
})
test('Port drag excludes both machines, preserves explicit cell order', () => {
  const doc = example(),
    grid = occupancy(c, [doc.entities.furnace0, doc.entities.mill0])
  const es = route(c, grid, { x: 6, y: 1 }, { x: 10, y: 1 }, false, false)
  assert.deepEqual(
    es.map((e) => e.position.x),
    [7, 8, 9],
  )
  assert.ok(es.every((e) => e.rotation === 0))
  assert.equal(overlap(c, es), undefined)
  assert.ok(overlap(c, [...es, create('grinder_1', { x: 8, y: 1 })]))
})
test('Slot link copy, export and deletion preserve ownership', () => {
  const d = example()
  d.slotLinks = [
    { id: 'a', source: { entityId: 'feed0' }, target: { entityId: 'warehouse' } },
    { id: 'b', source: { entityId: 'feed0' }, target: { entityId: 'box1' } },
  ]
  const part = subgraph(d, ['feed0'])
  assert.equal(part.slotLinks.length, 1)
  const n = duplicate(d, part, { x: 22, y: 0 })
  assert.equal(n.doc.slotLinks[2].source.entityId, n.ids[0])
  assert.equal(n.doc.slotLinks[2].target.entityId, 'warehouse')
  assert.notEqual(n.doc.slotLinks[2].id, 'a')
  assert.equal(put(n.doc, [], ['feed0']).slotLinks.length, 1)
  assert.equal(d.slotLinks.length, 2)
})
test('Empty results cannot masquerade as a successful replay', () => {
  assert.equal(
    resultSchema.parse({ revision: 1, verdict: 'Rejected', issues: ['bad'], timeline: [] }).verdict,
    'Rejected',
  )
  assert.equal(
    resultSchema.safeParse({
      revision: 1,
      verdict: 'Accepted',
      frames: [],
      issues: [],
      rate: 4,
      stride: 1,
      transfers: 0,
      links: [],
    }).success,
    false,
  )
})
test('Initial slot transfers respect capacity, isolation, and zero without discarding stock', () => {
  const box = example().entities.box0
  const [a, b] = capabilities(c.defs.storager_1).slots
  const iron = 'item_iron_ore'
  const first = transfer(c, box, a, 47, iron).entity
  assert.equal(transfer(c, first, a, 9, iron).moved, 3)
  assert.equal(transfer(c, first, a, 0, iron).entity, undefined)
  assert.equal(transfer(c, first, a, 2, 'item_copper_ore').entity, undefined)
  assert.equal(transfer(c, first, b, 2, 'item_liquid_water').entity, undefined)
  const second = transfer(c, first, b, 6, iron).entity
  const reduced = transfer(c, second, a, 20).entity
  assert.equal(initialStack(reduced, a).count, 27)
  assert.equal(initialStack(reduced, b).count, 6)
  assert.equal(initialStack(transfer(c, reduced, a, 50).entity, a).item, '')
  assert.equal(initialStack(first, a).count, 47)
  assert.equal(initialStack(box, a).count, 0)
})
test('Transfers enforce gas, liquid and warehouse semantics', () => {
  for (const [def, item] of [
    ['liquid_storager_1', 'item_liquid_water'],
    ['gas_storager_1', 'item_gas_inert'],
  ]) {
    const e = create(def, { x: 0, y: 0 }, 0, 'tank')
    const [s] = capabilities(c.defs[def]).slots
    assert.equal(transfer(c, e, s, 501, item).moved, 500)
    assert.equal(transfer(c, e, s, 1, 'item_iron_ore').entity, undefined)
  }
  const ship = example().entities.feed0
  assert.equal(transfer(c, ship, capabilities(c.defs.unloader_1).slots[0], 1).entity, undefined)
})
test('Every base starts with one legal hub; Wuling uses edge-connected segments and port backs', () => {
  for (const b of c.baseDefinitions.filter((b) => !b.isDraft)) {
    const d = baseDoc(b.id)
    assert.equal(Object.values(d.entities).filter(isCore).length, 1)
    assert.deepEqual(diagnose(c, d, true), [], b.id)
  }
  const d = baseDoc('wuling_protocol_core')
  assert.ok(diagnose(c, put(d, [], ['source']), true).some((p) => p.id === 'bus1'))
  assert.ok(diagnose(c, put(d, [], ['bus1']), true).some((p) => p.id === 'feed0'))
  assert.ok(diagnose(c, put(d, [{ ...d.entities.feed0, rotation: 90 }]), true).some((p) => p.id === 'feed0'))
  assert.ok(
    diagnose(c, put(d, [create('loader_1', { x: 27, y: 11 }, 180, 'direct')]), true).some(
      (p) => p.id === 'direct',
    ),
  )
  assert.ok(
    diagnose(c, put(d, [create('log_hongs_bus', { x: 22, y: 4 }, 0, 'corner')]), true).some(
      (p) => p.id === 'corner',
    ),
  )
  assert.ok(
    !diagnose(c, put(d, [create('log_hongs_bus', { x: 22, y: 5 }, 0, 'edge')]), true).some(
      (p) => p.id === 'edge',
    ),
  )
  assert.ok(
    diagnose(c, put(d, [create('storager_1', { x: 79, y: 78 }, 0, 'edge')]), true).some(
      (p) => p.id === 'edge',
    ),
  )
  for (const mode of ['normal', 'full', 'drain']) assert.deepEqual(diagnose(c, shoudun(mode), false), [])
})
test('Conveyor and pipe can reverse straight or curved cells in place while retaining IDs', () => {
  for (const pipe of [false, true]) {
    const path = route(c, new Map(), { x: 0, y: 0 }, { x: 2, y: 2 }, pipe, false)
    const grid = occupancy(c, path)
    for (const e of path) {
      const [reversed] = route(c, grid, e.position, e.position, pipe, false)
      assert.equal(reversed.id, e.id)
      for (const p of ports(c, e))
        assert.ok(ports(c, reversed).some((q) => q.dir === p.dir && q.input !== p.input))
    }
    const reverse = route(c, grid, { x: 2, y: 2 }, { x: 0, y: 0 }, pipe, true)
    assert.deepEqual(
      reverse.map((e) => e.id),
      path.map((e) => e.id).reverse(),
    )
  }
})

import { builtinBlueprintGroups } from '../frontend/src/pages/workbench/blueprints.ts'
import { wulingCodes } from '../frontend/src/pages/workbench/wulingCodes.ts'
test('武陵各组仅收录同一作者当期图纸', () => {
  const library = read('godot/industrial/blueprints/index.json').folders.flatMap(f => f.blueprints).map(id => {
    const {name, baseId} = read('godot/industrial/blueprints/' + id + '.json')
    return {name, baseId, url:id}
  })
  const groups = builtinBlueprintGroups({library})
  assert.equal(groups.length, 2)
  for (const group of groups) {
    const author = group.id === 'builtin-bio-wuling' ? 'Bio-Hazard' : 'MR流星飞'
    assert.ok(group.sources.every(s => s.label.startsWith(author)))
  }
  assert.equal(groups.find(g => g.id === 'builtin-bio-wuling').sources.length, 5)
  assert.equal(groups.find(g => g.id === 'builtin-mr-wuling').sources.length, 3)
  assert.equal(builtinBlueprintGroups({library:library.filter(e => !e.name.includes('旧水坝'))})
    .some(g => g.id.endsWith('-mixed')), false)
  assert.equal(new Set(wulingCodes.map(([,code]) => code)).size, 17)
})

import { mrNovember, mrDecember } from '../frontend/src/pages/workbench/wulingCodes.ts'
test('流星飞两版分享码独立，首墩和景玉谷仅出现在十一月清单', () => {
  assert.equal(mrNovember.length, 14)
  assert.equal(mrDecember.length, 12)
  const extra = ([name]) => /首墩|景玉谷/.test(name)
  assert.equal(mrNovember.filter(extra).length, 3)
  assert.equal(mrDecember.filter(extra).length, 0)
})
