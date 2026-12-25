import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const CATALOG_PATH = path.join(ROOT, 'backend/src/main/resources/dense-static-catalog.json')
const GODOT_CATALOG_PATH = path.join(ROOT, 'godot/data/catalog.json')
const REGISTRY_ZH_PATH = path.join(ROOT, 'vendor/IndustrialPlanner/src/shared/i18n/zh-cn/registry.ts')
const OUT_DIR = path.join(ROOT, 'godot/industrial/generated')

const CREATED_AT = '2026-06-25T00:00:00.000Z'
const UPDATED_AT = '2026-06-26T00:00:00.000Z'

const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'))
const godotCatalog = JSON.parse(fs.readFileSync(GODOT_CATALOG_PATH, 'utf8'))
const defById = Object.fromEntries(catalog.definitions.map((d) => [d.id, d]))
const itemDomain = catalog.itemDomains
const recipesByMachine = new Map()
for (const r of catalog.recipeDefinitions) {
  if (!r.machineId) continue
  if (!recipesByMachine.has(r.machineId)) recipesByMachine.set(r.machineId, [])
  recipesByMachine.get(r.machineId).push(r)
}

// Build comprehensive Chinese name lookup from godot catalog + registry.ts
const zhNames = {}
for (const x of [...(godotCatalog.facilities || []), ...(godotCatalog.items || [])]) {
  if (x.id && x.name) zhNames[x.id] = x.name
}
const regText = fs.readFileSync(REGISTRY_ZH_PATH, 'utf8')
const regMap = {}
for (const m of regText.matchAll(/"([^"]+)":\s*"([^"]+)"/g)) {
  regMap[m[1]] = m[2]
  const im = /^registry\.item\.(.+)\.name$/.exec(m[1])
  if (im && !zhNames[im[1]]) zhNames[im[1]] = m[2]
  const em = /^registry\.entity\.(.+)\.name$/.exec(m[1])
  if (em && !zhNames[em[1]]) zhNames[em[1]] = m[2]
}

const MACHINE_ZH = {
  furnance_1: '精炼炉',
  furnance_1_liquid: '水冷精炼炉',
  grinder_1: '粉碎机',
  tools_asm_mc_1: '装备原件机',
  seedcol_1: '采种机',
  cmpt_mc_1: '配件机',
  shaper_1: '塑形机',
  shaper_1_gas: '气相塑形机',
  winder_1: '精锻机',
  thickener_1: '研磨机',
  planter_1: '种植机',
  planter_1_liquid: '水培种植机',
  xiranite_oven_1: '天有洪炉',
  mix_pool_1: '反应池',
  mix_pool_2: '大型反应池',
  liquid_purifier_1: '滤清机',
  liquid_purifier_1_gas: '气相滤清机',
  gas_reactor_1: '气相反应釜',
  transmuter_1_gastrans: '液气转化机',
  transmuter_1_liquidtrans: '气液转化机',
  transmuter_2_gastrans: '固气转化机',
  transmuter_2_solidtrans: '气固转化机',
  water_pump_1: '水泵',
  gas_pump_1: '气泵',
  filling_pd_mc_1: '灌装机',
  filling_pd_mc_1_liquid: '流体灌装机',
  dismantler_1: '拆解机',
}

function getItemName(id) {
  return zhNames[id] || regMap[`registry.item.${id}.name`] || id.replace(/^item_/, '')
}

function getMachineName(id) {
  return MACHINE_ZH[id] || zhNames[id] || regMap[`registry.entity.${id}.name`] || id
}

function domainLabel(domain) {
  if (domain === 2) return '液体'
  if (domain === 4) return '气体'
  return '固体'
}

// Direction helpers: heading vector (dx, dy)
const DIR_VEC = {
  E: [1, 0],
  S: [0, 1],
  W: [-1, 0],
  N: [0, -1],
}
const EDGE_TO_OUT = { EAST: 'E', SOUTH: 'S', WEST: 'W', NORTH: 'N' }
const OPPOSITE = { E: 'W', W: 'E', N: 'S', S: 'N' }

// Exact lookup from catalog port edge definitions:
// straight rot 0: input WEST (heading E), output EAST (heading E)
// turn_cw  rot 0: input EAST (heading W), output NORTH (heading N)
// turn_ccw rot 0: input NORTH (heading S), output EAST (heading E)
const PIECE_MAP = {
  'E>E': ['straight', 0],
  'S>S': ['straight', 90],
  'W>W': ['straight', 180],
  'N>N': ['straight', 270],
  'W>N': ['turn_cw', 0],
  'N>E': ['turn_cw', 90],
  'E>S': ['turn_cw', 180],
  'S>W': ['turn_cw', 270],
  'S>E': ['turn_ccw', 0],
  'W>S': ['turn_ccw', 90],
  'N>W': ['turn_ccw', 180],
  'E>N': ['turn_ccw', 270],
}

function wireDefName(isPipe, kind) {
  if (isPipe) {
    if (kind === 'straight') return 'pipe_straight_1x1'
    if (kind === 'turn_cw') return 'pipe_turn_cw_1x1'
    return 'pipe_turn_ccw_1x1'
  }
  if (kind === 'straight') return 'belt_straight_1x1'
  if (kind === 'turn_cw') return 'belt_turn_cw_1x1'
  return 'belt_turn_ccw_1x1'
}

// Compute world port cell + outward cell + heading for rotation=0
function worldPort(entity, port) {
  const x = entity.position.x + port.localCellX
  const y = entity.position.y + port.localCellY
  const outDir = EDGE_TO_OUT[port.edge]
  const [dx, dy] = DIR_VEC[outDir]
  return { x, y, adjX: x + dx, adjY: y + dy, outDir, inDir: OPPOSITE[outDir] }
}

function rectsIntersect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

function entityRect(defId, x, y) {
  const d = defById[defId]
  return { x, y, w: d.footprint.width, h: d.footprint.height }
}

function pickBaseId(machineId, recipe) {
  const d = defById[machineId]
  const isWuling =
    (d.tags || []).includes('武陵') ||
    machineId.includes('liquid') ||
    machineId.includes('gas') ||
    machineId.includes('xiranite') ||
    machineId.includes('transmuter') ||
    machineId.includes('mix_pool') ||
    machineId.includes('water_pump') ||
    machineId.includes('dismantler') ||
    recipe.inputs.some((i) => (itemDomain[i.itemId] ?? 1) !== 1 || /copper|xiranite/.test(i.itemId)) ||
    recipe.outputs.some((o) => (itemDomain[o.itemId] ?? 1) !== 1 || /copper|xiranite/.test(o.itemId))
  return isWuling ? 'wuling_protocol_core' : 'valley4_protocol_core'
}

class BlueprintBuilder {
  constructor(blueprintId, name, description, baseId, aicMeta) {
    this.blueprintId = blueprintId
    this.name = name
    this.description = description
    this.baseId = baseId
    this.aicMeta = aicMeta
    this.entities = {}
    this.entityOrder = []
    this.slotLinks = []
    this.occupied = new Set()
    this.seq = new Map()
  }

  nextId(prefix) {
    const n = (this.seq.get(prefix) || 0) + 1
    this.seq.set(prefix, n)
    return `${prefix}_${n}`
  }

  key(x, y) {
    return `${x},${y}`
  }

