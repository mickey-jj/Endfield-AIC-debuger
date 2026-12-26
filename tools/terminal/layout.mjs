// Build-time Schema 7 layout. Use the editor's actual rotation, medium and overlap rules.
import { readFileSync } from 'node:fs'
import registry from '../../vendor/IndustrialPlanner/src/shared/i18n/zh-cn/registry.ts'
import { ports, rect, bounds, steps, overlap } from '../../frontend/src/pages/workbench/geometry.ts'
import { spacing } from '../../frontend/src/pages/workbench/resources.ts'

const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
export const c = read('backend/src/main/resources/dense-static-catalog.json')
c.defs = Object.fromEntries(c.definitions.map((d) => [d.id, d]))
export const names = Object.fromEntries(read('godot/data/catalog.json').items.map((i) => [i.id, i.name]))
for (const { id } of c.itemDefinitions) names[id] ??= registry['registry.item.' + id + '.name']
export const item = (id) => 'item_' + id
export const lock = 'storageSlotGroups[0].slots[0].lock'
export const pieces = new Map()
for (const id of c.rules.transportDefinitionIds) {
  for (const rotation of [0, 90, 180, 270]) {
    const ps = ports(c, { definitionId: id, position: { x: 0, y: 0 }, rotation })
    const input = ps.find((p) => p.input)
    const output = ps.find((p) => !p.input)
    pieces.set([input.pipe, (input.dir + 2) % 4, output.dir].join(), { definitionId: id, rotation })
  }
}

export function machine(definitionId, config = {}, rotation = 0) {
  const e = { definitionId, config, rotation, position: { x: 0, y: 0 }, tags: [] }
  const { w, h } = rect(c, e)
  return { w, h, nodes: [e], links: [], out: [e] }
}
export const feed = (id) => machine('unloader_1', { [lock]: item(id) })

// A block owns its nodes. Move each block once into its parent, keeping references to port endpoints.
export function combine(entries, links, out) {
  const nodes = entries.flatMap(([block, x, y]) =>
    block.nodes.map((e) => {
      e.position = { x: e.position.x + x, y: e.position.y + y }
      return e
    }),
  )
  const { x, y, w, h } = bounds(c, nodes)
  for (const e of nodes) e.position = { x: e.position.x - x, y: e.position.y - y }
  return { nodes, w, h, out, links: [...entries.flatMap(([b]) => b.links), ...links] }
}
export const row = (...blocks) => {
  let x = 0
  return combine(
    blocks.map((b) => {
      const left = x
      x += b.w
      return [b, left, 0]
    }),
    [],
    blocks.flatMap((b) => b.out),
  )
}
export const edges = (from, to, options = {}) => from.out.map((a) => ({ a, b: to.out[0], ...options }))

// Multi-source breadth-first search between all currently usable input and output ports.
// A state stores its arrival heading, so even a single corner tile has both ends checked.
function route({ a, b, fluid, consume = false }, grid, width, height, result) {
  const pipe = !!fluid
  const mask = pipe ? 2 : 1
  const offset = [-width, 1, width, -1]
  function endpoint(p) {
    const { x, y } = p.neighbor
    return y * width + x
  }
  function open(p) {
    const { x, y } = p.neighbor
    return p.pipe === pipe && x >= 0 && y >= 0 && x < width && y < height && !(grid[endpoint(p)] & mask)
  }
  const sources = ports(c, a).filter((p) => !p.input && open(p))
  const targets = ports(c, b).filter((p) => p.input && open(p) && (p.group.id === 'consume_input') === consume)
  if (!sources.length || !targets.length) return false
  const cross = new Map()
  if (!pipe)
    for (const e of result) {
      if (e.definitionId === 'belt_straight_1x1') cross.set(e.position.y * width + e.position.x, e)
    }
  const queue = new Int32Array(grid.length * 4)
  const prev = new Int32Array(queue.length)
  const ends = new Map(targets.map((t) => [endpoint(t), (t.dir + 2) % 4]))
  let tail = 0
  for (const p of sources) {
    const state = endpoint(p) * 4 + p.dir
    queue[tail++] = state
    prev[state] = -1
  }
  for (let head = 0; head < tail; head++) {
    const state = queue[head],
      pos = state >> 2,
      dir = state % 4
    let out = ends.get(pos)
    if (out !== undefined && (dir + 2) % 4 !== out) {
      for (let s = state; s >= 0; s = prev[s] - 1) {
        const n = s >> 2
        if (grid[n] & mask) {
          const existing = cross.get(n)
          if (!existing || existing.definitionId !== 'belt_straight_1x1' || s % 4 !== out) return false
          existing.definitionId = 'log_connector'
          existing.rotation = 0
        } else {
          grid[n] |= mask
          result.push({
            ...pieces.get([pipe, s % 4, out].join()),
            config: {},
            tags: [],
            position: { x: n % width, y: Math.floor(n / width) },
          })
        }
        out = s % 4
        if (prev[s] === -1) {
          const src = sources.find((p) => endpoint(p) === n && p.dir === out)
          if (a.definitionId.startsWith('mix_pool_')) {
            const id = fluid ?? a.product
            a.config[`portGroups[${src.i}].ports[${src.j}].acceptRule`] = {
              base: { kind: 'item', itemId: item(id) },
              exclude: [],
            }
          }
        }
      }
      return true
    }
    const dirs = [(dir + 1) % 4, (dir + 3) % 4]
    if (dir % 2) dirs.unshift(dir)
    else dirs.push(dir)
    for (const d of cross.has(pos) ? [dir] : dirs) {
      const x = (pos % width) + steps[d].x
      const n = pos + offset[d],
        s = n * 4 + d
      if (x < 0 || x >= width || n < 0 || n >= grid.length || prev[s]) continue
      if (grid[n] & mask && (!cross.has(n) || (cross.get(n).rotation / 90) % 2 !== d % 2)) continue
      queue[tail++] = s
      prev[s] = state + 1
    }
  }
  return false
}

