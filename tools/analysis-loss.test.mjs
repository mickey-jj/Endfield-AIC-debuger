import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lossByItem } from '../frontend/src/pages/workbench/analysis/loss.ts'

function fixture() {
  const c = {
    defs: { mill: { id:'mill', tags:['Producer'], recipeChannels:[{id:'main'}] } },
    recipeDefinitions: [{
      id:'crush', machineId:'mill', durationSeconds:2,
      outputs:[{itemId:'dust',amount:2}, {itemId:'powder',amount:1}, {itemId:'powder',amount:1}],
    }],
  }
  const e = { definitionId:'mill', config:{channelRecipes:{main:'crush'}} }
  const m = { producer:true, recipes:{crush:5}, produced:{powder:10}, active:40, starved:16, blocked:8, power:4 }
  const doc = { entities:{ a:e } }
  const s = { rate:4, ticks:80, machines:{a:m} }
  return { c, e, m, doc, s, run: () => lossByItem(c, doc, s, 'powder') }
}

test('Loss compares the same machines and product, including zero output, summing duplicate output legs once', () => {
  const {doc, s, m, e, run} = fixture()
  doc.entities.b = e
  s.machines.b = {...m, produced:{}, recipes:{}, active:0, starved:80, power:0, blocked:0}
  const {sources, total, counted} = run()
  assert.equal(counted, 2)
  assert.equal(sources[0].id, 'b')
  assert.deepEqual(total, { rated:40, actual:10, starved:24, blocked:2, power:1, residual:3 })
})

test('Mixed automatic and fixed producers keep observed totals separate from comparable totals', () => {
  const {doc,s,m,run} = fixture()
  doc.entities.b = {definitionId:'mill', config:{}}
  s.machines.b = {...m, produced:{powder:35}}
  const {sources,total,measured,counted} = run()
  assert.equal(counted,1)
  assert.equal(measured,45)
  assert.equal(total.actual,10)
  assert.equal(total.rated,20)
  assert.match(sources[1].reason,/自动/)
})

test('Concurrent channels, changed recipes, overlapping states and nonproducers are never charged', () => {
  const {c,m,run} = fixture()
  c.defs.mill.recipeChannels.push({id:'aux'})
  assert.equal(run().counted,0)
  c.defs.mill.recipeChannels.pop()
  m.recipes.other=1
  assert.equal(run().counted,0)
  m.recipes.other=0
  m.active=80
  assert.equal(run().counted,0)
  m.producer=false
  assert.equal(run().sources.length,0)
})

test('Excess output yields a signed residual, and excluded consumption recipes provide no rating', () => {
  const {m,c,run} = fixture()
  m.produced.powder=21
  const {total} = run()
  assert.equal(total.residual,-8)
  assert.equal(total.actual+total.residual+total.power+total.blocked+total.starved,total.rated)
  c.recipeDefinitions[0].tags=['ConsumptionChannelRecipe']
  assert.equal(run().counted,0)
})
