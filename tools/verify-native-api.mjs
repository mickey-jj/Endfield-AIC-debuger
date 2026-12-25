import fs from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { delimiter } from "node:path";
import { strict as assert } from "node:assert";
fs.mkdirSync(".local", {recursive:true});
const baseline = JSON.parse(fs.readFileSync("docs/industrial-results.json"));
assert.equal(baseline.verified, true);
assert.equal(baseline.results.length, 59);
const files = fs.readdirSync("godot/industrial",{recursive:true}).map(file=>file.replaceAll("\\","/"))
  .filter(file=>/^(blueprints|fixtures)\//.test(file) && file.endsWith(".json") && !file.endsWith("/index.json"));
assert.deepEqual(baseline.results.map(row=>row.file).sort(),files.sort());
const queue = baseline.results.slice().sort((a,b)=>b.states-a.states);
const report = ".local/native-api-results.jsonl";
fs.writeFileSync(report,"");
async function worker(index) {
  const prefix = ".local/native-replay-" + index;
  for (let row; (row = queue.pop()); ) {
    try {
      const blueprint = JSON.parse(fs.readFileSync("godot/industrial/" + row.file));
      const request = {blueprint, seconds:row.seconds, revision:index};
      fs.writeFileSync(prefix+".in",JSON.stringify(request));
      fs.rmSync(prefix+".out",{force:true});
      const child=spawn(process.env.AIC_BRIDGE_JAVA || "java",["-XX:ActiveProcessorCount=4","-Xmx1800m","-cp",
        process.env.AIC_BRIDGE_CLASSPATH || ["runtime/aic-debugger.jar","runtime/lib/*"].join(delimiter),
        "services.system.api.LocalMain","SimulateIndustrialMessage",prefix+".in",prefix+".out"],
        {windowsHide:true,stdio:"inherit",timeout:300000});
      const [exit]=await once(child,"close");
      assert.equal(exit,0);
      const result=JSON.parse(fs.readFileSync(prefix+".out"));
      if (result.message) throw Error(result.message);
      assert.equal(result.implementation,"scala");
      assert.equal(result.commit,row.commit);
      assert.equal(result.revision,index);
      assert.equal(result.runtimeCount,row.runtimeEntities);
      assert.equal(result.entityCount,row.entities);
      assert.equal(result.hashes.length,row.frames);
      assert.equal(result.transfers,row.transfers);
      assert.equal(result.topologyIssues,row.topology);
      assert.equal(result.runtimeIssues,row.runtime);
      for (const [key,value] of Object.entries(row.nativeTopology))
        assert.equal(result.nativeTopology[key],value);
      const sha256=createHash("sha256").update(result.hashes.join("")).digest("hex");
      assert.equal(sha256,row.sha256);
      fs.appendFileSync(report,JSON.stringify({file:row.file,frames:row.frames,states:row.states,sha256,matched:true})+"\n");
    } catch(error) {
      fs.appendFileSync(report,JSON.stringify({file:row.file,matched:false,error:String(error)})+"\n");
      process.exitCode=1;
      console.error(row.file,String(error));
    }
  }
}
await Promise.all([0,1,2].map(worker));
const rows = fs.readFileSync(report,"utf8").trim().split(/\r?\n/).map(JSON.parse);
assert.equal(rows.length,files.length);
console.log("Scala API",rows.filter(row=>row.matched).length,"/",rows.length);
