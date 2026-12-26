import { terminalLibrary } from '../tools/terminal/generate.mjs'
import registry from '../vendor/IndustrialPlanner/src/shared/i18n/zh-cn/registry.ts'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const files = (dir, suffix) => {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir, { recursive: true })
    .map((x) => x.replaceAll('\\', '/'))
    .filter((x) => x.endsWith(suffix))
    .sort()
}

// Build lightweight metadata index from dense static catalog for footprints, power, tags
const denseCatalog = read('backend/src/main/resources/dense-static-catalog.json')
const defById = Object.fromEntries(denseCatalog.definitions.map((d) => [d.id, d]))
const recipeById = Object.fromEntries(denseCatalog.recipeDefinitions.map((r) => [r.id, r]))

function isWireDef(id) {
  return id.startsWith('belt_') || id.startsWith('pipe_') || id.startsWith('log_') || id.startsWith('pipe_splitter') || id.startsWith('pipe_converger') || id.startsWith('pipe_connector')
}

function classifyEntityColor(id) {
  if (id.startsWith('pipe_') || id === 'udpipe_loader_1' || id === 'udpipe_unloader_1' || id === 'udpipe_loader_2' || id === 'udpipe_unloader_2') {
    return '#06b6d4'
  }
  if (id.startsWith('belt_') || id === 'log_splitter' || id === 'log_converger' || id === 'log_connector' || id === 'log_admission') {
    return '#f59e0b'
  }
  if (id === 'sp_hub_1' || id === 'sp_sub_hub_1' || id === 'unloader_1' || id === 'loader_1' || id === 'log_hongs_bus' || id === 'log_hongs_bus_source') {
    return '#eab308'
  }
  if (id === 'storager_1' || id === 'liquid_storager_1' || id === 'gas_storager_1') {
    return '#10b981'
  }
  const d = defById[id]
  if (d && (d.tags || []).includes('Producer')) return '#3b82f6'
  return null
}

function entityBounds(e) {
  const d = defById[e.definitionId]
  const w0 = d?.footprint?.width ?? 1
  const h0 = d?.footprint?.height ?? 1
  const rot = ((e.rotation ?? 0) % 360 + 360) % 360
  const w = rot === 90 || rot === 270 ? h0 : w0
  const h = rot === 90 || rot === 270 ? w0 : h0
  const x = e.position?.x ?? 0
  const y = e.position?.y ?? 0
  return { x, y, w, h }
}

const MAX_SVG_BYTES = 1536

// The legacy SVG budget only holds about 22 rectangles. Large plans also
// carry numeric footprints so the card can draw every belt and machine.
function thumbLayout(doc) {
  const entities = Object.values(doc.entities || {})
  if (entities.length <= 20) return undefined
  const boxes = entities.map(e => ({ ...entityBounds(e), color: classifyEntityColor(e.definitionId) ?? '#7793aa' }))
  const left = Math.min(...boxes.map(b => b.x))
  const top = Math.min(...boxes.map(b => b.y))
  const width = Math.max(...boxes.map(b => b.x + b.w)) - left
  const height = Math.max(...boxes.map(b => b.y + b.h)) - top
  const scale = Math.min(112 / width, 72 / height)
  const round = n => Math.round(n * 10) / 10
  const groups = {}
  for (const { x, y, w, h, color } of boxes) {
    const cells = groups[color] ??= []
    cells.push(round(60 + (x - left - width / 2) * scale), round(40 + (y - top - height / 2) * scale),
      round(w * scale), round(h * scale))
  }
  return groups
}

function buildThumbSvg(doc) {
  const ents = Object.values(doc.entities || {})
  if (ents.length === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"></svg>'
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const items = []
  for (const e of ents) {
    const color = classifyEntityColor(e.definitionId)
    if (!color) continue
    const b = entityBounds(e)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.w)
    maxY = Math.max(maxY, b.y + b.h)
    // Priority: core/storager/producer > belt/pipe for downsampling large blueprints
    const prio = color === '#eab308' ? 0 : color === '#10b981' ? 1 : color === '#3b82f6' ? 2 : 3
    items.push({ ...b, color, prio })
  }
  if (items.length === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"></svg>'
  }
  const spanX = Math.max(1, maxX - minX)
  const spanY = Math.max(1, maxY - minY)
  const pad = 4
  const scale = Math.min((120 - pad * 2) / spanX, (80 - pad * 2) / spanY)
  const ox = pad + ((120 - pad * 2) - spanX * scale) / 2
  const oy = pad + ((80 - pad * 2) - spanY * scale) / 2

  // Sort low-priority first so important entities render on top; downsample cleanly for byte budget
  const high = items.filter((it) => it.prio <= 2)
  const low = items.filter((it) => it.prio === 3)
  const chosen = []
  const maxRects = 34
  if (items.length <= maxRects) {
    chosen.push(...items)
  } else {
    const highCap = Math.min(high.length, 22)
    const highStep = high.length / highCap
    for (let i = 0; i < highCap; i++) chosen.push(high[Math.floor(i * highStep)])
    const lowCap = Math.min(low.length, maxRects - chosen.length)
    if (lowCap > 0) {
      const lowStep = low.length / lowCap
      for (let i = 0; i < lowCap; i++) chosen.push(low[Math.floor(i * lowStep)])
    }
  }
  chosen.sort((a, b) => b.prio - a.prio)

  const header = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80">'
  const footer = '</svg>'
  const parts = []
  let bytes = Buffer.byteLength(header + footer, 'utf8')
  const seen = new Set()
  for (const it of chosen) {
    const x = Math.round(ox + (it.x - minX) * scale)
    const y = Math.round(oy + (it.y - minY) * scale)
    const w = Math.max(2, Math.round(it.w * scale))
    const h = Math.max(2, Math.round(it.h * scale))
    const k = `${x},${y},${w},${h},${it.color}`
    if (seen.has(k)) continue
    seen.add(k)
    const seg = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${it.color}"/>`
    const segBytes = Buffer.byteLength(seg, 'utf8')
    if (bytes + segBytes > MAX_SVG_BYTES) break
    parts.push(seg)
    bytes += segBytes
  }
  return header + parts.join('') + footer
}

