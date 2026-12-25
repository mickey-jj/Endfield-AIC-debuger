// The oracle supplies a snapshot immediately before each recipe phase.
// Scala consumes the snapshot and independently computes the complete next state.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { delimiter } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { FactorioDenseSimulationKernel } from "@/simulation/factorio-dense/factorio-dense-simulation-kernel";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createRegistryContract } from "@/registry";
import { createHeadlessWorkspace } from "@/tests/simulation/blueprint-runner";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

import { inputForTransport } from "./dense-stage-input";

const continuous = process.env.AIC_DENSE_CONTINUOUS === "1";
const file = process.argv[2] ?? "godot/industrial/fixtures/converger-priority/1-5-9.schema7.json";
const ticks = Number(process.argv[3] ?? 120);
if (!Number.isSafeInteger(ticks) || ticks < 1) throw Error("Expected a positive tick count");
type Kernel = FactorioDenseSimulationKernel & Record<string,any>;
const phases = [
  ["advanceRunning","advanceRunningRecipes"],["settleWaiting","settleWaitingRecipes"],["startIdle","startIdleRecipes"]
] as const;

function snapshot(kernel: Kernel) {
  return {
    storage:Array.from(kernel.state.slotCounts,(count,index)=>({
      item:kernel.state.slotItemIndexes[index],count,reserved:kernel.state.slotReserved[index]
    })),
    componentItems:Array.from(kernel.state.componentItemIndexes),
    channelStates:Array.from(kernel.channelStates as Uint8Array,(state,index)=>({
      state:["idle","running","waiting-output"][state],
      recipeIndex:kernel.channelRecipeIndexes[index],
      progressTicks:kernel.channelProgressTicks[index],
      runId:kernel.channelRunIds[index],
      reservations:kernel.channelReservations[index]??null,
      inputItems:kernel.channelInputItems[index]??null
    })),
    nextRecipeRunId:kernel.nextRecipeRunId
  };
}
function inputFor(kernel: Kernel) {
  const layout=kernel.layout, programs=kernel.recipePrograms, env=programs.environment;
  const channels=programs.channels.map((c:any)=>({
    index:c.index,deviceIndex:c.deviceIndex,channelId:c.channelId,startPolicy:c.startPolicy,
    ingredientSlotIndexes:Array.from(c.ingredientSlotIndexes),productSlotIndexes:Array.from(c.productSlotIndexes),
    candidates:c.candidates.map((recipe:any)=>({
      recipeId:recipe.recipeId,recipeType:recipe.recipeType,durationTicks:recipe.durationTicks,
      inputs:recipe.inputs,outputs:recipe.outputs,probability:recipe.probability,
      environmentProviderIndex:recipe.environmentBinding.providerIndex,warehouseOutput:recipe.warehouseOutput,
      warehouseSubmit:recipe.warehouseSubmit,powerOutput:recipe.powerOutput
    })),
    producer:c.producer,consumptionChannel:c.consumptionChannel,projectionChannel:c.projectionChannel,
    transportPeriodTicks:c.transportPeriodTicks
  }));
  const signals={
    devices:layout.dictionary.deviceIds.map((_,index)=>({
      hasPower:kernel.hasDevicePower(index),transferPhase:kernel.isDeviceTransferPhase(index),
      consumptionAuthorized:kernel.isDeviceConsumptionAuthorized(index),
      allowDuplicateRecipesAcrossChannels:kernel.requireDevice(index).allowDuplicateRecipesAcrossChannels??false
    })),
    requestedRecipeIndexes:channels.map((c:any)=>{
      const machine=kernel.stateMachineByChannel[c.index];
      return machine<0 ? -1 : kernel.stateRecipeIndexes[machine][kernel.deviceStates.indexes[machine]]??-1;
    }),
    environmentSatisfied:programs.channels.map((c:any)=>c.candidates.map((r:any)=>env.satisfied(r.environmentBinding))),
    providerDemand:Array.from(env.providerDemand),
    wholeSecondTick:(kernel.tickNumber-1)%kernel.topology.standardTickRate===0
  };
  const integerCapacity=(n:number) => Number.isFinite(n) ? Math.min(n,2147483647) : -1;
  return {
    tick:kernel.tickNumber,standardTickRate:kernel.topology.standardTickRate,
    channels,startChannelIndexes:Array.from(programs.startChannelIndexes),state:snapshot(kernel),signals,
    slotStorage:Array.from(layout.slotStorageIndexes),slotNodeIndexes:Array.from(layout.slotNodeIndexes),
    slotLocks:Array.from(layout.slotLockItemIndexes),slotDomains:Array.from(layout.slotDomainFlags),
    itemDomains:Array.from(layout.itemDomainFlags),slotCapacityGroups:Array.from(layout.slotCapacityGroupIndexes),
    capacityGroupStorage:Array.from(layout.capacityGroupLimits,(_,idx)=>Array.from(
      layout.capacityGroupSlotIndexes.slice(layout.capacityGroupSlotOffsets[idx],layout.capacityGroupSlotOffsets[idx+1]))),
    capacityGroupLimits:Array.from(layout.capacityGroupLimits,integerCapacity),
    warehouseSlots:Array.from(kernel.warehouseSlotIndexesByItemIndex),
    components:layout.dictionary.componentIds.map((_,idx)=>Array.from(layout.componentSlotIndexes.slice(
      layout.componentSlotOffsets[idx],layout.componentSlotOffsets[idx+1]))),
    storageComponent:Array.from(layout.slotTransportComponentIndexes),
    slotIgnoreStock:layout.dictionary.slotIds.map((_,idx)=>kernel.state.resolveEffectiveIgnoreStock(idx)),
    slotCapacities:Array.from(layout.slotCapacities,integerCapacity),
    warehouseCapacities:layout.dictionary.slotIds.map((_,idx)=>{
      const c=kernel.resolveWarehouseCapacityForStorage(idx,layout.slotStorageIndexes[idx]);
      return c===null?null:integerCapacity(c);
    }),
    deviceSlotIndexes:layout.dictionary.deviceIds.map((_,device)=>
      Array.from(layout.deviceNodeIndexes.slice(layout.deviceNodeOffsets[device],layout.deviceNodeOffsets[device+1]))
        .flatMap(node=>Array.from(layout.nodeSlotIndexes.slice(layout.nodeSlotOffsets[node],layout.nodeSlotOffsets[node+1])))),
    randomValues:[] as number[],signalsAfterTransitions:[],regionalDepositsEnabled:false,
    deriveConsumptionAuthorization:continuous,
    environment:continuous?{
      conditionsByChannel:programs.channels.map((channel:any)=>channel.candidates.map((r:any)=>Array.from(r.environmentBinding.conditions))),
      coverageByProvider:env.providers.map((provider:any)=>Array.from(provider.conditions))
    }:undefined
  };
}
let finalTransport: {input:ReturnType<typeof inputForTransport>, moves:unknown[], cursors:number[],devicePeriods:number[],edgeIds:readonly string[],slotIds:readonly string[], sources:{slot:number,item:number,itemsPerMinute:number}[]} | undefined;
if (continuous) {
  const proto = FactorioDenseSimulationKernel.prototype as unknown as Record<string,any>;
  const upstream = proto.moveExternalTransfers;
  proto.moveExternalTransfers = function(this:Kernel, output:Record<string,any>) {
    const seed = inputForTransport(this);
    upstream.call(this,output);
    finalTransport = {input:seed,
      moves:output.edgeIndexes.map((edge:number,i:number)=>({
        edge,source:output.sourceSlotIndexes[i],target:output.targetSlotIndexes[i],item:output.itemIndexes[i]
      })),
      cursors:Array.from(this.state.routingCursors),devicePeriods:Array.from(this.deviceTransportPeriods),
      edgeIds:this.layout.dictionary.edgeIds,slotIds:this.layout.dictionary.slotIds,
      sources:Array.from(this.cheatSourcesBySlotIndex as Map<number,{itemIndex:number,itemsPerMinute:number}>,
        ([slot,rule])=>({slot,item:rule.itemIndex,itemsPerMinute:rule.itemsPerMinute}))
    };
  };
}
let staged: {phase:string,input:ReturnType<typeof inputFor>,expected:ReturnType<typeof snapshot>}[]=[];
const raw = FactorioDenseSimulationKernel.prototype as unknown as Record<string,any>;
for(const [phase,method] of phases){
  const upstream=raw[method];
  raw[method]=function(this:Kernel){
    const input=inputFor(this);
    const rng=this.recipeRandom;
    const next=rng.next;
    rng.next=function(){
      const sample=next.call(rng);
      input.randomValues.push(sample);
      return sample;
    };
    try{upstream.call(this);}
    finally{rng.next=next;}
    staged.push({phase,input,expected:snapshot(this)});
  };
}