  isFree(x, y, w = 1, h = 1) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (this.occupied.has(this.key(x + dx, y + dy))) return false
      }
    }
    return true
  }

  add(defId, x, y, rotation = 0, config = {}, customId = null, skipOccupy = false) {
    const d = defById[defId]
    if (!d) throw new Error(`Unknown definition: ${defId}`)
    const w = rotation === 90 || rotation === 270 ? d.footprint.height : d.footprint.width
    const h = rotation === 90 || rotation === 270 ? d.footprint.width : d.footprint.height
    if (!skipOccupy) {
      if (!this.isFree(x, y, w, h)) {
        throw new Error(`Cell collision placing ${defId} at (${x},${y}) ${w}x${h} in ${this.blueprintId}`)
      }
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          this.occupied.add(this.key(x + dx, y + dy))
        }
      }
    }
    const id = customId || this.nextId(defId)
    const ent = { id, definitionId: defId, position: { x, y }, rotation, config, tags: [] }
    this.entities[id] = ent
    this.entityOrder.push(id)
    return ent
  }

  linkWarehouse(unloaderId, itemId) {
    this.slotLinks.push({
      id: `sl_${unloaderId}_${itemId}`,
      linkType: 'share-all',
      source: { entityId: unloaderId, storageSlotGroupId: 'unloader_buffer', slotId: 'slot_1' },
      target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: itemId },
    })
  }

  // Orthogonal shortest-path router with turn penalty
  routeWire(isPipe, startCell, startHeading, endCell, endHeading, margin = 12) {
    const sx = startCell.x
    const sy = startCell.y
    const ex = endCell.x
    const ey = endCell.y

    if (!this.isFree(sx, sy)) {
      throw new Error(`Route start occupied (${sx},${sy}) in ${this.blueprintId}`)
    }
    if (!this.isFree(ex, ey)) {
      throw new Error(`Route end occupied (${ex},${ey}) in ${this.blueprintId}`)
    }

    if (sx === ex && sy === ey) {
      const pair = PIECE_MAP[`${startHeading}>${endHeading}`]
      if (!pair) throw new Error(`Invalid single-cell turn ${startHeading}>${endHeading} in ${this.blueprintId}`)
      this.add(wireDefName(isPipe, pair[0]), sx, sy, pair[1])
      return 1
    }

    const minX = Math.min(sx, ex) - margin
    const maxX = Math.max(sx, ex) + margin
    const minY = Math.min(sy, ey) - margin
    const maxY = Math.max(sy, ey) + margin

    // Dijkstra / priority bucket search over (x, y, heading)
    const dist = new Map()
    const prev = new Map()
    const stateKey = (x, y, dir) => `${x},${y},${dir}`

    // Queue entries: { x, y, dir, cost }
    const queue = [{ x: sx, y: sy, dir: startHeading, cost: 0 }]
    dist.set(stateKey(sx, sy, startHeading), 0)

    const dirs = ['E', 'S', 'W', 'N']
    let foundKey = null
    let bestCost = Infinity

    while (queue.length > 0) {
      // Find lowest cost (small grid, fast scan)
      let bestIdx = 0
      for (let i = 1; i < queue.length; i++) {
        if (queue[i].cost < queue[bestIdx].cost) bestIdx = i
      }
      const cur = queue.splice(bestIdx, 1)[0]
      const ck = stateKey(cur.x, cur.y, cur.dir)
      if (cur.cost > (dist.get(ck) ?? Infinity)) continue
      if (cur.cost >= bestCost) continue

      if (cur.x === ex && cur.y === ey) {
        const pair = PIECE_MAP[`${cur.dir}>${endHeading}`]
        if (pair) {
          const finCost = cur.cost + (cur.dir === endHeading ? 0 : 2)
          if (finCost < bestCost) {
            bestCost = finCost
            foundKey = ck
          }
        }
        continue
      }

      for (const nd of dirs) {
        if (nd === OPPOSITE[cur.dir]) continue
        if (!PIECE_MAP[`${cur.dir}>${nd}`]) continue
        const [dx, dy] = DIR_VEC[nd]
        const nx = cur.x + dx
        const ny = cur.y + dy
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue
        if (this.occupied.has(this.key(nx, ny))) continue
        const turnCost = nd === cur.dir ? 0 : 3
        const nc = cur.cost + 10 + turnCost
        const nk = stateKey(nx, ny, nd)
        if (nc < (dist.get(nk) ?? Infinity)) {
          dist.set(nk, nc)
          prev.set(nk, ck)
          queue.push({ x: nx, y: ny, dir: nd, cost: nc })
        }
      }
    }

    if (!foundKey) {
      throw new Error(`No orthogonal route (${sx},${sy}:${startHeading}) -> (${ex},${ey}:${endHeading}) in ${this.blueprintId}`)
    }

    // Reconstruct path of states
    const pathStates = []
    let k = foundKey
    while (k) {
      const [xs, ys, dir] = k.split(',')
      pathStates.push({ x: Number(xs), y: Number(ys), inDir: dir })
      k = prev.get(k)
    }
    pathStates.reverse()

    for (let i = 0; i < pathStates.length; i++) {
      const cur = pathStates[i]
      const outDir = i < pathStates.length - 1 ? pathStates[i + 1].inDir : endHeading
      const pair = PIECE_MAP[`${cur.inDir}>${outDir}`]
      if (!pair) throw new Error(`Broken turn ${cur.inDir}>${outDir} in ${this.blueprintId}`)
      this.add(wireDefName(isPipe, pair[0]), cur.x, cur.y, pair[1])
    }
    return pathStates.length
  }

  // Place minimal power_diffuser_1 entities covering every requiresPower entity
  coverPower() {
    const needs = Object.values(this.entities).filter((e) => defById[e.definitionId].requiresPower)
    if (needs.length === 0) return

    const uncovered = new Set(needs.map((e) => e.id))
    let guard = 0
    while (uncovered.size > 0 && guard++ < 20) {
      const list = [...uncovered].map((id) => this.entities[id])
      const minX = Math.min(...list.map((e) => e.position.x)) - 7
      const maxX = Math.max(...list.map((e) => e.position.x + defById[e.definitionId].footprint.width)) + 5
      const minY = Math.min(...list.map((e) => e.position.y)) - 7
      const maxY = Math.max(...list.map((e) => e.position.y + defById[e.definitionId].footprint.height)) + 5

      let best = null
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          if (!this.isFree(x, y, 2, 2)) continue
          const rangeRect = { x: x - 5, y: y - 5, w: 12, h: 12 }
          let covered = []
          for (const e of list) {
            if (rectsIntersect(rangeRect, entityRect(e.definitionId, e.position.x, e.position.y))) {
              covered.push(e.id)
            }
          }
          if (covered.length === 0) continue
          // Prefer most covered, then closest to centroid
          const cx = list.reduce((s, e) => s + e.position.x, 0) / list.length
          const cy = list.reduce((s, e) => s + e.position.y, 0) / list.length
          const dist = Math.abs(x - cx) + Math.abs(y - cy)
          if (
            !best ||
            covered.length > best.covered.length ||
            (covered.length === best.covered.length && dist < best.dist)
          ) {
            best = { x, y, covered, dist }
          }
        }
      }
      if (!best) {
        throw new Error(`Could not place power_diffuser_1 in ${this.blueprintId}`)
      }
      this.add('power_diffuser_1', best.x, best.y, 0)
      for (const id of best.covered) uncovered.delete(id)
    }
  }

  build() {
    this.coverPower()
    return {
      schemaVersion: 7,
      blueprintId: this.blueprintId,
      version: 'v1.3.0',
      name: this.name,
      description: this.description,
      baseId: this.baseId,
      initialGridPoint: { x: 0, y: 0 },
      entities: this.entities,
      entityOrder: this.entityOrder,
      slotLinks: this.slotLinks,
      regions: [],
      aicMeta: this.aicMeta,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    }
  }
}

