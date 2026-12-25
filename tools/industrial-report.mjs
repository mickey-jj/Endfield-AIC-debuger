import fs from "node:fs"
import {createHash} from "node:crypto"
const count=Number(process.argv[2]??1)
const rows=Array.from({length:count},(_,i)=>fs.readFileSync(".local/checked-"+i+".jsonl","utf8").trim().split(/\r?\n/).map(JSON.parse)).flat()
rows.sort((a,b)=>a.file.localeCompare(b.file))
const files=fs.readdirSync("godot/industrial",{recursive:true}).map(f=>f.replaceAll("\\","/")).filter(f=>/^(blueprints|fixtures)\//.test(f)&&f.endsWith(".json")&&!f.endsWith("index.json"))
if(files.length!==59||rows.length!==files.length||!files.every(f=>rows.some(row=>row.file===f)))throw Error("Missing or duplicate result")
const checksum=path=>createHash("sha256").update(fs.readFileSync(path)).digest("hex")
const verified=rows.every(r=>r.matched&&r.topology===0&&r.runtime===0&&r.frames>1&&r.runtimeEntities>=r.entities)
const groups=["blueprints/","fixtures/"].map(prefix=>{
 const sample=rows.filter(r=>r.file.startsWith(prefix))
 const sum=key=>sample.reduce((n,r)=>n+(r[key]??0),0)
 return {prefix,files:sample.length,seconds:[...new Set(sample.map(r=>r.seconds))],frames:sum("frames"),states:sum("states"),transfers:sum("transfers"),matched:sample.filter(r=>r.matched).length}
})
const report={verified,groups,jar:checksum("runtime/aic-debugger.jar"),engine:checksum("runtime/industrial.mjs"),results:rows}
fs.writeFileSync("docs/industrial-results.json",JSON.stringify(report,null,2)+"\n")
console.table(groups)
if(!verified)process.exitCode=1
