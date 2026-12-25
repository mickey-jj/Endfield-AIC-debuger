import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const root = "godot/industrial";
const files = readdirSync(root, {recursive:true}).map(path => path.replaceAll("\\", "/"))
  .filter(path => /^(blueprints|fixtures)\//.test(path) && path.endsWith(".json") && !path.endsWith("/index.json")).sort();
assert.equal(files.length, 59);
const folder = process.env.AIC_DENSE_REPORT_DIR ?? ".local/scala-compiled-comparison";
function readRows(paths) {
  const rows = paths.flatMap(path => readFileSync(path,"utf8").trim().split(/\r?\n/).map(line => JSON.parse(line)));
  rows.sort((a,b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  assert.deepEqual(rows.map(row => row.file), files, "Missing or duplicate blueprints");
  for (const row of rows) assert.equal(row.matched,true,row.file);
  return rows;
}
const nodes = readRows([".local/dense-runtime-nodes-comparison.jsonl"]);
const continuous = readRows(readdirSync(folder).filter(file => /^shard-\d+\.jsonl$/.test(file)).map(file => join(folder,file)));
for (const row of continuous) assert.equal(row.ticks, row.file.startsWith("blueprints/") ? 840 : 480);
for (const row of nodes) {
  for (const suffix of ["","Nodes","Transfer"]) {
    assert(Number.isSafeInteger(row["expected"+suffix]));
    assert.equal(row["expected"+suffix],row["actual"+suffix],row.file);
  }
}
function save(name, mode, rows, fields) {
  const sums = Object.fromEntries(fields.map(field => [field,rows.reduce((sum,row)=>sum+row[field],0)]));
  const summary = {mode,fileCount:rows.length,passed:rows.length,...sums};
  writeFileSync("docs/scala-"+name+"-results.json",JSON.stringify({...summary,rows},null,2)+"\n");
  console.log(summary);
}
save("nodes","independent-compilers-blueprint-entities-only",nodes,["actual","actualNodes","actualTransfer"]);
save("continuous","scala-continuous-from-precompiled-topology-and-initial-state",continuous,["ticks"]);
