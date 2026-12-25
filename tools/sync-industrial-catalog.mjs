// Preserve native port IDs and geometry. These four facilities use the opposite local orientation.
import fs from "node:fs"
import {registry} from "../runtime/industrial.mjs"
const file="godot/data/catalog.json"
const catalog=JSON.parse(fs.readFileSync(file))
const aliases={
  component_mc_1:"cmpt_mc_1",seedcollector_1:"seedcol_1",filling_powder_mc_1:"filling_pd_mc_1",
  tools_assebling_mc_1:"tools_asm_mc_1",transmuter_1:"transmuter_1_gastrans",transmuter_2:"transmuter_2_gastrans",
  log_pipe_converger:"pipe_converger",log_pipe_splitter:"pipe_splitter"
}
const opposite={NORTH:"South",SOUTH:"North",EAST:"West",WEST:"East"}
const machines=new Set(catalog.recipes.map(r=>r.facility))
for(const local of catalog.facilities){
  const source=registry.entityDefinitions.find(d=>d.id===(aliases[local.id]??local.id))
  if(machines.has(local.id)){
    const slots=source.storageSlotGroups.filter(g=>g.id!=="consume_buffer").flatMap(g=>g.slots)
    const capacities=new Set(slots.map(s=>s.capacity))
    if(capacities.size!==1)throw Error("Conflicting input/output capacities "+local.id)
    local.buffer??=slots[0].capacity
  }
  if(["log_splitter","log_converger","log_pipe_converger","log_pipe_splitter"].includes(local.id)){
    const ports=source.portGroups.flatMap(g=>[...g.ports].sort((a,b)=>a.roundRobinSeed-b.roundRobinSeed)
      .map(p=>local.ports.find(l=>l.side===opposite[p.edge]&&l.direction.toLowerCase()===g.direction)))
    if(ports.includes(undefined)||new Set(ports).size!==local.ports.length)throw Error(local.id)
    local.ports=ports
  }
}
fs.writeFileSync(file,JSON.stringify(catalog))
console.log("Updated input/output capacities",machines.size)