function getChannelConfig(machineId, recipeId) {
  if (machineId === 'mix_pool_1' || machineId === 'mix_pool_2') {
    return { ch1: recipeId }
  }
  return { default: recipeId }
}

function placeSource(b, itemId, targetPort, slotIndex, side = 'top', preferPump = true) {
  const domain = itemDomain[itemId] ?? 1
  if (domain === 1) {
    // Solid unloader_1 (3x1), port at (1,0):SOUTH
    const ux = targetPort.x - 1
    const uy = targetPort.y - 3 - slotIndex * 3
    // Find nearby free slot if occupied
    let placed = null
    const offsets = [
      [0, 0],
      [-3, 0],
      [3, 0],
      [-6, 0],
      [6, 0],
      [0, -2],
      [-3, -2],
      [3, -2],
    ]
    for (const [ox, oy] of offsets) {
      if (b.isFree(ux + ox, uy + oy, 3, 1) && b.isFree(ux + ox + 1, uy + oy + 1, 1, 1)) {
        placed = { x: ux + ox, y: uy + oy }
        break
      }
    }
    if (!placed) throw new Error(`Cannot place unloader_1 for ${itemId}`)
    const u = b.add('unloader_1', placed.x, placed.y, 0, {
      'storageSlotGroups[0].slots[0].lock': itemId,
      'storageSlotGroups[0].slots[0].ignoreStock': true,
    })
    b.linkWarehouse(u.id, itemId)
    const sp = worldPort(u, defById.unloader_1.portGroups[0].ports[0])
    b.routeWire(false, { x: sp.adjX, y: sp.adjY }, sp.outDir, { x: targetPort.adjX, y: targetPort.adjY }, targetPort.inDir)
    return u
  }

  // Fluid or Gas source
  const isGas = domain === 4
  const isPumpableLiquid = preferPump && (itemId === 'item_liquid_water' || itemId === 'item_liquid_acid')
  const isPumpableGas = preferPump && (itemId === 'item_gas_inert' || itemId === 'item_gas_xiranite')

  const tankDef = isPumpableLiquid
    ? 'water_pump_1'
    : isPumpableGas
      ? 'gas_pump_1'
      : isGas
        ? 'gas_storager_1'
        : 'liquid_storager_1'

  const baseOffsets =
    side === 'top'
      ? [
          [-5, -5 - slotIndex * 4],
          [-2, -6 - slotIndex * 4],
          [-8, -4 - slotIndex * 4],
          [1, -6 - slotIndex * 4],
          [-5, -9 - slotIndex * 4],
        ]
      : [
          [-5, targetPort.y - 1 - slotIndex * 4],
          [-5, targetPort.y - 1 + slotIndex * 4],
          [-6, targetPort.y - 1 - slotIndex * 4],
          [-9, targetPort.y - 1],
          [-5, targetPort.y - 5],
          [-5, targetPort.y + 3],
        ]

  let pos = null
  for (const [ox, oy] of baseOffsets) {
    const tx = side === 'top' ? targetPort.x + ox : targetPort.x + ox
    const ty = side === 'top' ? targetPort.y + oy : oy
    if (b.isFree(tx, ty, 3, 3) && b.isFree(tx + 3, ty + 1, 1, 1)) {
      pos = { x: tx, y: ty }
      break
    }
  }
  if (!pos) throw new Error(`Cannot place ${tankDef} for ${itemId}`)

  let cfg = {}
  if (isPumpableLiquid) {
    cfg = {
      channelRecipes: {
        default: itemId === 'item_liquid_water' ? 'r_pump_water_basic' : 'r_pump_acid_basic',
      },
    }
  } else if (isPumpableGas) {
    b.add('aic_gas_vent', pos.x + 1, pos.y + 1, 0, { itemId, ratePerMin: 60 }, null, true)
    cfg = {
      channelRecipes: {
        default: itemId === 'item_gas_inert' ? 'r_gas_collector_inert_basic' : 'r_gas_collector_xiranite_basic',
      },
    }
  } else {
    cfg = {
      'storageSlotGroups[0].slots[0].initialItemType': itemId,
      'storageSlotGroups[0].slots[0].initialCount': 500,
      'storageSlotGroups[0].slots[0].ignoreStock': true,
    }
  }

  const src = b.add(tankDef, pos.x, pos.y, 0, cfg)
  const outGroup = defById[tankDef].portGroups.find((g) => g.direction === 'output')
  const sp = worldPort(src, outGroup.ports[0])
  b.routeWire(true, { x: sp.adjX, y: sp.adjY }, sp.outDir, { x: targetPort.adjX, y: targetPort.adjY }, targetPort.inDir)
  return src
}

function placeSink(b, itemDomainVal, sourcePort, slotIndex, side = 'bottom') {
  if (itemDomainVal === 1) {
    const lx = sourcePort.x - 1
    const ly = sourcePort.y + 2 + slotIndex * 2
    let pos = null
    for (const [ox, oy] of [
      [0, 0],
      [-3, 0],
      [3, 0],
      [0, 2],
      [-3, 2],
      [3, 2],
    ]) {
      if (b.isFree(lx + ox, ly + oy, 3, 1) && b.isFree(lx + ox + 1, ly + oy - 1, 1, 1)) {
        pos = { x: lx + ox, y: ly + oy }
        break
      }
    }
    if (!pos) throw new Error('Cannot place loader_1')
    const l = b.add('loader_1', pos.x, pos.y, 0)
    const tp = worldPort(l, defById.loader_1.portGroups[0].ports[0])
    b.routeWire(false, { x: sourcePort.adjX, y: sourcePort.adjY }, sourcePort.outDir, { x: tp.adjX, y: tp.adjY }, tp.inDir)
    return l
  }

  const tankDef = itemDomainVal === 4 ? 'gas_storager_1' : 'liquid_storager_1'
  const baseOffsets =
    side === 'right'
      ? [
          [sourcePort.x + 2, sourcePort.y - 1 + slotIndex * 4],
          [sourcePort.x + 3, sourcePort.y - 1 + slotIndex * 4],
          [sourcePort.x + 2, sourcePort.y - 1 - slotIndex * 4],
          [sourcePort.x + 6, sourcePort.y - 1],
          [sourcePort.x + 2, sourcePort.y + 3],
          [sourcePort.x + 2, sourcePort.y - 5],
        ]
      : [
          [sourcePort.x + 2, sourcePort.y - 1],
          [sourcePort.x + 2, sourcePort.y + 2],
          [sourcePort.x - 1, sourcePort.y + 3],
        ]
  let pos = null
  for (const [tx, ty] of baseOffsets) {
    if (b.isFree(tx, ty, 3, 3) && b.isFree(tx - 1, ty + 1, 1, 1)) {
      pos = { x: tx, y: ty }
      break
    }
  }
  if (!pos) throw new Error(`Cannot place ${tankDef}`)
  const tank = b.add(tankDef, pos.x, pos.y, 0)
  const inGroup = defById[tankDef].portGroups.find((g) => g.direction === 'input')
  const tp = worldPort(tank, inGroup.ports[0])
  b.routeWire(true, { x: sourcePort.adjX, y: sourcePort.adjY }, sourcePort.outDir, { x: tp.adjX, y: tp.adjY }, tp.inDir)
  return tank
}

