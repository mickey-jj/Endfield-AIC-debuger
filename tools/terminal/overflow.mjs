import { ports, rect, steps, bounds } from '../../frontend/src/pages/workbench/geometry.ts'
import { c, combine, item, lock, machine, pieces, rotate } from './layout.mjs'
import { craft, box } from './modules.mjs'

// A crop with no intermediate gets a second recipe. Other lines take a finished
// intermediate off the existing conveyor, before it enters the final machine.
function destination(seed, fluid) {
  if (!seed) return machine(fluid ? 'liquid_storager_1' : 'loader_1')
  const collector = craft(seed, 'seedcol_1')
  const store = box()
  const belt = () => machine('belt_straight_1x1', {}, 90)
  return combine(
    [
      [collector, 0, 0],
      [belt(), 1, 5],
      [belt(), 2, 5],
      [store, 1, 6],
    ],
    [],
    store.out,
  )
}

function receivers(seed, fluid) {
  return [0, 1, 2, 3].flatMap((turns) => {
    const block = rotate(destination(seed, fluid), turns)
    return ports(c, block.nodes[0])
      .filter((p) => p.input)
      .map((p) => ({ block, dir: (p.dir + 2) % 4, cell: p.cell }))
  })
}
function tap(cell) {
  const [input, output] = [true, false].map((i) => ports(c, cell).find((p) => p.input === i))
  const splitter = machine(input.pipe ? 'pipe_splitter' : 'log_splitter', {}, input.dir * 90).nodes[0]
  splitter.position = cell.position
  const outputs = ports(c, splitter).filter((p) => !p.input)
  splitter.config = {
    customPortPriorityGroups: true,
    portPriorityGroups: Object.fromEntries(
      outputs.map((p) => [p.group.id + ':' + p.port.id, p.dir === output.dir ? 1 : 9]),
    ),
  }
  return { splitter, dirs: outputs.filter((p) => p.dir !== output.dir).map((p) => p.dir) }
}

// Walk outwards from each possible tap. Keep the main route intact and prefer
// empty recesses inside the existing footprint, then the shortest side belt.
export function overflow(key, target) {
  const crop = key.startsWith('Ingredient_')
  const fluid = key === 'muck_xiranite_1'
  return (paths, occupied, w, h) => {
    const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h
    const taken = (x, y) => inside(x, y) && occupied[y * w + x]
    let best
    for (const { a, b, cells, fluid: medium } of paths) {
      // A bomb consumes powder at only 6/min. The four dense-powder
      // belts of battery VI can fill its input during cold start.
      if (key === 'proc_bomb_1' && a.product !== 'glass_cmpt') continue
      if (
        key === 'proc_battery_6'
          ? a.product !== 'originium_powder'
          : key === 'xiranite_enr_powder'
            ? a.product !== 'filter_core'
            : b !== target
      )
        continue
      if (!!medium !== fluid || (!crop && !a.product)) continue
      const seed =
        crop &&
        c.recipeDefinitions
          .find((r) => r.machineId === 'seedcol_1' && r.inputs[0].itemId === a.config[lock])
          ?.outputs[0].itemId.slice(5)
      if (crop && !seed) continue
      const ends = receivers(seed, fluid)
      for (const cell of cells) {
        if (!cell.definitionId.endsWith('_1x1') || occupied[cell.position.y * w + cell.position.x] === 3) continue
        const { splitter, dirs } = tap(cell)
        const queue = [{ ...cell.position, dirs, wires: [] }],
          visited = new Set()
        for (const q of queue) {
          for (const d of q.dirs) {
            const x = q.x + steps[d].x,
              y = q.y + steps[d].y
            if (taken(x, y) || x < -4 || x > w + 3 || y < -4 || y > h + 3) continue
            const wires = q.wires
            for (const end of ends) {
              if (end.dir !== d) continue
              const left = x - end.cell.x,
                top = y - end.cell.y,
                right = left + end.block.w,
                bottom = top + end.block.h
              const area = (Math.max(w, right) - Math.min(0, left)) * (Math.max(h, bottom) - Math.min(0, top))
              if (best && (area > best.area || (area === best.area && wires.length >= best.wires.length))) continue
              let free = true
              for (let i = left; i < right && free; i++)
                for (let j = top; j < bottom; j++)
                  if (taken(i, j)) {
                    free = false
                    break
                  }
              if (!free || wires.some((p) => p.x >= left && p.x < right && p.y >= top && p.y < bottom)) continue
              best = {
                cell,
                splitter,
                wires,
                area,
                left,
                top,
                block: end.block,
                itemId: item(seed || a.product),
                producer: seed ? end.block.nodes[0] : a,
              }
            }
            const pos = (y + 4) * (w + 8) + x + 4
            if (
              visited.has(pos) ||
              wires.length >= 12 ||
              (best?.area === w * h && wires.length >= best.wires.length)
            )
              continue
            visited.add(pos)
            queue.push({ x, y, dirs: [d, (d + 1) % 4, (d + 3) % 4], wires: [...wires, { x, y, dir: d }] })
          }
          if (best?.area === w * h && !best.wires.length) break
        }
        if (best?.area === w * h && !best.wires.length) break
      }
      if (best?.area === w * h && !best.wires.length) break
    }
    if (!best) return
    const { cell, splitter, wires, left, top, block, itemId, producer } = best
    Object.assign(cell, splitter)
    for (const e of block.nodes) e.position = { x: e.position.x + left, y: e.position.y + top }
    const sink = block.out[0]
    const input = ports(c, block.nodes[0]).find((p) => p.input)
    const entities = [
      ...block.nodes,
      ...wires.map(({ x, y, dir }, i) => ({
        ...pieces.get([fluid, dir, wires[i + 1]?.dir ?? (input.dir + 2) % 4].join()),
        position: { x, y },
        config: {},
        tags: [],
      })),
    ]
    const r = bounds(c, entities)
    const x = Math.min(r.x, 0),
      y = Math.min(r.y, 0)
    const width = Math.max(w, r.x + r.w) - x,
      height = Math.max(h, r.y + r.h) - y
    const grid = new Uint8Array(width * height)
    for (let j = 0; j < h; j++) grid.set(occupied.subarray(j * w, j * w + w), (j - y) * width - x)
    for (const e of entities) {
      const t = rect(c, e)
      for (let j = t.y; j < t.y + t.h; j++)
        grid.fill(3, (j - y) * width + t.x - x, (j - y) * width + t.x + t.w - x)
    }
    return { entities, x, y, width, height, grid, info: { itemId, producer, sink, splitter: cell } }
  }
}
