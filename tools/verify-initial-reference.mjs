import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  createRegistryContract, loadBlueprintFromFile, createWorldDocumentFromBlueprint,
  compileSimulationTopology, compileFactorioDenseTopologyLayout, FactorioDenseSimulationKernel,
  collectPoweredEntityIds, SIMULATION_MODE
} from "../.local/reference.mjs";

// Only the original document and static registry are used. No Scala output is read.
const registry = createRegistryContract();
const catalog = JSON.parse(readFileSync("backend/src/main/resources/dense-static-catalog.json","utf8"));
const rules = catalog.routeRules;
function inspect(file) {
  const bp = loadBlueprintFromFile(resolve(file));
  const document = createWorldDocumentFromBlueprint(bp);
  const topology = compileSimulationTopology({
    document, registry, simulationMode: SIMULATION_MODE.singleBase,
    standardTickRate: 4, activeActivityIds: [],
    poweredEntityIds: collectPoweredEntityIds(document.entityOrder.map(id=>document.entities[id]),registry.entityDefinitions)
  });
  const layout = compileFactorioDenseTopologyLayout(topology, registry);
  const kernel = new FactorioDenseSimulationKernel(topology,layout,registry);
  const {deviceIds,slotIds,componentIds,edgeIds,itemIds} = layout.dictionary;
  const periods = deviceIds.map(id=>rules.devicePeriods[topology.devices[id].definitionId] ?? 0);
  assert.deepEqual(periods, Array.from(kernel.deviceTransportPeriods),file);
  const warehouse = Array.from(kernel.warehouseSlotIndexesByItemIndex)
    .flatMap((slot,i)=>slot<0 ? [] : [itemIds[i]]);
  assert.deepEqual(warehouse.sort(), [...catalog.rules.virtualWarehouseItems].sort(),file);
  const pipes = new Set(deviceIds.filter(id=>{
    const def = topology.devices[id].definitionId;
    return rules.strictLogisticsDefinitionIds.includes(def) && registry.queries.isPipeFamily(def);
  }));
  const adjacency = new Map([...pipes].map(id=>[id,[]]));
  for (const connection of Object.values(topology.physicalConnections)) {
    const a = topology.ports[connection.sourcePortId].deviceId;
    const b = topology.ports[connection.targetPortId].deviceId;
    if (pipes.has(a) && pipes.has(b)) {
      adjacency.get(a).push(b);
      adjacency.get(b).push(a);
    }
  }
  const components = [];
  for (const id of pipes) {
    const connected = new Set([id]);
    for (const current of connected) {
      pipes.delete(current);
      for (const next of adjacency.get(current)) connected.add(next);
    }
    components.push([...connected].sort());
  }
  assert.deepEqual(components.sort(),componentIds.map(id=>[...topology.transportComponents[id].deviceIds].sort()).sort(),file);
  const outgoing = new Map(), incoming = new Map();
  const lane = (node,port)=>JSON.stringify([node,port.kind,port.isPipe]);
  const edges = edgeIds.map((id,i)=>{
    const e = topology.transferEdges[id], from = topology.ports[e.sourcePortId], to = topology.ports[e.targetPortId];
    const source = lane(e.sourceNodeId,from), target = lane(e.targetNodeId,to);
    if (!outgoing.has(source)) outgoing.set(source,[]);
    if (!incoming.has(target)) incoming.set(target,[]);
    outgoing.get(source).push(i);
    incoming.get(target).push(i);
    return {source,target,from:from.priorityGroup,to:to.priorityGroup};
  });
  const laneByGroup = new Map(edges.map((edge,i)=>[layout.edgeTargetRoutingGroupIndexes[i],edge.target]));
  let competingEdges=0, waitingEdges=0;
  for (const [i,e] of edges.entries()) {
    const earlier = incoming.get(laneByGroup.get(layout.edgeTargetRoutingGroupIndexes[i])).filter(j=>edges[j].to<=e.to);
    const higher = outgoing.get(e.source).filter(j=>edges[j].from<e.from)
      .map(j=>kernel.edgePhysicalConnectionIndexes[j]);
    assert.equal(e.to,kernel.inputRoutingPriorityByEdgeIndex[i],file);
    assert.deepEqual(new Set(higher),new Set(kernel.higherPriorityPhysicalIndexesByEdgeIndex[i]),file);
    const group=layout.edgeTargetRoutingGroupIndexes[i];
    assert.deepEqual(earlier.length>1?earlier:[],Array.from(kernel.inputRoutingEdgeIndexesByGroupIndex.get(group)??[]),file);
    if (earlier.length>1) competingEdges++;
    if (higher.length) waitingEdges++;
  }
  const programs=kernel.recipePrograms;
  const conditionIndex = new Map();
  const conditions = [];
  const outputs = [];
  for (const channel of programs.channels) {
    const device = topology.devices[deviceIds[channel.deviceIndex]];
    for (const recipe of channel.candidates) {
      const row = Array.from(recipe.requiredEnvironmentItemIndexes, item => {
        const key = JSON.stringify([channel.deviceIndex,item]);
        if (!conditionIndex.has(key)) {
          conditionIndex.set(key,conditions.length);
          conditions.push({device,item});
        }
        return conditionIndex.get(key);
      });
      assert.deepEqual(row,Array.from(recipe.environmentBinding.conditions), file);
      if (recipe.environmentOutput) outputs.push({device,source:recipe.environmentOutput});
    }
  }
  function bounds(device) {
    const swap = device.rotation===90 || device.rotation===270;
    return {...device.position, width:swap?device.footprint.height:device.footprint.width,
      height:swap?device.footprint.width:device.footprint.height};
  }
  assert.equal(outputs.length, programs.environment.providers.length,file);
  outputs.forEach(({device,source},index)=>{
    const def=registry.queries.findEntityDefinition(device.definitionId);
    const range=def.ranges.find(r=>r.id===source.rangeId);
    const {x,y,width:w,height:h}=bounds(device);
    const r=range.localRect;
    const [dx,dy,width,height]=({
      0:[r.x,r.y,r.width,r.height],90:[w-r.y-r.height,r.x,r.height,r.width],
      180:[w-r.x-r.width,h-r.y-r.height,r.width,r.height],270:[r.y,h-r.x-r.width,r.height,r.width]
    })[device.rotation];
    const left=x+dx, top=y+dy, right=left+width, bottom=top+height;
    const provider=programs.environment.providers[index];
    assert.deepEqual({x:left,y:top,width,height},provider.snapshot.gridRect,file);
    const covered=conditions.flatMap(({device:receiver,item},i)=>{
      if(item!==source.itemIndex) return [];
      const rect=bounds(receiver);
      const hit=range.coverage==="contains"
        ? left<=rect.x && top<=rect.y && right>=rect.x+rect.width && bottom>=rect.y+rect.height
        : left<rect.x+rect.width && top<rect.y+rect.height && right>rect.x && bottom>rect.y;
      return hit?[i]:[];
    });
    assert.deepEqual(new Set(covered),new Set(provider.conditions),file);
  });
  return {file, slotCount:slotIds.length, pipeComponents:componentIds.length, warehouseSlots:warehouse.length,
    competingEdges, waitingEdges, edges:edges.length, recipeChannels:programs.channels.length,
    providers:programs.environment.providers.length, coverage:programs.environment.providers.reduce((n,p)=>n+p.conditions.length,0)};
}
const files = readdirSync("godot/industrial",{recursive:true}).map(f=>f.replaceAll("\\","/"))
  .filter(f=>/^(blueprints|fixtures)\//.test(f)&&f.endsWith(".json")&&!f.endsWith("/index.json")).sort();
assert.equal(files.length,59);
const rows = files.map(f=>inspect("godot/industrial/"+f));
writeFileSync("docs/industrial-initial-reference.json",JSON.stringify({source:"IndustrialPlanner 46b0491, direct topology without automatic base entities", rows},null,2)+"\n");