// Build a single-machine standard unit (or compact variant) for ANY supported recipe
function buildSingleRecipeBlueprint(machineId, recipe, opts = {}) {
  const {
    category = 'unit',
    template = 'unit',
    compact = false,
    withBuffer = false,
    preferPump = true,
    idPrefix = 'aic-unit',
  } = opts
  const def = defById[machineId]
  const outPrimary = recipe.primaryOutputs?.[0] || recipe.outputs[0]?.itemId
  const outName = getItemName(outPrimary)
  const mName = getMachineName(machineId)
  const doms = new Set([...recipe.inputs, ...recipe.outputs].map((x) => itemDomain[x.itemId] ?? 1))
  const domTags = [...doms].map(domainLabel)
  const suffix =
    template === 'compact'
      ? '（紧凑单机版）'
      : template === 'buffer'
        ? '（防爆仓缓冲版）'
        : ''
  const name = `${mName} · ${outName}${suffix}`
  const bpId = `${idPrefix}-${machineId}-${recipe.id}`.replace(/[^a-zA-Z0-9_-]/g, '_')
  const tags = [mName, template === 'unit' ? '标准单元' : template === 'compact' ? '紧凑' : '防爆仓', ...domTags]
  if (withBuffer) tags.push('缓冲')
  const desc = `${mName}标准生产单元，执行配方 ${recipe.id}，主产 ${outName}（${((recipe.outputs[0]?.amount ?? 1) * 60) / recipe.durationSeconds}/分）`

  const b = new BlueprintBuilder(bpId, name, desc, pickBaseId(machineId, recipe), {
    category,
    author: 'AIC 自动生成器',
    tags: [...new Set(tags)],
    mainInputs: recipe.inputs.map((i) => i.itemId),
    mainOutputs: recipe.outputs.map((o) => o.itemId),
    machineId,
    recipeId: recipe.id,
    template,
  })

  // Special collectors with zero inputs
  if (machineId === 'water_pump_1') {
    const m = b.add(machineId, 0, 0, 0, { channelRecipes: { default: recipe.id } })
    const outG = def.portGroups.find((g) => g.direction === 'output')
    const sp = worldPort(m, outG.ports[0])
    placeSink(b, 2, sp, 0, 'right')
    return b.build()
  }
  if (machineId === 'gas_pump_1') {
    const gasItem = recipe.outputs[0].itemId
    b.add('aic_gas_vent', 1, 1, 0, { itemId: gasItem, ratePerMin: 60 }, null, true)
    const m = b.add(machineId, 0, 0, 0, { channelRecipes: { default: recipe.id } })
    const outG = def.portGroups.find((g) => g.direction === 'output')
    const sp = worldPort(m, outG.ports[0])
    placeSink(b, 4, sp, 0, 'right')
    return b.build()
  }

  // Configure machine channels and output acceptRules
  const cfg = { channelRecipes: getChannelConfig(machineId, recipe.id) }
  const solidOuts = recipe.outputs.filter((o) => (itemDomain[o.itemId] ?? 1) === 1)
  const fluidOuts = recipe.outputs.filter((o) => (itemDomain[o.itemId] ?? 1) !== 1)

  if (machineId === 'mix_pool_1' || machineId === 'mix_pool_2') {
    // mix_pool_* output ports default to kind: "none" — explicitly bind acceptRule for every connected output!
    if (solidOuts.length >= 1) {
      const solidOutG = def.portGroups[0]
      const pIdx = Math.floor(solidOutG.ports.length / 2)
      cfg[`portGroups[0].ports[${pIdx}].acceptRule`] = {
        base: { kind: 'item', itemId: solidOuts[0].itemId },
        exclude: [],
      }
    }
    if (fluidOuts.length >= 1) {
      cfg['portGroups[2].ports[0].acceptRule'] = {
        base: { kind: 'item', itemId: fluidOuts[0].itemId },
        exclude: [],
      }
    }
    if (fluidOuts.length >= 2) {
      cfg['portGroups[3].ports[0].acceptRule'] = {
        base: { kind: 'item', itemId: fluidOuts[1].itemId },
        exclude: [],
      }
    }
  } else if (fluidOuts.length >= 2 && machineId === 'liquid_purifier_1') {
    cfg['portGroups[1].ports[0].acceptRule'] = { base: { kind: 'item', itemId: fluidOuts[0].itemId }, exclude: [] }
    cfg['portGroups[1].ports[1].acceptRule'] = { base: { kind: 'item', itemId: fluidOuts[1].itemId }, exclude: [] }
  }

  const m = b.add(machineId, 0, 0, 0, cfg)

  // Track used ports per portGroup
  const usedPorts = new Map()
  const takePort = (pg, idx = null) => {
    const key = pg.id
    if (!usedPorts.has(key)) usedPorts.set(key, new Set())
    const set = usedPorts.get(key)
    const ports = pg.ports
    if (idx !== null && !set.has(idx) && ports[idx]) {
      set.add(idx)
      return ports[idx]
    }
    for (let i = 0; i < ports.length; i++) {
      if (!set.has(i)) {
        set.add(i)
        return ports[i]
      }
    }
    throw new Error(`No free port in ${pg.id} of ${machineId}`)
  }

  // Sort inputs by domain so solids come first (top) and fluids/gases on left
  const solidIns = recipe.inputs.filter((i) => (itemDomain[i.itemId] ?? 1) === 1)
  const fluidIns = recipe.inputs.filter((i) => (itemDomain[i.itemId] ?? 1) !== 1)

  // Place solid inputs
  const solidInGroup = def.portGroups.find((g) => g.direction === 'input' && !g.isPipe)
  solidIns.forEach((inp, idx) => {
    // Pick widely spaced ports when >= 2 solid inputs
    const ports = solidInGroup.ports
    let pIdx = idx
    if (solidIns.length === 1) pIdx = Math.floor(ports.length / 2)
    else if (solidIns.length === 2 && ports.length >= 3) pIdx = idx === 0 ? ports.length - 1 : 0
    const port = takePort(solidInGroup, pIdx)
    const wp = worldPort(m, port)
    // For compact single-input, try distance 1 (belt directly adjacent)
    if (compact && solidIns.length === 1) {
      const ux = wp.x - 1
      const uy = wp.y - 2
      if (b.isFree(ux, uy, 3, 1) && b.isFree(wp.x, wp.y - 1, 1, 1)) {
        const u = b.add('unloader_1', ux, uy, 0, {
          'storageSlotGroups[0].slots[0].lock': inp.itemId,
          'storageSlotGroups[0].slots[0].ignoreStock': true,
        })
        b.linkWarehouse(u.id, inp.itemId)
        b.add('belt_straight_1x1', wp.x, wp.y - 1, 90)
        return
      }
    }
    placeSource(b, inp.itemId, wp, idx, 'top', preferPump)
  })

  // Place fluid/gas inputs
  fluidIns.forEach((inp, idx) => {
    const dom = itemDomain[inp.itemId]
    const group = def.portGroups.find(
      (g) =>
        g.direction === 'input' &&
        g.isPipe &&
        g.id !== 'consume_input' &&
        ((g.ports[0]?.acceptRule?.base?.flags ?? 6) & dom) !== 0,
    )
    if (!group) throw new Error(`No fluid input portGroup for ${inp.itemId} on ${machineId}`)
    const pIdx = fluidIns.length === 1 ? 0 : idx
    const port = takePort(group, pIdx)
    const wp = worldPort(m, port)
    placeSource(b, inp.itemId, wp, idx, 'left', preferPump)
  })

  // Special: transmuter consume_input!
  const consumeGroup = def.portGroups.find((g) => g.id === 'consume_input')
  if (consumeGroup) {
    const fuelItem = machineId.startsWith('transmuter_1_') ? 'item_liquid_xiranite' : 'item_gas_xiranite'
    const wp = worldPort(m, consumeGroup.ports[0])
    placeSource(b, fuelItem, wp, 0, 'top', false)
  }

  // Place solid outputs
  const solidOutGroup = def.portGroups.find((g) => g.direction === 'output' && !g.isPipe)
  solidOuts.forEach((out, idx) => {
    const ports = solidOutGroup.ports
    const pIdx = solidOuts.length === 1 ? Math.floor(ports.length / 2) : idx === 0 ? ports.length - 1 : 0
    const port = takePort(solidOutGroup, pIdx)
    const wp = worldPort(m, port)
    if (withBuffer && idx === 0) {
      // Buffer variant: machine -> storager_1 (6x50 with warehouse_submit) -> log_splitter -> loader_1 (overflow relief)
      const sx = wp.x - 1
      const sy = wp.y + 2
      if (b.isFree(sx, sy, 3, 3) && b.isFree(wp.x, wp.y + 1, 1, 1)) {
        b.add('belt_straight_1x1', wp.x, wp.y + 1, 90)
        const st = b.add('storager_1', sx, sy, 0, {
          channelRecipes: { warehouse_submit: 'r_warehouse_submit' },
        })
        const stOut = worldPort(st, defById.storager_1.portGroups.find((g) => g.direction === 'output').ports[1])
        b.add('log_splitter', stOut.adjX, stOut.adjY, 0)
        b.add('belt_straight_1x1', stOut.adjX, stOut.adjY + 1, 90)
        b.add('loader_1', stOut.adjX - 1, stOut.adjY + 2, 0)
        // Secondary overflow branch to right loader
        b.add('belt_straight_1x1', stOut.adjX + 1, stOut.adjY, 0)
        b.add('belt_turn_cw_1x1', stOut.adjX + 2, stOut.adjY, 180)
        b.add('belt_straight_1x1', stOut.adjX + 2, stOut.adjY + 1, 90)
        b.add('loader_1', stOut.adjX + 2 - 1 + 1, stOut.adjY + 2, 0)
        return
      }
    }
    if (compact && solidOuts.length === 1) {
      const lx = wp.x - 1
      const ly = wp.y + 2
      if (b.isFree(lx, ly, 3, 1) && b.isFree(wp.x, wp.y + 1, 1, 1)) {
        b.add('belt_straight_1x1', wp.x, wp.y + 1, 90)
        b.add('loader_1', lx, ly, 0)
        return
      }
    }
    placeSink(b, 1, wp, idx, 'bottom')
  })

  // Place fluid/gas outputs
  if (machineId === 'mix_pool_1' || machineId === 'mix_pool_2') {
    if (fluidOuts.length >= 1) {
      placeSink(b, itemDomain[fluidOuts[0].itemId], worldPort(m, def.portGroups[2].ports[0]), 0, 'right')
    }
    if (fluidOuts.length >= 2) {
      placeSink(b, itemDomain[fluidOuts[1].itemId], worldPort(m, def.portGroups[3].ports[0]), 1, 'right')
    }
  } else {
    fluidOuts.forEach((out, idx) => {
      const dom = itemDomain[out.itemId]
      const group = def.portGroups.find(
        (g) =>
          g.direction === 'output' &&
          g.isPipe &&
          ((g.ports[0]?.acceptRule?.base?.flags ?? 6) & dom) !== 0,
      )
      if (!group) throw new Error(`No fluid output portGroup for ${out.itemId} on ${machineId}`)
      const port = takePort(group, idx === 0 ? 0 : Math.min(idx, group.ports.length - 1))
      const wp = worldPort(m, port)
      if (withBuffer && idx === 0) {
        // Double tank serial buffer for liquid/gas
        const tankDef = dom === 4 ? 'gas_storager_1' : 'liquid_storager_1'
        const tx1 = wp.x + 2
        const ty1 = wp.y - 1
        const tx2 = wp.x + 6
        const ty2 = wp.y - 1
        if (b.isFree(tx1, ty1, 3, 3) && b.isFree(tx2, ty2, 3, 3)) {
          const t1 = b.add(tankDef, tx1, ty1, 0)
          const t2 = b.add(tankDef, tx2, ty2, 0)
          const tp1 = worldPort(t1, defById[tankDef].portGroups.find((g) => g.direction === 'input').ports[0])
          const op1 = worldPort(t1, defById[tankDef].portGroups.find((g) => g.direction === 'output').ports[0])
          const tp2 = worldPort(t2, defById[tankDef].portGroups.find((g) => g.direction === 'input').ports[0])
          b.routeWire(true, { x: wp.adjX, y: wp.adjY }, wp.outDir, { x: tp1.adjX, y: tp1.adjY }, tp1.inDir)
          b.routeWire(true, { x: op1.adjX, y: op1.adjY }, op1.outDir, { x: tp2.adjX, y: tp2.adjY }, tp2.inDir)
          return
        }
      }
      placeSink(b, dom, wp, idx, 'right')
    })
  }

  // Place vaporizer_1 + gas_storager_1 when recipe requires an ambient gas environment
  if (recipe.requiredEnvironmentAnyOf?.length) {
    const envGas = recipe.requiredEnvironmentAnyOf[0]
    const fw = def.footprint.width
    const fh = def.footprint.height
    // vaporizer_1 (3x3) range localRect {x:-5,y:-5,width:13,height:13} must contain [0,0,fw,fh]
    let vPos = null
    for (let vy = fh - 8; vy <= 5; vy++) {
      for (let vx = fw - 8; vx <= 5; vx++) {
        if (vx - 5 > 0 || vy - 5 > 0 || vx + 8 < fw || vy + 8 < fh) continue
        if (b.isFree(vx, vy, 3, 3) && b.isFree(vx - 1, vy + 1, 1, 1)) {
          // Prefer below or right of the machine to keep input lines clear
          if (!vPos || vy > vPos.y || (vy === vPos.y && vx > vPos.x)) {
            vPos = { x: vx, y: vy }
          }
        }
      }
    }
    if (!vPos) throw new Error(`Cannot place vaporizer_1 for ${envGas}`)
    const vap = b.add('vaporizer_1', vPos.x, vPos.y, 0)
    const vapIn = worldPort(vap, defById.vaporizer_1.portGroups[0].ports[0])
    placeSource(b, envGas, vapIn, 0, 'left', false)
  }

  return b.build()
}

