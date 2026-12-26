import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { catalogSchema } from '../frontend/src/api/model.ts'
import { device } from './storage-scenes.mjs'
const file = '.local/inspectors-check.mjs'
await build({
  stdin: {
    contents:
      "export {Inspector} from './frontend/src/pages/workbench/Inspector';export {Interior} from './frontend/src/pages/workbench/Interior';export {DialogProvider} from './frontend/src/components/DialogHost'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  jsx: 'automatic',
  packages: 'external',
  outfile: file,
})
const { Inspector, Interior, DialogProvider } = await import(pathToFileURL(resolve(file)))
const renderPanel = (component, props) =>
  renderToStaticMarkup(createElement(DialogProvider, null, createElement(component, props)))
const c = catalogSchema.parse(
  await (await fetch((process.env.AIC_URL ?? 'http://127.0.0.1:18790') + '/api/getdensecatalog')).json(),
)
Object.assign(c, JSON.parse(readFileSync('dist/manifest.json')), {
  defs: Object.fromEntries(c.definitions.map((d) => [d.id, d])),
})
let n = 0
for (const d of c.definitions) {
  for (const angle of [0, 90, 180, 270]) {
    const e = device('target', d.id, 0, 0, {}, angle)
    const props = { c, e, es: [e], links: [] }
    const config = renderPanel(Inspector, props)
    const interior = renderPanel(Interior, props)
    assert.match(interior, /设备内部/, d.id)
    const count = d.portGroups.reduce((sum, g) => sum + g.ports.length, 0)
    assert.equal((config.match(/aria-label="优先级 /g) ?? []).length, count, d.id)
    assert.equal(
      (config.match(/总量限制/g) ?? []).length,
      d.inspectors.filter((i) => i.type === 'admission-rule').length,
      d.id,
    )
    if (count) assert.match(interior, new RegExp(angle + '°'), d.id)
    if (!d.tags.includes('Producer')) assert.doesNotMatch(config, /加工配方|加工通道/, d.id)
    if (d.id === 'storager_1') assert.equal((interior.match(/data-slot=/g) ?? []).length, 6)
    if (d.id === 'belt_straight_1x1') {
      const s = {
        slotId: 'slot_1',
        storageGroupId: 'item_buffer',
        count: 1,
        reserved: 0,
        itemType: 'item_iron_ore',
      }
      const frame = {
        devices: {
          target: {
            slotItems: [
              { ...s, viewRole: 'input-view' },
              { ...s, viewRole: 'output-view' },
            ],
            channelRecipes: {},
          },
        },
      }
      const live = renderPanel(Interior, { ...props, frame })
      assert.equal((live.match(/data-slot=/g) ?? []).length, 2)
    }
    n++
  }
}
console.log('PASS React config and internal structure', n, 'rotated combinations')
