import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AnalyzeIndustrialMessage } from '../frontend/src/apis/analysis/AnalyzeIndustrialMessage.ts'
import { GetAnalysisCapabilitiesMessage } from '../frontend/src/apis/analysis/GetAnalysisCapabilitiesMessage.ts'
import { analysisResponseSchema } from '../frontend/src/api/analysis.ts'
import { example } from '../frontend/src/pages/workbench/demo.ts'

const base = process.env.AIC_URL ?? 'http://127.0.0.1:18790'
const nativeFetch = globalThis.fetch
globalThis.fetch = (path, init) => nativeFetch(new URL(path, base), init)
const input = {
  protocolVersion: 1, runId: 'check-v1', revision: 73, seconds: 12, strictBase: false,
  powerChanges: [{device:'furnace0',atMs:2000,powered:false}],
  blueprint: example(), sections: ['run'],
}
async function post(path, body) {
  return fetch('/api/'+path, {
    method:'POST', headers:{'Content-Type':'application/json', Origin:base}, body:JSON.stringify(body),
  })
}

test('Independent analysis reports only the supported protocol and run section', async () => {
  const caps = await new GetAnalysisCapabilitiesMessage().send()
  assert.deepEqual(caps,{protocolVersion:1,blueprintSchemaVersion:7,source:'dense-replay',sections:{run:1}})
})

test('Manifest matches the original complete-frame replay, including explicit power schedule', async () => {
  const raw = structuredClone(input)
  raw.blueprint.entities.furnace0.config.extension = { future: 7 }
  const msg = new AnalyzeIndustrialMessage(raw)
  raw.blueprint.entityOrder.reverse()
  assert.deepEqual(msg.input.blueprint.entityOrder,input.blueprint.entityOrder)
  assert.equal(msg.input.blueprint.entities.furnace0.config.extension.future,7)
  const report = await msg.send()
  assert.equal(report.status,'complete',JSON.stringify(report))
  const response = await post('replayindustrial',{...msg.input,diagnostics:true})
  const records=(await response.text()).trim().split('\n').map(row=>JSON.parse(row))
  const header=records[0], complete=records.at(-1)
  assert.equal(header.type,'prepared')
  assert.equal(complete.type,'complete')
  assert.ok(complete.transfers>0)
  assert.deepEqual(report.sections.run.data, {
    verdict:header.verdict,strictBase:false,seconds:12,rate:header.rate,firstTick:0,
    lastTick:header.lastTick,frameCount:records.length-2,totalTransfers:complete.transfers,
    entityCount:input.blueprint.entityOrder.length,
  })
  assert.deepEqual(report.issues,header.issues)
  assert.equal(report.runId,input.runId)
  assert.equal(report.revision,73)
  const broken=structuredClone(report)
  broken.sections.run.data.frameCount--
  assert.equal(analysisResponseSchema.safeParse(broken).success,false)
  assert.equal(analysisResponseSchema.safeParse({...report,status:'rejected',issues:['failed']}).success,false)
  const signal=AbortSignal.abort()
  await assert.rejects(msg.send(signal),{name:'AbortError'})
  globalThis.fetch = async () => Response.json({...report, revision:74})
  try { await assert.rejects(msg.send(),/不属于本次运行/) }
  finally { globalThis.fetch = (path,init) => nativeFetch(new URL(path,base),init) }
})

test('Protocol and simulation rejections cannot publish a partial section', async () => {
  for (const override of [
    {protocolVersion:2}, {sections:['run','production']}, {sections:['run','run']}, {sections:[]},
    {blueprint:{...input.blueprint,schemaVersion:6}}, {blueprint:{...input.blueprint,entityOrder:[]}},
    {seconds:0}, {powerChanges:[{device:'absent',atMs:1,powered:true}]}, {strictBase:true},
  ]) {
    const r=await post('analyzeindustrial',{...input,...override})
    assert.equal(r.status,200)
    const report=analysisResponseSchema.parse(await r.json())
    assert.equal(report.status,'rejected',JSON.stringify(override))
    assert.deepEqual(report.sections,{})
    assert.equal(report.revision,input.revision)
    assert.equal(report.runId,input.runId)
  }
  const {strictBase,...incomplete}=input
  assert.equal((await post('analyzeindustrial',incomplete)).status,400)
  assert.equal((await post('analyzeindustrial',{...input,powerChanges:[{device:'a'}]})).status,400)
})