// Balanced full-belt / full-pipe parallel array variant (N = 2..4)
function buildBalancedVariant(machineId, recipe) {
  const def = defById[machineId]
  const outItem = recipe.outputs[0]
  const outDomain = itemDomain[outItem.itemId] ?? 1
  const singlePerMin = (outItem.amount * 60) / recipe.durationSeconds
  const targetRate = outDomain === 1 ? 30 : 120
  const N = Math.max(2, Math.min(4, Math.ceil(targetRate / Math.max(1, singlePerMin))))

  const outName = getItemName(outItem.itemId)
  const mName = getMachineName(machineId)
  const bpId = `aic-var-balanced-${machineId}-${recipe.id}`.replace(/[^a-zA-Z0-9_-]/g, '_')
  const name = `${mName} · ${outName}（${N}机满带配平版）`
  const desc = `按 ${targetRate}/分 目标配平 ${N} 台${mName}并联阵列（单机 ${singlePerMin}/分），配备分流/汇流总线`

  const b = new BlueprintBuilder(bpId, name, desc, pickBaseId(machineId, recipe), {
    category: 'variant',
    author: 'AIC 自动生成器',
    tags: [mName, outDomain === 1 ? '满带' : '满管', '配平', '并联', domainLabel(outDomain)],
    mainInputs: recipe.inputs.map((i) => i.itemId),
    mainOutputs: recipe.outputs.map((o) => o.itemId),
    machineId,
    recipeId: recipe.id,
    template: 'balanced',
  })

  // Solid single-input / single-output balanced bus
  if (outDomain === 1 && recipe.inputs.length === 1 && (itemDomain[recipe.inputs[0].itemId] ?? 1) === 1 && recipe.outputs.length === 1) {
    const fw = def.footprint.width
    const fh = def.footprint.height
    const pitch = fw + 1
    const inp = recipe.inputs[0].itemId

    // Place machines in a horizontal row
    const machines = []
    for (let i = 0; i < N; i++) {
      machines.push(b.add(machineId, i * pitch, 0, 0, { channelRecipes: { default: recipe.id } }))
    }

    // Input splitter tree along row y = -2
    const busY = -2
    const totalCols = (N - 1) * pitch + Math.floor(fw / 2)
    // Main unloader feeding left side or center splitter
    const u = b.add('unloader_1', -1, busY - 2, 0, {
      'storageSlotGroups[0].slots[0].lock': inp,
      'storageSlotGroups[0].slots[0].ignoreStock': true,
    })
    b.linkWarehouse(u.id, inp)
    b.add('belt_straight_1x1', 0, busY - 1, 90)
    // Simple chain of log_splitters at machine input columns
    const inCols = machines.map((m) => m.position.x + Math.floor(fw / 2))
    // Feed from col 0? Ensure unloader aligns with inCols[0]
    b.entities[u.id].position.x = inCols[0] - 1
    // Fix occupancy for moved unloader (simpler: remove & recreate? Just start x carefully!)
    // Actually let's use exact inCols[0] in a clean rebuild helper below.
    return buildCleanSolidBalanced(bpId, name, desc, machineId, recipe, N)
  }

  // Multi-input solid or fluid: parallel independent lanes merged into shared sink
  const fw = def.footprint.width
  const fh = def.footprint.height
  const pitch = fw + 10
  for (let i = 0; i < N; i++) {
    const ox = i * pitch
    const m = b.add(machineId, ox, 0, 0, { channelRecipes: getChannelConfig(machineId, recipe.id) })
    const solidIns = recipe.inputs.filter((x) => (itemDomain[x.itemId] ?? 1) === 1)
    const fluidIns = recipe.inputs.filter((x) => (itemDomain[x.itemId] ?? 1) !== 1)
    const solidInG = def.portGroups.find((g) => g.direction === 'input' && !g.isPipe)
    solidIns.forEach((inp, idx) => {
      const pIdx = solidIns.length === 1 ? Math.floor(solidInG.ports.length / 2) : idx === 0 ? solidInG.ports.length - 1 : 0
      placeSource(b, inp.itemId, worldPort(m, solidInG.ports[pIdx]), idx, 'top', false)
    })
    fluidIns.forEach((inp, idx) => {
      const dom = itemDomain[inp.itemId]
      const g = def.portGroups.find((pg) => pg.direction === 'input' && pg.isPipe && pg.id !== 'consume_input' && ((pg.ports[0]?.acceptRule?.base?.flags ?? 6) & dom) !== 0)
      placeSource(b, inp.itemId, worldPort(m, g.ports[Math.min(idx, g.ports.length - 1)]), idx, 'left', false)
    })
    const consumeG = def.portGroups.find((g) => g.id === 'consume_input')
    if (consumeG) {
      placeSource(b, machineId.startsWith('transmuter_1_') ? 'item_liquid_xiranite' : 'item_gas_xiranite', worldPort(m, consumeG.ports[0]), 0, 'top', false)
    }
    const solidOutG = def.portGroups.find((g) => g.direction === 'output' && !g.isPipe)
    if (recipe.outputs.some((o) => (itemDomain[o.itemId] ?? 1) === 1)) {
      const pIdx = Math.floor(solidOutG.ports.length / 2)
      placeSink(b, 1, worldPort(m, solidOutG.ports[pIdx]), 0, 'bottom')
    }
    recipe.outputs.filter((o) => (itemDomain[o.itemId] ?? 1) !== 1).forEach((o, idx) => {
      const dom = itemDomain[o.itemId]
      const g = def.portGroups.find((pg) => pg.direction === 'output' && pg.isPipe && ((pg.ports[0]?.acceptRule?.base?.flags ?? 6) & dom) !== 0)
      placeSink(b, dom, worldPort(m, g.ports[Math.min(idx, g.ports.length - 1)]), idx, 'right')
    })
  }
  return b.build()
}

