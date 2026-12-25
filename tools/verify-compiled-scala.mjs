import { readdirSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { delimiter } from "node:path";

const root="godot/industrial";
const selected=process.argv[2];
const files=readdirSync(root,{recursive:true}).map(file=>file.replaceAll("\\","/"))
  .filter(file=>/^(blueprints|fixtures)\//.test(file)&&file.endsWith(".json")&&!file.endsWith("/index.json")).sort();
const report=process.env.AIC_DENSE_REPORT_DIR??".local/scala-compiled-comparison";
const id=Number(process.env.AIC_DENSE_TRANSPORT_SHARD??0);
const count=Number(process.env.AIC_DENSE_TRANSPORT_SHARDS??1);
if (files.length!==59||!Number.isInteger(id)||!Number.isInteger(count)||id<0||id>=count)
  throw Error("Invalid corpus or shard selection");
mkdirSync(report,{recursive:true});
const resultFile=report+"/shard-"+id+".jsonl";
writeFileSync(resultFile,"");
let passed=0;
for(const [index,file] of files.entries()){
  if(index%count!==id||(selected&&!file.includes(selected)))continue;
  const ticks=file.startsWith("blueprints/")?840:480;
  const diff=report+"/file-"+index+".json";
  const child=spawnSync(process.execPath,[".local/compare-recipes.mjs",root+"/"+file,String(ticks)],{
    encoding:"utf8",windowsHide:true,timeout:300000,
    env:{...process.env,AIC_DENSE_CONTINUOUS:"1",AIC_DENSE_DIFF_FILE:diff,
      AIC_DENSE_SCALA_CP:process.env.AIC_DENSE_SCALA_CP??["runtime/aic-debugger.jar","runtime/lib/*"].join(delimiter)}
  });
  const matched=child.status===0;
  const error=child.error?.message??child.stderr?.split("\n").find(line=>line.startsWith("Error: "))?.trim();
  const row={file,ticks,matched,...(matched?{}:{error,differenceFile:diff})};
  appendFileSync(resultFile,JSON.stringify(row)+"\n");
  console.log(JSON.stringify(row));
  if(matched)passed++;else process.exitCode=1;
}
if(!passed)process.exitCode=1;
