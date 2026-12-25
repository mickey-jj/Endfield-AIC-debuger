import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { isDeepStrictEqual } from "node:util";

const base = JSON.parse(readFileSync("godot/industrial/fixtures/converger-priority/1-1-1.schema7.json", "utf8"));
const cp = process.env.AIC_DENSE_SCALA_CP ?? ["runtime/aic-debugger.jar", "runtime/lib/*"].join(delimiter);
const dir = mkdtempSync(join(tmpdir(), "dense-policy-"));
function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 300000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stderr.trim() || "exit " + result.status);
}

function compare(definitionId, seconds = 1, mode = "") {
  const id = definitionId + ":1";
  const entity = { id, definitionId, position: base.initialGridPoint, rotation: 0, config: {}, tags: [] };
  const blueprint = { ...base, blueprintId: definitionId, entities: { [id]: entity }, entityOrder: [id] };
  if (mode.startsWith("clear-")) {
    entity.config.recipeChannelAutomaticModeEnabled = true;
    entity.config.blockageAutoClearanceEnabled = mode === "clear-on";
    const stock = [["item_liquid_xiranite_poly", 2], ["item_iron_powder", 1],
      ["item_xiranite_powder", 2], ["item_liquid_water", 2],
      ["item_xiranite_poly", 50], ["item_liquid_xiranite", 50]];
    stock.forEach(([item,count],i) => {
      entity.config[`storageSlotGroups[0].slots[${i}].initialItemType`] = item;
      entity.config[`storageSlotGroups[0].slots[${i}].initialCount`] = count;
    });
    const key = "power_diffuser_1:1";
    blueprint.entities[key] = { ...entity, id:key, definitionId:"power_diffuser_1", position:{x:70,y:80}, config:{} };
    blueprint.entityOrder.push(key);
  } else if (mode === "diagnostics") {
    const target = "pipe_straight_1x1:1";
    blueprint.entityOrder.push(target);
    blueprint.entities[target] = {...entity,id:target,definitionId:"pipe_straight_1x1", position:{x:75,y:77}};
  } else if (seconds > 1) {
    const add = (key, x, y, config = {}) => {
      blueprint.entities[key] = { ...entity, id: key, definitionId: key.split(":")[0], position: {x,y}, config };
      blueprint.entityOrder.push(key);
    };
    if (mode === "catalog") {
      const catalog = JSON.parse(readFileSync("backend/src/main/resources/dense-static-catalog.json"));
      catalog.definitions.filter(d=>d.stateMachine && d.id !== definitionId).forEach((d,i)=>
        add(d.id + ":1", 10 + (i%6)*8, 10 + Math.floor(i/6)*8));
    }
    if (mode === "refine" || mode === "harvest") add("vaporizer_1:1", 74, 76, {
      "storageSlotGroups[0].slots[0].initialItemType": "item_gas_xiranite",
      "storageSlotGroups[0].slots[0].initialCount": 5,
      "storageSlotGroups[0].slots[0].ignoreStock": true
    });
    add("squirter_1:1", 67, 76, {
      "storageSlotGroups[0].slots[0].initialItemType": "item_liquid_water",
      "storageSlotGroups[0].slots[0].initialCount": 50,
      "storageSlotGroups[0].slots[0].ignoreStock": true
    });
    add("power_diffuser_1:1", 70, 80);
    if (mode !== "catalog") add(definitionId + ":2", 70, 72);
  }
  const input = join(dir, "request.json");
  const output = join(dir, "result.json");
  const result = join(dir, "native.json");
  writeFileSync(input, JSON.stringify({ blueprint, seconds, revision: 1 }));

  run(process.execPath, ["runtime/industrial.mjs", input, output]);
  const expected = JSON.parse(readFileSync(output, "utf8"));
  if (!expected.frame?.devices[id]) throw Error("Reference failed: " + JSON.stringify(expected.message));
  console.log(definitionId, "Node tick", expected.frame.tickNumber, "topology issues", expected.topologyIssues);
  rmSync(result,{force:true});
  run(process.env.AIC_BRIDGE_JAVA ?? "java", ["-XX:ActiveProcessorCount=3", "-cp", cp,
    "services.system.api.LocalMain", "SimulateIndustrialMessage", input, result]);
  const actual = JSON.parse(readFileSync(result, "utf8"));
  if (actual.message) throw Error(actual.message);
  assert.equal(actual.implementation,"scala");
  if (mode === "diagnostics") assert.ok(expected.topologyIssues > 0);
  if (mode.startsWith("clear-")) console.log(JSON.stringify(expected.frame.devices[id]).slice(0,1300));
  if (mode === "harvest") assert.equal(expected.frame.devices[id].deviceState.enteredAtSeconds, 28834);
  if (mode === "refine") {
    assert.equal(expected.frame.devices[id].deviceState.stateId, "growing-refined");
    assert.ok(expected.frame.devices[id].cultivation.yieldBonusRatio > 0);
  }
  if (seconds === 40) assert.equal(expected.frame.devices[id].deviceState.stateId, "growing-1");
  if (seconds === 335) assert.equal(expected.frame.devices[id].deviceState.enteredAtSeconds, 334);
  const mismatch = actual.hashes.findIndex((hash, i) => hash !== expected.hashes[i]);
  if (mismatch >= 0) {
    for (const [key, value] of Object.entries(expected.frame.devices))
      if (!isDeepStrictEqual(actual.frame.devices[key],value)) console.error(key,value,actual.frame.devices[key]);
    throw Error("First differing tick " + mismatch);
  }
  for (const key of Object.keys(expected)) assert.deepEqual(actual[key],expected[key],key);
  console.log(definitionId, mode, "matched",actual.hashes.length);
}

try {
  const cases = [["storager_1"], ["soil_corp_cabbage_1"], ["squirter_1"],
    ["soil_corp_cabbage_1",40], ["soil_moss_3",335], ["soil_corp_cabbage_1",100,"refine"],
    ["soil_corp_cabbage_1",4,"catalog"], ["mix_pool_1",1,"diagnostics"], ["mix_pool_2",4,"clear-on"], ["mix_pool_2",4,"clear-off"]];
  if (process.argv[2] === "harvest") cases.push(["soil_corp_cabbage_1",28835,"harvest"]);
  const selected = cases.filter(args=>!process.argv[2] || args.includes(process.argv[2]));
  assert.ok(selected.length,"Unknown policy case");
  for (const args of selected) {
    try { compare(...args); }
    catch (error) { console.error(args,error.message); process.exitCode = 1; }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

