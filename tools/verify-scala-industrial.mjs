import fs from "node:fs";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { delimiter, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  runBlueprintSimulation, loadBlueprintFromFile, createRegistryContract
} from "../.local/reference.mjs";

const root = "godot/industrial";
const allFiles = fs.readdirSync(root,{recursive:true}).map(file=>file.replaceAll("\\","/"))
  .filter(file=>/^(blueprints|fixtures)\//.test(file)&&file.endsWith(".json")&&!file.endsWith("/index.json")).sort();
if (allFiles.length !== 59) throw Error("Unexpected corpus size " + allFiles.length);
const files = allFiles.filter(file => !process.argv[2] || file.includes(process.argv[2]));
if (!files.length) throw Error("No requested blueprints");
const registry = createRegistryContract();
const java = process.env.AIC_BRIDGE_JAVA ?? "java";
const classpath = process.env.AIC_DENSE_SCALA_CP ?? ["runtime/aic-debugger.jar","runtime/lib/*"].join(delimiter);
const main = "services.simulation.dense.DenseBlueprintTraceMain";
const report = ".local/scala-industrial-comparison.jsonl";
fs.writeFileSync(report,"");

function asJSON(value) { return JSON.parse(JSON.stringify(value)); }
function mismatch(wanted, got, prefix=[]) {
  if (isDeepStrictEqual(wanted,got)) return null;
  if (wanted && got && typeof wanted === "object" && typeof got === "object" &&
      Array.isArray(wanted) === Array.isArray(got)) {
    for (const key of new Set([...Object.keys(wanted),...Object.keys(got)])) {
      const diff = mismatch(wanted[key],got[key],[...prefix,key]);
      if (diff) return diff;
    }
  }
  return {path:prefix,wanted:wanted??null,actual:got??null};
}

for(const file of files) {
  const seconds = file.startsWith("blueprints/") ? 210 : 120;
  const filePath = resolve(root,file);
  const row = {file,seconds,frames:0,devices:0,matched:false};
  const candidate = ".local/scala-industrial-candidate.ndjson";
  const reference = ".local/scala-industrial-reference.ndjson";
  fs.rmSync(candidate,{force:true});
  try {
    // The only input to Scala is the original blueprint and a duration. The
    // expected state is generated afterwards in a different process boundary.
    const child = spawn(java,["-Xmx2g","-cp",classpath,main,filePath,String(seconds),resolve(candidate)],{
      stdio:["ignore","inherit","inherit"],windowsHide:true
    });
    const [exit] = await once(child,"close");
    if(exit !== 0 || !fs.existsSync(candidate)) throw Error("Scala trace was not generated (exit " + exit + ")");
    const fd = fs.openSync(reference,"w");
    try {
      await runBlueprintSimulation({registry,blueprint:loadBlueprintFromFile(filePath),
        engineKind:"factorio-dense",maxDurationSeconds:seconds,
        onFrame(frame){fs.writeSync(fd, JSON.stringify(frame)+"\n");}
      });
    } finally { fs.closeSync(fd); }
    const candidateReader = createInterface({input:fs.createReadStream(candidate),crlfDelay:Infinity});
    const references = createInterface({input:fs.createReadStream(reference),crlfDelay:Infinity});
    try {
      const actual = candidateReader[Symbol.asyncIterator]();
      for await(const line of references) {
        const read = await actual.next();
        const expected = JSON.parse(line);
        if(read.done) throw Error("Missing Scala frame " + expected.tickNumber);
        const received = JSON.parse(read.value);
        const diff = mismatch(expected,received);
        if(diff) {
          row.firstDifference = {tick:expected.tickNumber,...diff};
          break;
        }
        row.frames++;
        row.devices += Object.keys(expected.devices).length;
      }
      if (!row.firstDifference && !(await actual.next()).done) throw Error("Unexpected extra Scala frames");
      row.matched = !row.firstDifference && row.frames > 0;
    } finally { candidateReader.close(); references.close(); }
  } catch(error) { row.error = String(error); }
  fs.appendFileSync(report,JSON.stringify(asJSON(row))+"\n");
  console.log(JSON.stringify(row));
  if (!row.matched) process.exitCode=1;
}

