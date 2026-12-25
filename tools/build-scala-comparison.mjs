import {build} from "esbuild";
import {mkdirSync} from "node:fs";
import {resolve} from "node:path";

mkdirSync(".local",{recursive:true});
const options = {
  bundle:true, platform:"node", format:"esm", target:"node22",
  alias:{"@":resolve("vendor/IndustrialPlanner/src")}
};
for (const phase of ["transport","recipes","topology"]) {
  await build({...options,entryPoints:[`tools/compare-dense-${phase}.ts`],outfile:`.local/compare-${phase}.mjs`});
}
await build({...options,entryPoints:["tools/check-native-plans.ts"],outfile:".local/check-native-plans.mjs"});

