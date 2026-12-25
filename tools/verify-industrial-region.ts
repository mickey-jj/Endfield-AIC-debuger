// Regional cross-check using the host contract from upstream regional-blueprint-runner.ts.
import fs from "node:fs"
import {createRegistryContract} from "@/registry"
import {createHeadlessWorkspace} from "@/tests/simulation/blueprint-runner"
import {createWorldDocumentFromBlueprint, loadBlueprintFromFile} from "@/tests/simulation/blueprint-test-helpers"
import {createWorldDocument} from "@/domain/document/world-document"
import {createSimulationHost} from "@/simulation/simulation-host"
import {readSimulationSnapshot} from "@/simulation/testkit"

const registry=createRegistryContract()
const root="godot/industrial/blueprints/"
const active="wuling_old_dam_construction_site"
const results=[]
for(const series of ["v1.7-bio-","v1.7-wuling-ultimate-"]){
  const files=fs.readdirSync(root).filter(f=>f.startsWith(series))
  const docs=files.map(f=>createWorldDocumentFromBlueprint(loadBlueprintFromFile(root+f)))
  const bases=registry.baseDefinitions.filter(d=>d.tag==="武陵"&&!d.isDraft)
  const byBase=new Map(bases.map(({id})=>[id,docs.find(d=>d.baseId===id)??createWorldDocument({baseId:id})]))
  const workspace=createHeadlessWorkspace(byBase.get(active)!,registry)
  const host=createSimulationHost({...workspace,
    app:{state:{settings:{regionalMultiBaseEnabled:true}}} as NonNullable<typeof workspace.app>,
    editor:{...workspace.editor!,queries:{readLatestBaseDocuments:async(ids:string[])=>ids.map(id=>byBase.get(id)!)} as unknown as NonNullable<typeof workspace.editor>["queries"]}
  },{engineKind:"factorio-dense",workerMode:"runtime"})
  try {
    await host.actions.start()
    const rate=host.queries.getDocumentRuntimeStatus()?.standardTickRate
    if(!rate||host.state.runningState!=="start") throw Error("Region failed to start")
    let transfers=0,diagnostics=0,first=null
    for(let t=0;t<=210*rate;t++){
      const result=await host.internalActions.syncToTick(t)
      const frame=readSimulationSnapshot(host)
      if(result.status!=="ready"||frame?.tickNumber!==t)throw Error("Unavailable frame "+t)
      transfers+=frame.transfers.length
      diagnostics+=frame.diagnostics.length
      if(first===null&&frame.transfers.length)first=t/rate
    }
    const report={files,active,seconds:210,frames:210*rate+1,transfers,first,diagnostics}
    console.log(report)
    results.push(report)
  } finally {host.dispose()}
}
fs.writeFileSync("docs/industrial-region.json",JSON.stringify(results,null,2)+"\n")