function buildCleanSolidBalanced(bpId, name, desc, machineId, recipe, N) {
  const def = defById[machineId]
  const fw = def.footprint.width
  const fh = def.footprint.height
  const pitch = fw + 1
  const inp = recipe.inputs[0].itemId
  const out = recipe.outputs[0].itemId
  const mName = getMachineName(machineId)

  const b = new BlueprintBuilder(bpId, name, desc, pickBaseId(machineId, recipe), {
    category: 'variant',
    author: 'AIC 自动生成器',
    tags: [mName, '满带', '配平', '并联', '固体'],
    mainInputs: [inp],
    mainOutputs: [out],
    machineId,
    recipeId: recipe.id,
    template: 'balanced',
  })

  const machines = []
  const cols = []
  for (let i = 0; i < N; i++) {
    const m = b.add(machineId, i * pitch, 0, 0, { channelRecipes: { default: recipe.id } })
    machines.push(m)
    cols.push(m.position.x + Math.floor(fw / 2))
  }

  // Input distribution bus at y = -2 using log_splitter chain (input NORTH, outputs SOUTH + EAST)
  // For the last machine, plain turn_cw rot 270 (N->W? no N->S straight!)
  const busY = -2
  const u = b.add('unloader_1', cols[0] - 1, busY - 2, 0, {
    'storageSlotGroups[0].slots[0].lock': inp,
    'storageSlotGroups[0].slots[0].ignoreStock': true,
  })
  b.linkWarehouse(u.id, inp)
  b.add('belt_straight_1x1', cols[0], busY - 1, 90)
  for (let i = 0; i < N; i++) {
    const c = cols[i]
    if (i < N - 1) {
      // Wait: splitter outputs EAST, WEST, SOUTH; input must be NORTH (or wait: splitter i>0 receives from WEST!)
      // So splitter i=0 (rot 0): in NORTH, out SOUTH + EAST.
      // For i>0: splitter rotated 270 has in WEST, out NORTH, SOUTH, EAST!
      b.add('log_splitter', c, busY, i === 0 ? 0 : 270)
      b.add('belt_straight_1x1', c, busY + 1, 90)
      const nextC = cols[i + 1]
      for (let x = c + 1; x < nextC; x++) {
        b.add('belt_straight_1x1', x, busY, 0)
      }
    } else {
      // Last column: enters from WEST, turns SOUTH via turn_ccw rot 90 (W->S)
      b.add('belt_turn_ccw_1x1', c, busY, 90)
      b.add('belt_straight_1x1', c, busY + 1, 90)
    }
  }

  // Output merge bus at y = fh + 1 using log_converger chain flowing WEST to cols[0] -> loader_1
  const outY = fh + 1
  for (let i = N - 1; i >= 0; i--) {
    const c = cols[i]
    b.add('belt_straight_1x1', c, fh, 90)
    if (i === N - 1) {
      // Enter from NORTH, turn WEST (N->W = turn_ccw rot 180)
      b.add('belt_turn_ccw_1x1', c, outY, 180)
    } else if (i > 0) {
      // converger rot 90: inputs EAST, SOUTH, NORTH; output WEST!
      b.add('log_converger', c, outY, 90)
    } else {
      // col 0: converger rot 0: inputs NORTH, EAST, WEST; output SOUTH -> loader_1!
      b.add('log_converger', c, outY, 0)
    }
    if (i > 0) {
      const prevC = cols[i - 1]
      for (let x = c - 1; x > prevC; x--) {
        b.add('belt_straight_1x1', x, outY, 180)
      }
    }
  }
  b.add('belt_straight_1x1', cols[0], outY + 1, 90)
  b.add('loader_1', cols[0] - 1, outY + 2, 0)

  return b.build()
}