function classifyExistingPublic(file, doc) {
  const base = path.basename(file, '.json')
  if (
    base === 'resurrection-machine-7.1' ||
    base === 'getting-started-tutorial' ||
    base === 'v1.5-six-xiranite-full-speed-gas-solid-conversion'
  ) {
    return 'mechanism'
  }
  if (base === 'dual-oven-xiranite' || base === 'v1.4-4-core-xiranite') {
    return 'variant'
  }
  if (
    base === 'v1.5-copper-block-bud-needle-line' ||
    base === 'v1.5-copper-block-separation-core-line'
  ) {
    return 'unit'
  }
  return 'complete'
}

function inferAuthor(name, category, isGenerated) {
  if (isGenerated) return 'AIC 自动生成器'
  if (name.startsWith('Bio-Hazard')) return 'Bio-Hazard'
  if (name.startsWith('MR流星飞')) return 'MR流星飞'
  if (name.includes('4核息壤') || name.includes('武陵电池')) return '莱特雷'
  if (name.includes('全暗管优质芽针')) return '咕咕'
  if (name.includes('分离芯')) return '一一天然呆w 社区'
  if (name.includes('新手入门')) return '官方教学'
  if (category === 'fixture') return '回归夹具'
  return '社区精选'
}

function extractBlueprintStats(doc) {
  const ents = Object.values(doc.entities || {})
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let machineCount = 0
  let wireCount = 0
  let powerDemandKw = 0
  const inSet = new Set()
  const outSet = new Set()

  for (const e of ents) {
    const b = entityBounds(e)
    minX = Math.min(minX, b.x)
    minY = Math.min(minY, b.y)
    maxX = Math.max(maxX, b.x + b.w)
    maxY = Math.max(maxY, b.y + b.h)
    const d = defById[e.definitionId]
    if (isWireDef(e.definitionId)) wireCount++
    if (d && (d.tags || []).includes('Producer')) machineCount++
    if (d?.powerDemand) powerDemandKw += d.powerDemand

    // Inputs from unloader locks
    if (e.definitionId === 'unloader_1') {
      const lock = e.config?.['storageSlotGroups[0].slots[0].lock']
      if (typeof lock === 'string' && lock) inSet.add(lock)
    }
    // Recipes from explicit channelRecipes
    const chRecipes = e.config?.channelRecipes
    if (chRecipes && typeof chRecipes === 'object') {
      for (const rId of Object.values(chRecipes)) {
        const r = recipeById[rId]
        if (!r || r.id === 'r_warehouse_submit') continue
        for (const i of r.inputs || []) inSet.add(i.itemId)
        for (const o of r.outputs || []) outSet.add(o.itemId)
      }
    }
  }

  const width = Number.isFinite(minX) ? Math.max(0, maxX - minX) : 0
  const height = Number.isFinite(minY) ? Math.max(0, maxY - minY) : 0
  const mainInputs = doc.aicMeta?.mainInputs?.length ? [...new Set(doc.aicMeta.mainInputs)] : [...inSet].slice(0, 8)
  const mainOutputs = doc.aicMeta?.mainOutputs?.length ? [...new Set(doc.aicMeta.mainOutputs)] : [...outSet].slice(0, 8)

  return {
    width,
    height,
    entityCount: (doc.entityOrder || []).length || ents.length,
    machineCount,
    wireCount,
    powerDemandKw,
    mainInputs,
    mainOutputs,
  }
}

