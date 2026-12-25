import {build} from "esbuild"
import fs from "node:fs"
import path from "node:path"
fs.mkdirSync(".local",{recursive:true})
const root=path.resolve("vendor/IndustrialPlanner/src")
const common={bundle:true,platform:"node",format:"esm",target:"node22",alias:{"@":root}}
await build({...common,entryPoints:["tools/industrial.ts"],outfile:"runtime/industrial.mjs",metafile:true})
await build({...common,entryPoints:["tools/verify-industrial-region.ts"],outfile:".local/region.mjs"})
const {registry}=await import("../runtime/industrial.mjs")
await build({...common,entryPoints:["tools/dense-static-catalog.ts"],outfile:".local/static-catalog.mjs"})
const {staticCatalog}=await import("../.local/static-catalog.mjs")
fs.mkdirSync("backend/src/main/resources",{recursive:true})
fs.writeFileSync("backend/src/main/resources/dense-static-catalog.json",JSON.stringify(staticCatalog(registry)))
const defs=Object.fromEntries(registry.entityDefinitions.map(d=>[d.id,{
  size:{x:d.footprint.width,y:d.footprint.height},ports:d.portGroups.flatMap(g=>g.ports.map(p=>({id:g.id+":"+p.id,edge:p.edge,type:g.direction})))
}]))
fs.writeFileSync("godot/industrial/registry.json",JSON.stringify(defs))
fs.copyFileSync("node_modules/mobx/LICENSE","runtime/MOBX-LICENSE.txt")
fs.copyFileSync("vendor/IndustrialPlanner/LICENSE","runtime/INDUSTRIALPLANNER-LICENSE.txt")
await import('./build-reference.mjs')