// Multi-stage recipe dependency chain (2-3 stages, linear solid/fluid chains)
function buildChainBlueprint(chainRecipes, tag) {
  const names = chainRecipes.map((r) => getItemName(r.outputs[0].itemId))
  const finalItem = chainRecipes[chainRecipes.length - 1].outputs[0].itemId
  const bpId = `aic-var-chain-${chainRecipes.map((r) => r.id).join('__')}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96)
  const name = `联产链 · ${names.join(' → ')}`
  const desc = `${chainRecipes.length} 级自动联产链（${names.join(' → ')}），涵盖 ${chainRecipes.map((r) => getMachineName(r.machineId)).join(' → ')}`
  const tags = ['联产链', `${chainRecipes.length}级`, ...new Set(chainRecipes.map((r) => getMachineName(r.machineId)))]
  if (tag) tags.push(tag)

  const b = new BlueprintBuilder(bpId, name, desc, pickBaseId(chainRecipes[chainRecipes.length - 1].machineId, chainRecipes[chainRecipes.length - 1]), {
    category: 'variant',
    author: 'AIC 自动生成器',
    tags,
    mainInputs: chainRecipes[0].inputs.map((i) => i.itemId),
    mainOutputs: [finalItem],
    machineId: chainRecipes[chainRecipes.length - 1].machineId,
    recipeId: chainRecipes[chainRecipes.length - 1].id,
    template: 'chain',
  })

  // Place stages vertically down (solid-only intermediate links)
  let curY = 0
  let prevOutPort = null
  let prevItem = null

  for (let i = 0; i < chainRecipes.length; i++) {
    const r = chainRecipes[i]
    const def = defById[r.machineId]
    const fw = def.footprint.width
    const fh = def.footprint.height
    const x = -Math.floor(fw / 2)
    const m = b.add(r.machineId, x, curY, 0, { channelRecipes: getChannelConfig(r.machineId, r.id) })

    const solidInG = def.portGroups.find((g) => g.direction === 'input' && !g.isPipe)
    const solidOutG = def.portGroups.find((g) => g.direction === 'output' && !g.isPipe)

    // Connect solid inputs
    const solidIns = r.inputs.filter((inp) => (itemDomain[inp.itemId] ?? 1) === 1)
    let connectedPrev = false
    solidIns.forEach((inp, idx) => {
      const pIdx = solidIns.length === 1 ? Math.floor(solidInG.ports.length / 2) : idx === 0 ? solidInG.ports.length - 1 : 0
      const tp = worldPort(m, solidInG.ports[pIdx])
      if (!connectedPrev && prevOutPort && inp.itemId === prevItem) {
        b.routeWire(false, { x: prevOutPort.adjX, y: prevOutPort.adjY }, prevOutPort.outDir, { x: tp.adjX, y: tp.adjY }, tp.inDir)
        connectedPrev = true
      } else {
        placeSource(b, inp.itemId, tp, idx, 'top', false)
      }
    })

    // Connect any fluid/gas inputs
    const fluidIns = r.inputs.filter((inp) => (itemDomain[inp.itemId] ?? 1) !== 1)
    fluidIns.forEach((inp, idx) => {
      const dom = itemDomain[inp.itemId]
      const g = def.portGroups.find((pg) => pg.direction === 'input' && pg.isPipe && pg.id !== 'consume_input' && ((pg.ports[0]?.acceptRule?.base?.flags ?? 6) & dom) !== 0)
      placeSource(b, inp.itemId, worldPort(m, g.ports[Math.min(idx, g.ports.length - 1)]), idx, 'left', false)
    })

    const consumeG = def.portGroups.find((g) => g.id === 'consume_input')
    if (consumeG) {
      placeSource(b, r.machineId.startsWith('transmuter_1_') ? 'item_liquid_xiranite' : 'item_gas_xiranite', worldPort(m, consumeG.ports[0]), 0, 'top', false)
    }

    // Output
    if (i < chainRecipes.length - 1) {
      const nextOutDom = itemDomain[r.outputs[0].itemId] ?? 1
      if (nextOutDom === 1) {
        prevOutPort = worldPort(m, solidOutG.ports[Math.floor(solidOutG.ports.length / 2)])
        prevItem = r.outputs[0].itemId
      } else {
        const g = def.portGroups.find((pg) => pg.direction === 'output' && pg.isPipe && ((pg.ports[0]?.acceptRule?.base?.flags ?? 6) & nextOutDom) !== 0)
        prevOutPort = worldPort(m, g.ports[0])
        prevItem = r.outputs[0].itemId
      }
    } else {
      // Final stage outputs
      if (r.outputs.some((o) => (itemDomain[o.itemId] ?? 1) === 1)) {
        placeSink(b, 1, worldPort(m, solidOutG.ports[Math.floor(solidOutG.ports.length / 2)]), 0, 'bottom')
      }
      r.outputs.filter((o) => (itemDomain[o.itemId] ?? 1) !== 1).forEach((o, idx) => {
        const dom = itemDomain[o.itemId]
        const g = def.portGroups.find((pg) => pg.direction === 'output' && pg.isPipe && ((pg.ports[0]?.acceptRule?.base?.flags ?? 6) & dom) !== 0)
        placeSink(b, dom, worldPort(m, g.ports[Math.min(idx, g.ports.length - 1)]), idx, 'right')
      })
    }

    curY += fh + 3
  }
  return b.build()
}

// ---------- Select recipes & generate ----------
const UNIT_MACHINES = [
  'furnance_1',
  'furnance_1_liquid',
  'grinder_1',
  'tools_asm_mc_1',
  'seedcol_1',
  'cmpt_mc_1',
  'shaper_1',
  'shaper_1_gas',
  'winder_1',
  'thickener_1',
  'planter_1',
  'planter_1_liquid',
  'xiranite_oven_1',
  'mix_pool_1',
  'mix_pool_2',
  'liquid_purifier_1',
  'liquid_purifier_1_gas',
  'gas_reactor_1',
  'transmuter_1_gastrans',
  'transmuter_1_liquidtrans',
  'transmuter_2_gastrans',
  'transmuter_2_solidtrans',
  'water_pump_1',
  'gas_pump_1',
  'filling_pd_mc_1',
]

function usableRecipes(machineId) {
  return (recipesByMachine.get(machineId) || []).filter((r) => {
    if (!r.outputs || r.outputs.length === 0) return false
    const tags = r.tags || []
    if (tags.includes('ConsumptionChannelRecipe') || tags.includes('ToolboxHidden')) return false
    if (tags.some((t) => t.startsWith('activity:'))) return false
    const items = [...r.inputs, ...r.outputs].map((x) => x.itemId)
    if (items.some((id) => id.startsWith('item_activity_'))) return false
    return true
  })
}

function pickRepresentative(list, maxCount) {
  // Prefer recipes with shorter inputs & non-activity & diverse liquid/gas items
  const scored = list.map((r) => {
    const isAct = (r.tags || []).some((t) => t.startsWith('activity:')) ? 1 : 0
    return { r, score: isAct * 10 + r.inputs.length }
  })
  scored.sort((a, b) => a.score - b.score || a.r.id.localeCompare(b.r.id))
  const seenKey = new Set()
  const chosen = []
  for (const { r } of scored) {
    const key = r.outputs[0].itemId
    if (seenKey.has(key)) continue
    seenKey.add(key)
    chosen.push(r)
    if (chosen.length >= maxCount) break
  }
  return chosen
}

// Clean output directory first
if (fs.existsSync(OUT_DIR)) {
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (f.endsWith('.json')) fs.unlinkSync(path.join(OUT_DIR, f))
  }
} else {
  fs.mkdirSync(OUT_DIR, { recursive: true })
}

const generated = []
const skipped = []
const seenIds = new Set()

function emitBlueprint(bp, folderPrefix) {
  if (seenIds.has(bp.blueprintId)) {
    skipped.push({ id: bp.blueprintId, reason: 'duplicate id' })
    return
  }
  seenIds.add(bp.blueprintId)
  const fileName = `${folderPrefix}-${bp.blueprintId}.json`
  fs.writeFileSync(path.join(OUT_DIR, fileName), JSON.stringify(bp))
  generated.push({ fileName, id: bp.blueprintId, category: bp.aicMeta.category, template: bp.aicMeta.template, name: bp.name })
}

// 1. Single-recipe standard units (~240+)
const allUnitEntries = []
for (const m of UNIT_MACHINES) {
  const rs = usableRecipes(m)
  for (const r of rs) {
    allUnitEntries.push({ m, r })
  }
}
for (const r of pickRepresentative(usableRecipes('filling_pd_mc_1_liquid'), 32)) {
  allUnitEntries.push({ m: 'filling_pd_mc_1_liquid', r })
}
for (const r of pickRepresentative(usableRecipes('dismantler_1'), 28)) {
  allUnitEntries.push({ m: 'dismantler_1', r })
}

for (const { m, r } of allUnitEntries) {
  try {
    const bp = buildSingleRecipeBlueprint(m, r, { category: 'unit', template: 'unit', idPrefix: 'aic-unit' })
    emitBlueprint(bp, 'unit')
  } catch (e) {
    skipped.push({ id: `${m}:${r.id}`, reason: e.message })
  }
}

// 2. Variants: pick 40 high-frequency core recipes across solid / liquid / gas
const corePattern = /iron|copper|originium|amethyst|crystal|xiranite|quartz|carbon|grass|needle|battery|capsule|bottle|gas_inert|gas_acid|liquid_water|liquid_acid|liquid_sewage/i
const variantPool = allUnitEntries.filter(
  ({ m, r }) =>
    m !== 'water_pump_1' &&
    m !== 'gas_pump_1' &&
    m !== 'mix_pool_2' &&
    m !== 'dismantler_1' &&
    r.outputs.length === 1 &&
    (corePattern.test(r.outputs[0].itemId) || corePattern.test(r.id)),
)
// Prioritize diverse machines & single-input solid recipes first
const priorityMachines = new Set(['furnance_1', 'grinder_1', 'cmpt_mc_1', 'shaper_1', 'winder_1', 'thickener_1', 'seedcol_1', 'tools_asm_mc_1', 'filling_pd_mc_1', 'planter_1', 'xiranite_oven_1', 'transmuter_1_gastrans', 'transmuter_2_gastrans', 'transmuter_2_solidtrans', 'liquid_purifier_1_gas'])
variantPool.sort((a, b) => {
  const pa = priorityMachines.has(a.m) ? 0 : 1
  const pb = priorityMachines.has(b.m) ? 0 : 1
  if (pa !== pb) return pa - pb
  return a.r.inputs.length - b.r.inputs.length || a.r.id.localeCompare(b.r.id)
})

const selectedVariants = []
const usedOutItems = new Set()
for (const entry of variantPool) {
  const outId = entry.r.outputs[0].itemId
  if (usedOutItems.has(outId)) continue
  usedOutItems.add(outId)
  selectedVariants.push(entry)
  if (selectedVariants.length >= 42) break
}

for (const { m, r } of selectedVariants) {
  // 2a. Compact single-machine variant
  try {
    emitBlueprint(
      buildSingleRecipeBlueprint(m, r, {
        category: 'variant',
        template: 'compact',
        compact: true,
        preferPump: false,
        idPrefix: 'aic-var-compact',
      }),
      'var',
    )
  } catch (e) {
    skipped.push({ id: `compact:${m}:${r.id}`, reason: e.message })
  }

  // 2b. Balanced full-belt / full-pipe parallel array variant
  try {
    emitBlueprint(buildBalancedVariant(m, r), 'var')
  } catch (e) {
    skipped.push({ id: `balanced:${m}:${r.id}`, reason: e.message })
  }

  // 2c. Anti-overflow buffer variant
  try {
    emitBlueprint(
      buildSingleRecipeBlueprint(m, r, {
        category: 'variant',
        template: 'buffer',
        withBuffer: true,
        preferPump: false,
        idPrefix: 'aic-var-buffer',
      }),
      'var',
    )
  } catch (e) {
    skipped.push({ id: `buffer:${m}:${r.id}`, reason: e.message })
  }
}

// 2d. Multi-stage recipe dependency chains (2-3 stage solid/mixed chains)
const recipeByOutput = new Map()
for (const { m, r } of allUnitEntries) {
  if (m === 'water_pump_1' || m === 'gas_pump_1' || m === 'dismantler_1' || m === 'mix_pool_2') continue
  if (r.outputs.length !== 1) continue
  const dom = itemDomain[r.outputs[0].itemId] ?? 1
  if (dom !== 1) continue
  if (r.inputs.length !== 1 || (itemDomain[r.inputs[0].itemId] ?? 1) !== 1) continue
  const outId = r.outputs[0].itemId
  if (!recipeByOutput.has(outId)) recipeByOutput.set(outId, [])
  recipeByOutput.get(outId).push(r)
}

const chainKeys = new Set()
let chainCount = 0
for (const [outId, stage2List] of recipeByOutput.entries()) {
  if (chainCount >= 32) break
  for (const s2 of stage2List) {
    if (chainCount >= 32) break
    const mid = s2.inputs[0].itemId
    const s1List = recipeByOutput.get(mid)
    if (!s1List || s1List.length === 0) continue
    const s1 = s1List[0]
    if (s1.machineId === s2.machineId && s1.id === s2.id) continue
    if (s1.inputs[0].itemId === outId) continue // avoid 2-cycle

    // Try extending to 3-stage if a consumer exists!
    const s3Candidates = [...recipeByOutput.values()].flat().filter((r) => r.inputs[0].itemId === outId && r.outputs[0].itemId !== mid && r.outputs[0].itemId !== s1.inputs[0].itemId)
    const chain = s3Candidates.length > 0 ? [s1, s2, s3Candidates[0]] : [s1, s2]
    const ck = chain.map((r) => r.id).join('->')
    if (chainKeys.has(ck)) continue
    chainKeys.add(ck)
    try {
      emitBlueprint(buildChainBlueprint(chain, chain.length === 3 ? '三级链' : '二级链'), 'var')
      chainCount++
    } catch (e) {
      skipped.push({ id: `chain:${ck}`, reason: e.message })
    }
  }
}

const byCat = {}
const byTpl = {}
for (const g of generated) {
  byCat[g.category] = (byCat[g.category] || 0) + 1
  byTpl[g.template] = (byTpl[g.template] || 0) + 1
}
console.log(`Generated ${generated.length} blueprints in ${OUT_DIR}`)
console.log('By category:', byCat)
console.log('By template:', byTpl)
if (skipped.length > 0) {
  console.log(`Skipped ${skipped.length}:`, skipped.slice(0, 15))
}
