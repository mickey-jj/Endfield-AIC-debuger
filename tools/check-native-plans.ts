import { spawnSync } from "node:child_process";
import { delimiter } from "node:path";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRegistryContract } from "@/registry";
import { BELT_TRANSPORT_DURATION_SECONDS, PIPE_TRANSPORT_DURATION_SECONDS } from "@/domain/registry";
import { RecipeItemDomainId, resolveRecipeItemDomainFlags } from "@/domain/shared/item-domain-flags";
import { FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND } from "@/simulation/contracts/tick-rate";
import { CONSUMPTION_RECIPE_TAG } from "@/shared/consumption-channel";
import { staticCatalog } from "./dense-static-catalog";

const registry = createRegistryContract();
const catalog = staticCatalog(registry);
const path = ".local/native-plan-catalog.json";
const transport = registry.entityDefinitions.filter(({id}) =>
  registry.queries.isBeltFamily(id) || registry.queries.isPipeFamily(id));
writeFileSync(path, JSON.stringify({
  ...catalog,
  itemDefinitions: registry.itemDefinitions,
  recipeDefinitions: registry.recipeDefinitions,
  standardTickRate: FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND,
  consumptionRecipeTag: CONSUMPTION_RECIPE_TAG,
  domainFlagsByPlaceholder: Object.fromEntries(Object.values(RecipeItemDomainId)
    .map(id => [id,resolveRecipeItemDomainFlags(id)])),
  transportByDefinitionId: Object.fromEntries(transport.map(({id}) => {
    const isBelt = registry.queries.isBeltFamily(id);
    return [id,{isBelt,durationSeconds:isBelt ? BELT_TRANSPORT_DURATION_SECONDS : PIPE_TRANSPORT_DURATION_SECONDS}];
  })),
}));
const root = "godot/industrial";
const files = readdirSync(root,{recursive:true,encoding:"utf8"}).map(name => name.replaceAll("\\","/"))
  .filter(name => /^(blueprints|fixtures)\//.test(name) && name.endsWith(".json") && !name.endsWith("/index.json"))
  .filter(name => name.includes(process.argv[2] ?? "")).sort();
if (!files.length || (!process.argv[2] && files.length !== 59)) throw Error("Unexpected blueprint selection");
const cp = process.env.AIC_DENSE_SCALA_CP ?? ["backend/target/scala-3.9.0/test-classes","backend/target/scala-3.9.0/classes","runtime/lib/*"].join(delimiter);
const result = spawnSync(process.env.AIC_BRIDGE_JAVA ?? "java",
  ["-Dfile.encoding=UTF-8","-Dstdout.encoding=UTF-8","-cp",cp,"services.simulation.dense.DenseNativePlanCheck",path,...files.map(name => root+"/"+name)],
  {encoding:"utf8",maxBuffer:4*1024*1024,windowsHide:true});
if (result.error) throw result.error;
if (result.stderr) process.stderr.write(result.stderr);
const rows = result.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
if (rows.length !== files.length || rows.some((row,i) => row.file !== root+"/"+files[i]))
  throw Error("Missing or out-of-order compiler results");
const reference = JSON.parse(readFileSync("docs/industrial-initial-reference.json","utf8"));
const expected = new Map<string,Record<string,number>>(reference.rows.map((row:any) => [row.file,row]));
if (expected.size !== 59 || reference.rows.length !== 59) throw Error("Incomplete initial reference");
const fields = ["slotCount","pipeComponents","warehouseSlots","competingEdges","waitingEdges",
  "edges","recipeChannels","providers","coverage"];
const differences = rows.flatMap(row => {
  const target = expected.get(row.file);
  if (!target) throw Error("Missing initial reference for " + row.file);
  return fields.filter(field => !Number.isSafeInteger(row[field]) || row[field] !== target[field])
    .map(field => ({file:row.file,field,expected:target[field],actual:row[field] ?? null}));
});
const summary = {
  differences: differences.length,
  files: rows.length,
  topology: rows.filter(row => Number.isInteger(row.nodes) && !row.compileError).length,
  layout: rows.filter(row => Number.isInteger(row.layoutSlots) && !row.layoutError).length,
  recipes: rows.filter(row => Number.isInteger(row.recipeChannels) && !row.recipeError).length,
  route0: rows.filter(row => row.route0Succeeded === true && !row.layoutError && !row.route0Error).length
};
if (!process.argv[2]) {
  writeFileSync("docs/scala-native-plan-results.json",JSON.stringify({summary,differences,rows},null,2)+"\n");
} else {
  console.log(rows);
}
console.table(summary);
if (differences.length) console.table(differences.slice(0,10));
process.exitCode = differences.length || summary.route0 !== files.length ? 1 : (result.status ?? 1);
