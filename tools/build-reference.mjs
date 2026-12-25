import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
fs.mkdirSync('.local', { recursive: true })
const root = path.resolve('vendor/IndustrialPlanner/src')
const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', alias: { '@': root } }
// Keep the upstream runner's actual tick scheduling and device report creation.
// Stream its frames into the comparator to avoid retaining millions of slot snapshots.
await build({
  ...common,
  stdin: {
    contents: `
export {runBlueprintSimulation} from "@/tests/simulation/blueprint-runner"
export {loadBlueprintFromFile} from "@/tests/simulation/blueprint-test-helpers"
export {createWorldDocumentFromBlueprint} from "@/tests/simulation/blueprint-test-helpers"
export {compileSimulationTopology} from "@/simulation/topology/compiler"
export {compileFactorioDenseTopologyLayout} from "@/simulation/factorio-dense/factorio-dense-topology"
export {FactorioDenseSimulationKernel} from "@/simulation/factorio-dense/factorio-dense-simulation-kernel"
export {collectPoweredEntityIds} from "@/shared/geometry/power-range"
export {SIMULATION_MODE} from "@/domain/shared/simulation-mode"
export {createRegistryContract} from "@/registry"`,
    resolveDir: process.cwd(),
  },
  outfile: '.local/reference.mjs',
  plugins: [
    {
      name: 'stream-reports',
      setup(b) {
        // Exercise the upstream public stock controls before the first snapshot.
        // No change to the checked-in engine, tick order, recipes or reports.
        b.onLoad({ filter: /factorio-dense-worker-runtime\.ts$/ }, ({ path }) => {
          const source = fs.readFileSync(path, 'utf8')
          const start = 'kernel.setWarehouseCapacity(request.warehouseCapacity ?? null);'
          if (!source.includes(start)) throw Error('Upstream stock controls changed')
          return {
            loader: 'ts',
            contents: source.replace(
              start,
              start +
                `
            if(globalThis.aicFullItems){
              kernel.setWarehouseCapacity(90000)
              for(const id of globalThis.aicFullItems)
                if(!kernel.setWarehouseItemStock(id,'full'))throw Error('Unknown stock '+id)
            }
          `,
            ),
          }
        })
        b.onLoad({ filter: /blueprint-runner\.ts$/ }, ({ path }) => {
          const source = fs.readFileSync(path, 'utf8')
          const token = 'tickReportTotal += performance.now() - tReportStart;'
          if (!source.includes(token)) throw Error('reference runner changed')
          return {
            loader: 'ts',
            contents: source.replace(
              token,
              `
      options.onFrame(ticks.at(-1));
      if (ticks.length > 1) ticks.shift();
      ` + token,
            ),
          }
        })
      },
    },
  ],
})