function stableIdFromPath(relPath) {
  return 'lib-' + relPath.replace(/\.json$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-')
}

export default defineConfig({
  root: 'frontend',
  publicDir: false,
  build: { outDir: '../dist', emptyOutDir: true },
  plugins: [
    tailwindcss(),
    {
      name: 'aic-resources',
      generateBundle() {
        const emit = (fileName, source) => this.emitFile({ type: 'asset', fileName, source })
        const data = read('godot/data/catalog.json')
        const names = Object.fromEntries([...data.facilities, ...data.items].map((x) => [x.id, x.name]))
        for (const [key, name] of Object.entries(registry)) {
          const match = /^registry\.item\.(.+)\.name$/.exec(key)
          if (match) names[match[1]] ??= name
        }
        const art = {}
        for (const dir of ['sprites', 'device-icons', 'item-icons']) {
          const root = 'godot/assets/game/' + dir
          for (const img of files(root, '.webp')) {
            const url = dir + '/' + img
            emit(url, fs.readFileSync(path.join(root, img)))
            const id = path.basename(img, '.webp')
            art[id] = { ...art[id], [dir]: url }
          }
        }
        const atlas = read('godot/assets/game/logistics/manifest.json')
        emit('logistics.webp', fs.readFileSync('godot/assets/game/logistics/baked-static.webp'))
        const tracks = Object.fromEntries(Object.entries(atlas.frames).map(([key, v]) => [key, v.rect]))
        const library = []
        for (const dir of ['blueprints', 'generated', 'fixtures']) {
          const base = 'godot/industrial/' + dir
          for (const file of files(base, '.json').filter((x) => path.basename(x) !== 'index.json')) {
            const doc = read(path.join(base, file))
            const url = 'library/' + library.length + '.json'
            const category =
              dir === 'fixtures'
                ? 'fixture'
                : dir === 'generated'
                  ? doc.aicMeta?.category === 'variant'
                    ? 'variant'
                    : 'unit'
                  : classifyExistingPublic(file, doc)
            const stats = extractBlueprintStats(doc)
            const id = doc.blueprintId && typeof doc.blueprintId === 'string'
              ? doc.blueprintId
              : stableIdFromPath(dir + '/' + file)
            const author = doc.aicMeta?.author || inferAuthor(doc.name || '', category, dir === 'generated')
            const tags = Array.isArray(doc.aicMeta?.tags)
              ? doc.aicMeta.tags
              : category === 'fixture'
                ? ['回归夹具', file.split('/')[0]]
                : category === 'mechanism'
                  ? ['机制演示']
                  : category === 'complete'
                    ? ['完整产线']
                    : [category === 'variant' ? '工程变体' : '标准单元']
            const thumbSvg = buildThumbSvg(doc)
            library.push({
              id,
              source: dir,
              name: doc.name,
              url,
              baseId: doc.baseId,
              category,
              author,
              tags,
              width: stats.width,
              height: stats.height,
              entityCount: stats.entityCount,
              count: stats.entityCount,
              fixture: category === 'fixture',
              machineCount: stats.machineCount,
              wireCount: stats.wireCount,
              powerDemandKw: stats.powerDemandKw,
              mainInputs: stats.mainInputs,
              mainOutputs: stats.mainOutputs,
              thumbSvg,
              thumbLayout: thumbLayout(doc),
            })
            emit(url, JSON.stringify(doc))
          }
        }
        // Stable URLs keep all existing library and folder references intact.
        for (const doc of terminalLibrary(read('tools/terminal/plans.json'))) {
          const url = 'library/' + doc.blueprintId + '.json'
          const stats = extractBlueprintStats(doc)
          const { terminal, author, tags } = doc.aicMeta
          const pickups = {}
          const resources = {}
          for (const e of Object.values(doc.entities)) {
            if (e.definitionId === 'unloader_1') {
              const key = e.config['storageSlotGroups[0].slots[0].lock']
              pickups[key] = (pickups[key] ?? 0) + 1
            }
            if (e.definitionId === 'aic_gas_vent') {
              resources[e.config.itemId] = (resources[e.config.itemId] ?? 0) + e.config.ratePerMin
            }
          }
          library.push({ ...stats, count: stats.entityCount, name: doc.name, baseId: doc.baseId, id: doc.blueprintId, url,
            source: 'terminal', category: 'complete', author, tags, terminal: { ...terminal, pickupsByItem: pickups, resources } })
          emit(url, JSON.stringify(doc))
          const cells = Object.values(doc.entities).map(e => {
            const { x, y, w, h } = entityBounds(e)
            const branch = terminal.branch
            const color = e.id === terminal.finalId ? '#ffec5c' : e.id === terminal.sinkId ? '#55e2ae'
              : branch && [branch.splitterId, branch.producerId, branch.sinkId].includes(e.id) ? '#ff89c5'
              : e.definitionId === 'power_diffuser_1' ? '#bbb1e9' : classifyEntityColor(e.definitionId) ?? '#627082'
            return `<rect x="${x + 0.06}" y="${y + 0.06}" width="${w - 0.12}" height="${h - 0.12}" rx=".13" fill="${color}"/>`
          })
          emit(url + '.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${stats.width} ${stats.height}">${cells.join('')}</svg>`)
        }
        emit('manifest.json', JSON.stringify({ names, art, library, tracks }))
      },
    },
  ],
})
