// Compare physical endpoints from the two separate compilers. The Scala
// compiler gets original documents and static entity definitions, not graphs.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { createRegistryContract } from "@/registry";
import { staticCatalog } from "./dense-static-catalog";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createHeadlessWorkspace } from "@/tests/simulation/blueprint-runner";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

const registry=createRegistryContract();
const root = "godot/industrial";
const paths=readdirSync(root,{recursive:true,encoding:"utf8"}).map(file=>file.replaceAll("\\","/"))
  .filter(file=>/^(blueprints|fixtures)\//.test(file)&&file.endsWith(".json")&&!file.endsWith("/index.json")).sort();
const filter=process.argv.slice(2).find(arg=>!arg.startsWith("--"));
if(paths.length!==59 || !paths.some(file=>file.includes(filter??""))) throw Error("Unexpected or empty blueprint selection");
const runtimeNodes=process.argv.includes("--runtime-nodes")||process.env.AIC_DENSE_RUNTIME_NODES==="1";
const report=runtimeNodes?".local/dense-runtime-nodes-comparison.jsonl":".local/dense-topology-comparison.jsonl";
const catalog=".local/dense-static-catalog.json";
const cp=process.env.AIC_DENSE_SCALA_CP??["runtime/aic-debugger.jar","runtime/lib/*"].join(delimiter);
writeFileSync(catalog,JSON.stringify(staticCatalog(registry)));
writeFileSync(report,"");
const scala=spawn(process.env.AIC_BRIDGE_JAVA??"java",
  ["-cp",cp,"services.simulation.dense.DenseTopologyJsonl",resolve(catalog),...(runtimeNodes?["--runtime-nodes"]:[])],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const exited=once(scala,"close");
const lines=createInterface({input:scala.stdout})[Symbol.asyncIterator]();
scala.stdin.on("error",()=>{});

function endpoint(id:string,group:string,port:string){return JSON.stringify([id,group,port]);}
const edgeKey=(source:string,target:string)=>source+" -> "+target;
for(const file of paths){
  if(filter&&!file.includes(filter))continue;
  const row={file};
  try{
    scala.stdin.write(resolve(root,file)+"\n");
    const line=await lines.next();
    if(line.done)throw Error("Scala exited");
    const result=JSON.parse(line.value);
    if(result.error)throw Error(result.error);
    const native=runtimeNodes?result.physical:result;
    const bp=loadBlueprintFromFile(resolve(root,file));
    const host=createSimulationHost(createHeadlessWorkspace(createWorldDocumentFromBlueprint(bp),registry),
      {engineKind:"factorio-dense",workerMode:"runtime"});
    try{
      const ready=await host.internalActions.refreshFromCurrentDocument();
      const graph=host.topology.getSnapshot();
      if(ready.status!=="started"||!graph)throw Error("Topology failed");
      const basePrefix="dense-base:"+bp.baseId+":";
      function sourceEntity(deviceId:string){
        const entity=graph!.devices[deviceId].sourceEntityId;
        const source=entity?.startsWith(basePrefix) ? entity.slice(basePrefix.length) : entity;
        return source && bp.entities[source] ? source : null;
      }
      function upstreamPort(id:string){
        const port=graph!.ports[id], source=sourceEntity(port.deviceId);
        return source ? endpoint(source,port.portGroupId,port.portDefinitionId) : null;
      }
      const expected=new Set(Object.values(graph.physicalConnections).flatMap(c=>{
        const source=upstreamPort(c.sourcePortId),target=upstreamPort(c.targetPortId);
        return source&&target?[edgeKey(source,target)]:[];
      }));
      function scalaPort(id:string){
        const p=native.ports[id];
        return endpoint(p.deviceId,p.portGroupId,p.portDefinitionId);
      }
      const actual=new Set<string>(native.connections.map((c:any)=>edgeKey(scalaPort(c.sourcePortId),scalaPort(c.targetPortId))));
      Object.assign(row,{expected:expected.size,actual:actual.size,
        missing:[...expected].filter(edge=>!actual.has(edge)).slice(0,5),
        extra:[...actual].filter(edge=>!expected.has(edge)).slice(0,5),
        matched:expected.size===actual.size&&[...expected].every(edge=>actual.has(edge))
      });
      if(runtimeNodes) {
        const runtime=result.runtime;
        function upstreamNode(id:string) {
          const n=graph!.nodes[id], source=sourceEntity(n.deviceId);
          return source?JSON.stringify([source,n.sourceStorageSlotGroupId,n.viewRole,n.slotIds.length]):null;
        }
        function scalaNode(id:string) {
          const n=runtime.nodes[id];
          return bp.entities[n.deviceId]?JSON.stringify([n.deviceId,n.sourceStorageSlotGroupId,n.viewRole,n.slotIds.length]):null;
        }
        const expectedNodes=graph.ordering.nodeOrder.map(upstreamNode).filter(Boolean).sort();
        const actualNodes=(runtime.nodeOrder as string[]).map(scalaNode).filter(Boolean).sort();
        const edgeMark=(sourceNode:string,targetNode:string,sourcePort:string,targetPort:string)=>JSON.stringify([sourceNode,targetNode,sourcePort,targetPort]);
        const expectedTransfer=Object.values(graph.transferEdges).flatMap(edge=>{
          const src=upstreamPort(edge.sourcePortId),dst=upstreamPort(edge.targetPortId);
          const srcNode=upstreamNode(edge.sourceNodeId),dstNode=upstreamNode(edge.targetNodeId);
          return src&&dst&&srcNode&&dstNode?[edgeMark(srcNode,dstNode,src,dst)]:[];
        }).sort();
        const actualTransfer=(runtime.edgeOrder as string[]).flatMap(id=>{
          const edge=runtime.transferEdges[id],srcNode=scalaNode(edge.sourceNodeId),dstNode=scalaNode(edge.targetNodeId);
          return srcNode&&dstNode?[edgeMark(srcNode,dstNode,scalaPort(edge.sourcePortId),scalaPort(edge.targetPortId))]:[];
        }).sort();
        const nodeMismatch=expectedNodes.length!==actualNodes.length||expectedNodes.some((n,i)=>n!==actualNodes[i]);
        const transferMismatch=expectedTransfer.length!==actualTransfer.length||expectedTransfer.some((e,i)=>e!==actualTransfer[i]);
        Object.assign(row,{expectedNodes:expectedNodes.length,actualNodes:actualNodes.length,
          missingNodes:expectedNodes.filter(n=>!actualNodes.includes(n)).slice(0,4),
          extraNodes:actualNodes.filter(n=>!expectedNodes.includes(n)).slice(0,4),
          expectedTransfer:expectedTransfer.length,actualTransfer:actualTransfer.length,
          matched:(row as {matched?:boolean}).matched&&!nodeMismatch&&!transferMismatch
        });
      }
    } finally { host.dispose(); }
  } catch(error){Object.assign(row,{error:String(error),matched:false});}
  appendFileSync(report,JSON.stringify(row)+"\n");
  console.log(JSON.stringify(row));
  if(!(row as {matched?:boolean}).matched)process.exitCode=1;
  if(scala.exitCode!==null)break;
}
scala.stdin.end();
const [code]=await exited;
if(code!==0)throw Error('Scala compiler exited with '+code);