const java = process.env.AIC_BRIDGE_JAVA ?? "java";
const cp = process.env.AIC_DENSE_SCALA_CP ?? ["runtime/aic-debugger.jar","runtime/lib/*"].join(delimiter);
const child=spawn(java,["-Xmx1g","-cp",cp,continuous?"services.simulation.dense.DenseKernelTraceJsonl":"services.simulation.dense.DenseRecipeJsonl"],{stdio:["pipe","pipe","inherit"],windowsHide:true});
const exited=once(child,"close");
child.stdin.on("error",()=>{});
const reader=createInterface({input:child.stdout})[Symbol.asyncIterator]();
const bp=loadBlueprintFromFile(file);
const host=createSimulationHost(createHeadlessWorkspace(createWorldDocumentFromBlueprint(bp),createRegistryContract()),
  {engineKind:"factorio-dense",workerMode:"runtime"});
let compared=0;
try {
  const start=await host.internalActions.refreshFromCurrentDocument();
  if(start.status!=="started") throw Error(start.error??"Topology failed");
  for(let tick=1;tick<=ticks;tick++){
    staged=[];
    await host.internalActions.syncToTick(tick);
    if(staged.length!==3||!staged.every(entry=>entry.input.tick===tick)) throw Error("Incomplete reference at "+tick);
    if (continuous) {
      if (!finalTransport || finalTransport.input.tick !== tick-1) throw Error("Missing transport");
      if (tick === 1) {
        const seed = staged[0].input;
        const transport={...finalTransport.input,storage:seed.state.storage,componentItems:seed.state.componentItems};
        const payload = {
          state:{transport,recipeTickInput:seed,randomSeed:0x6d2b79f5,randomDrawLimit:null},
          devicePeriods:finalTransport.devicePeriods,sources:finalTransport.sources,ticks,
          admission:{
            admissionRules:transport.admissionRules,admissionCounters:transport.admissionCounters,
            admissionTargets:transport.admissionTargets,admissionSources:transport.admissionSources
          }
        };
        if (process.env.AIC_DENSE_DUMP_INITIAL) {
          // 仅导出上游首拍初始快照，供 Scala 装配结果逐字段对照。
          writeFileSync(process.env.AIC_DENSE_DUMP_INITIAL, JSON.stringify(payload));
          console.log(JSON.stringify({dumped:process.env.AIC_DENSE_DUMP_INITIAL,ticks}));
          process.exit(0);
        }
        child.stdin.end(JSON.stringify(payload)+"\n");
      }
      const line=await reader.next();
      if(line.done)throw Error("Missing Scala frame "+tick);
      const got=JSON.parse(line.value);
      const expected=JSON.parse(JSON.stringify({tick,state:staged[2].expected,moves:finalTransport.moves,cursors:finalTransport.cursors}));
      if(!isDeepStrictEqual(expected,got)){
        const state=expected.state.storage;
        const slot=state.findIndex((value:unknown,index:number)=>!isDeepStrictEqual(value,got.state?.storage?.[index]));
        const movements=expected.moves;
        const offset=movements.findIndex((value:unknown,index:number)=>!isDeepStrictEqual(value,got.moves?.[index]));
        const edge=offset<0?undefined:(got.moves?.[offset]??movements[offset])?.edge;
        const detail={slot:finalTransport.slotIds[slot],edge:edge===undefined?undefined:finalTransport.edgeIds[edge]};
        writeFileSync(process.env.AIC_DENSE_DIFF_FILE ?? ".local/dense-continuous-difference.json",JSON.stringify({file,tick,detail,expected,actual:got}));
        throw Error("Continuous difference at "+tick+" "+(got.error??JSON.stringify(detail)));
      }
      compared++;
      continue;
    }
    for(const entry of staged){
      child.stdin.write(JSON.stringify({phase:entry.phase,input:entry.input})+"\n");
      const line=await reader.next();
      if(line.done) throw Error("Scala exited");
      const got=JSON.parse(line.value);
      const expected=JSON.parse(JSON.stringify(entry.expected));
      if(!isDeepStrictEqual(expected,got)){
        writeFileSync(".local/dense-recipe-difference.json",JSON.stringify({file,...entry,actual:got}));
        throw Error("Recipe difference at "+tick+" "+entry.phase+" "+(got.error??""));
      }
      compared++;
    }
  }
  console.log(JSON.stringify({file,ticks,compared,continuous,matched:true}));
} finally {
  child.stdin.end();
  host.dispose();
  await exited;
}