function cover(nodes, grid, width, height) {
  const range = c.defs.power_diffuser_1.ranges.find((r) => r.interactionKind === 'power').localRect
  let need = nodes.filter((e) => c.defs[e.definitionId].requiresPower).map((e) => rect(c, e))
  const free = (x, y) => x < 0 || x >= width || !grid[y * width + x]
  const pylons = []
  while (need.length) {
    let best
    for (let x = -2; x <= width; x++) {
      for (let y = 0; y <= height - 2; y++) {
        if (!free(x, y) || !free(x + 1, y) || !free(x, y + 1) || !free(x + 1, y + 1)) continue
        if (pylons.some((e) => Math.abs(e.position.x - x) < 2 && Math.abs(e.position.y - y) < 2)) continue
        const remaining = need.filter(
          (r) =>
            x + range.x >= r.x + r.w ||
            x + range.x + range.width <= r.x ||
            y + range.y >= r.y + r.h ||
            y + range.y + range.height <= r.y,
        )
        if (remaining.length === need.length) continue
        const score = Math.max(-x, x + 2 - width, 0) * 1000 + remaining.length
        if (!best || score < best.score) best = { x, y, score, remaining }
      }
    }
    if (!best) return false
    const e = machine('power_diffuser_1').out[0]
    e.position = { x: best.x, y: best.y }
    pylons.push(e)
    need = best.remaining
  }
  nodes.push(...pylons)
  return true
}

export function lay(block, branch) {
  const { w, h, nodes, links } = block
  const grid = new Uint8Array(w * h)
  nodes.forEach((e, i) => {
    e.id = 'line_' + (i + 1)
  })
  for (const e of nodes) {
    if (e.definitionId === 'aic_gas_vent') continue
    if (spacing(c, e, nodes)) return
    const r = rect(c, e)
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        if (grid[y * w + x]) return
        grid[y * w + x] = ['unloader_1', 'loader_1'].includes(e.definitionId) ? 1 : 3
      }
  }
  const distance = ({ a, b }) => {
    const r = rect(c, a),
      t = rect(c, b)
    return Math.abs(r.x + r.w / 2 - t.x - t.w / 2) + Math.abs(r.y + r.h / 2 - t.y - t.h / 2)
  }
  const shortest = [...links].sort((a, b) => distance(a) - distance(b))
  for (const order of [shortest, links, [...links].reverse()]) {
    const occupied = grid.slice(),
      wires = []
    const paths = []
    const failed = order.find((link) => {
      const start = wires.length
      if (!route(link, occupied, w, h, wires)) return true
      if (branch) paths.push({ ...link, cells: wires.slice(start) })
    })
    if (failed) {
      if (process.env.AIC_LAYOUT_DEBUG)
        console.log(
          'route failed',
          failed.a.product ?? failed.a.definitionId,
          failed.a.position,
          failed.b.product ?? failed.b.definitionId,
          failed.b.position,
          failed.fluid,
        )
      continue
    }
    const result = [...nodes, ...wires]
    const extra = branch?.(paths, occupied, w, h)
    if (branch && !extra) continue
    if (extra) {
      result.push(...extra.entities)
      for (const e of result) e.position = { x: e.position.x - extra.x, y: e.position.y - extra.y }
    }
    if (!cover(result, extra?.grid ?? occupied, extra?.width ?? w, extra?.height ?? h)) continue
    if (overlap(c, result)) throw Error(overlap(c, result))
    const box = bounds(c, result)
    result.forEach((e, i) => {
      e.id = 'line_' + (i + 1)
      e.position = { x: e.position.x - box.x, y: e.position.y - box.y }
    })
    return { nodes: result, area: box.w * box.h, width: box.w, height: box.h, branch: extra?.info }
  }
}

// Rotate the complete module including its belts' future endpoints and the vent under each pump.
export function rotate(block, turns) {
  for (let i = 0; i < turns; i++) {
    for (const e of block.nodes) {
      const r = rect(c, e)
      e.position = { x: block.h - r.y - r.h, y: r.x }
      e.rotation = (e.rotation + 90) % 360
    }
    const width = block.w
    block.w = block.h
    block.h = width
  }
  return block
}
