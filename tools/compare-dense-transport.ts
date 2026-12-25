// Instrumentation for the upstream test oracle. The Scala process receives the
// input captured immediately before transport and never receives its expected result.
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { delimiter } from "node:path";
import { FactorioDenseSimulationKernel } from "@/simulation/factorio-dense/factorio-dense-simulation-kernel";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createRegistryContract } from "@/registry";
import { createHeadlessWorkspace } from "@/tests/simulation/blueprint-runner";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

import { inputForTransport, copyStorage } from "./dense-stage-input";
type Kernel = FactorioDenseSimulationKernel;
type DenseInternals = {
  [key: string]: any;
};
const root = "godot/industrial";
const requestedTicks = process.argv[2] ?? "8";
const maxTicks = Number(requestedTicks);
const fullDuration = requestedTicks === "full";
const useStream = process.env.AIC_DENSE_TRANSPORT_STREAM === "1";
if (!fullDuration && (!Number.isSafeInteger(maxTicks) || maxTicks < 1)) throw Error("Expected a positive tick count");

const java = process.env.AIC_BRIDGE_JAVA ?? "java";
const classpath = process.env.AIC_DENSE_SCALA_CP ?? ["runtime/aic-debugger.jar","runtime/lib/*"].join(delimiter);
const implementation = process.env.AIC_DENSE_SCALA_MAIN ?? "services.simulation.dense.DenseTransportJsonl";
const scala = spawn(java,["-Xmx1g","-cp",classpath,implementation], {windowsHide:true, stdio:["pipe","pipe","inherit"]});
const processExited = new Promise<number|null>(resolve => scala.on("exit",resolve));
const lines = createInterface({input: scala.stdout})[Symbol.asyncIterator]();
scala.stdin.on("error", () => { /* read-side completion reports process errors */ });
async function send(payload:unknown): Promise<any> {
  scala.stdin.write(JSON.stringify(payload) + "\n");
  const line = await lines.next();
  if (line.done) throw Error("Scala exited with code " + await processExited);
  return JSON.parse(line.value);
}
const raw = FactorioDenseSimulationKernel.prototype as unknown as DenseInternals;
const upstreamTransport = raw.moveExternalTransfers;
let observation: {input:TransportInput,result:any,slotIds:readonly string[],edgeIds:readonly string[]} | undefined;
raw.moveExternalTransfers = function(output: DenseInternals) {
  const input = inputForTransport(this);
  upstreamTransport.call(this,output);
  observation = {
    input,
    result:{
      storage:copyStorage(this),cursors:Array.from(this.state.routingCursors),
      moves:output.edgeIndexes.map((edge:number,i:number) => ({
        edge,source:output.sourceSlotIndexes[i],target:output.targetSlotIndexes[i],item:output.itemIndexes[i]
      })),
      componentItems:Array.from(this.state.componentItemIndexes)
    },
    slotIds:this.layout.dictionary.slotIds,
    edgeIds:this.layout.dictionary.edgeIds
  };
};

mkdirSync(".local",{recursive:true});
const registry = createRegistryContract();
const files = readdirSync(root,{recursive:true,encoding:"utf8"}).map(file => file.replaceAll("\\","/"))
  .filter(file => /^(blueprints|fixtures)\//.test(file) && file.endsWith(".json") && !file.endsWith("/index.json")).sort();
if (files.length !== 59) throw Error("Unexpected corpus size " + files.length);
const shardCount = Number(process.env.AIC_DENSE_TRANSPORT_SHARDS ?? 1);
const shard = Number(process.env.AIC_DENSE_TRANSPORT_SHARD ?? 0);
if (!Number.isSafeInteger(shardCount) || !Number.isSafeInteger(shard) || shardCount < 1 || shard < 0 || shard >= shardCount) {
  throw Error("Invalid shard assignment");
}
const suffix = shardCount === 1 ? "" : "-" + shard;
const rows = [];
try {
  for (const [ordinal, file] of files.entries()) {
    if (ordinal % shardCount !== shard) continue;
    if (process.argv[3] && !file.includes(process.argv[3])) continue;
    const blueprint = loadBlueprintFromFile(root + "/" + file);
    const host = createSimulationHost(createHeadlessWorkspace(createWorldDocumentFromBlueprint(blueprint),registry),
      {engineKind:"factorio-dense",workerMode:"runtime"});
    const limit = fullDuration ? (file.startsWith("blueprints/") ? 840 : 480) : maxTicks;
    const row = {file, limit,ticks:0, matched:0, transfers:0, firstDifference:null as null | object, failure:null as null | string};
    try {
      const start = await host.internalActions.refreshFromCurrentDocument();
      if (start.status !== "started") throw Error(start.error ?? "Topological compilation failed");
      for (let tick = 1; tick <= limit; tick++) {
        observation = undefined;
        await host.internalActions.syncToTick(tick);
        const evidence = observation as typeof observation | {input:TransportInput,result:any,slotIds:readonly string[],edgeIds:readonly string[]};
        if (!evidence || evidence.input.tick !== tick - 1) throw Error("No upstream transport observation at tick " + tick);
        row.ticks++;
        if (useStream && tick === 1) {
          const response = await send({setup:evidence.input});
          if (!response.ready) throw Error(JSON.stringify(response));
        }
        const {tick:phase,storage,cursors,componentItems,admissionCounters,slotIgnoreStock}=evidence.input;
        const got = await send(useStream ? {frame:{tick:phase,storage,cursors,componentItems,admissionCounters,slotIgnoreStock}} : evidence.input);
        row.transfers += evidence.result.moves.length;
        if (isDeepStrictEqual(evidence.result,got)) row.matched++;
        else if (!row.firstDifference) {
          const difference = Object.keys(evidence.result).find(k => !isDeepStrictEqual(evidence.result[k],got[k]));
          const wantValues = difference ? evidence.result[difference] : [];
          const actualValues = difference ? got[difference] : undefined;
          const index = wantValues.findIndex((want:unknown,i:number) => !isDeepStrictEqual(want, actualValues?.[i]));
          row.firstDifference = {
            tick, field:difference,index,
            slot:difference==="storage" ? evidence.slotIds[index] : undefined,
            edge:difference==="moves" ? evidence.edgeIds[wantValues[index]?.edge] : undefined,
            expected:wantValues[index],actual:actualValues?.[index],error:got.error ?? got.message
          };
          writeFileSync(".local/dense-transport-first-difference" + suffix + ".json", JSON.stringify({file,...row.firstDifference,input:evidence.input}));
        }
      }
    } catch(e) { row.failure = String(e); }
    finally { host.dispose(); }
    rows.push(row);
    console.log(JSON.stringify(row));
    if (scala.exitCode !== null) break;
  }
} finally {
  scala.stdin.end();
  await processExited;
}
const success = rows.length > 0 && rows.every(row => row.ticks === row.limit && row.matched === row.ticks && !row.failure);
writeFileSync(".local/dense-transport-comparison" + suffix + ".json",JSON.stringify({
  stage:"transport",sharedInput:"upstream compiled topology and before-transport state",requestedTicks,success,rows
},null,2)+"\n");
if (!success) process.exitCode = 1;

