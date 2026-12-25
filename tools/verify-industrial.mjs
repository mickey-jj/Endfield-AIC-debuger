import fs from "node:fs"
import path from "node:path"
import {spawnSync} from "node:child_process"
import {createHash} from "node:crypto"
import {isDeepStrictEqual} from "node:util"
import {runBlueprintSimulation,loadBlueprintFromFile,createRegistryContract} from "../.local/reference.mjs"
import {digest,commit} from "../runtime/industrial.mjs"
const root="godot/industrial"
const names=fs.readdirSync(root,{recursive:true}).map(p=>p.replaceAll("\\","/")).filter(p=>p.endsWith(".json")&&!p.endsWith("index.json")&&/^(blueprints|fixtures)\//.test(p)).sort()
const tag=Number(process.argv[2]??0), count=Number(process.argv[3]??1)
if(names.length!==59) throw Error("Unexpected corpus size: "+names.length)
const registry=createRegistryContract()
const tmp=".local/checked-"+tag
const log=tmp+".jsonl"
fs.writeFileSync(log,"")
const env={...process.env,AIC_NODE:process.execPath,AIC_DENSE_SCRIPT:path.resolve("runtime/industrial.mjs")}
let failures=0
for(const [i,file] of names.entries()){
 if(i%count!==tag)continue
 const row={file,commit,seconds:file.startsWith("blueprints/")?210:120}
 try{
  const bp=loadBlueprintFromFile(root+"/"+file)
  row.entities=bp.entityOrder.length
  fs.writeFileSync(tmp+".request",JSON.stringify({revision:i,seconds:row.seconds,blueprint:JSON.parse(fs.readFileSync(root+"/"+file))}))
  fs.rmSync(tmp+".response",{force:true})
  const cp=spawnSync(env.AIC_BRIDGE_JAVA||"java",["-Xmx1g","-cp",env.AIC_BRIDGE_CLASSPATH||["runtime/aic-debugger.jar","runtime/lib/*"].join(path.delimiter),"services.system.api.LocalMain","SimulateIndustrialMessage",tmp+".request",tmp+".response"],{env,timeout:300000,windowsHide:true})
  if(cp.status!==0)throw Error(String(cp.error||cp.stderr))
  const result=JSON.parse(fs.readFileSync(tmp+".response"))
  if(result.message)throw Error(result.message)
  const native=result.nativeTopology
  if(!native||native.error)throw Error(native?.error??"Scala topology missing")
  if(native.entityCount!==row.entities||!["physicalConnectionCount","runtimeNodeCount","transferEdgeCount"].every(key=>Number.isSafeInteger(native[key])&&native[key]>=0))throw Error("Scala topology summary mismatch")
  row.nativeTopology=native
  if(result.revision!==i||result.commit!==commit||result.entityCount!==row.entities)throw Error("identity mismatch")
  row.runtimeEntities=result.runtimeCount
  row.topology=result.topologyIssues
  row.runtime=result.runtimeIssues
  row.transfers=result.transfers
  let n=0,last
  const ref=await runBlueprintSimulation({registry,blueprint:bp,engineKind:"factorio-dense",maxDurationSeconds:row.seconds,onFrame(frame){
   if(Object.keys(frame.devices).length!==row.runtimeEntities || row.runtimeEntities<row.entities)throw Error("incomplete reference at "+frame.tickNumber)
   const checksum=digest(frame,Object.keys(frame.devices).sort())
   if(checksum!==result.hashes[n])throw Error("first differing tick "+frame.tickNumber+" expected "+checksum+" got "+result.hashes[n])
   last=frame
   n++
  }})
  row.frames=n
  row.states=n*row.runtimeEntities
  if(n!==result.hashes.length||!isDeepStrictEqual(JSON.parse(JSON.stringify(last)),result.frame))throw Error("final response differs")
  row.sha256=createHash("sha256").update(result.hashes.join("")).digest("hex")
  row.matched=true
  if(row.topology||row.runtime)row.issues=result.issues.slice(0,2)
 }catch(e){row.error=String(e);failures++}
 fs.appendFileSync(log,JSON.stringify(row)+"\n");console.log(file,row.error||row.states)
}
process.exitCode=failures?1:0
