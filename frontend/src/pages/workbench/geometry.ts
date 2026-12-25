import type { Blueprint, Catalog, Entity, Point } from '../../api/model'
export const steps = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
]
export const add = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y })
export const diff = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
export const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y
export const key = (a: Point) => a.x + ',' + a.y
export function rect(c: Catalog, e: Entity) {
  const { width: w, height: h } = c.defs[e.definitionId]?.footprint ?? { width: 1, height: 1 }
  return { ...e.position, w: e.rotation % 180 ? h : w, h: e.rotation % 180 ? w : h }
}
export function bounds(c: Catalog, es: Entity[]) {
  if (!es.length) return { x: -9, y: -6, w: 18, h: 12 }
  const rs = es.map((e) => rect(c, e)),
    x = Math.min(...rs.map((r) => r.x)),
    y = Math.min(...rs.map((r) => r.y))
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }
}
export function ports(c: Catalog, e: Entity) {
  const def = c.defs[e.definitionId]
  if (!def) return []
  return def.portGroups.flatMap((group, i) =>
    group.ports.map((port, j) => {
      const dir = (['NORTH', 'EAST', 'SOUTH', 'WEST'].indexOf(port.edge) + e.rotation / 90) % 4
      let p = { x: port.localCellX, y: port.localCellY }
      for (let t = 0; t < e.rotation / 90; t++)
        p = { x: (t % 2 ? def.footprint.width : def.footprint.height) - 1 - p.y, y: p.x }
      const cell = add(p, e.position)
      const stores = def.portStorageBindings
        .filter((b) => b.portGroupId === group.id)
        .map((b) => b.storageSlotGroupId)
      return {
        cell,
        dir,
        neighbor: add(cell, steps[dir]),
        pipe: group.isPipe,
        input: group.direction === 'input',
        port,
        i,
        j,
        group,
        stores,
      }
    }),
  )
}
export function occupancy(c: Catalog, es: Entity[]) {
  const grid = new Map<string, Entity[]>()
  for (const e of es) {
    const r = rect(c, e)
    for (let i = 0; i < r.w; i++)
      for (let j = 0; j < r.h; j++) {
        const k = key({ x: r.x + i, y: r.y + j })
        grid.set(k, [...(grid.get(k) ?? []), e])
      }
  }
  return grid
}
export function overlap(c: Catalog, es: Entity[], changed?: Set<string>) {
  const grid = occupancy(c, es)
  for (const [cell, here] of grid) {
    if (here.length < 2 || (changed && !here.some((e) => changed.has(e.id)))) continue
    if (
      here.every((a, i) => here.slice(i + 1).every((b) => allowsOverlap(c, a, b) || allowsOverlap(c, b, a)))
    )
      continue
    return '占格冲突 · ' + cell
  }
}
export function allowsOverlap(c: Catalog, building: Entity, other: Entity) {
  if (building.definitionId === 'gas_pump_1' && other.definitionId === 'aic_gas_vent') return true
  const medium = (e: Entity) => (e.definitionId.endsWith('_1x1') ? e.definitionId.split('_')[0] : '')
  const mode = medium(other)
  return (
    mode &&
    medium(building) !== mode &&
    c.defs[building.definitionId].placementBehaviors.some((b) => b.type === 'allow-' + mode + '-overlap')
  )
}
export function snap(c: Catalog, grid: Map<string, Entity[]>, e: Entity) {
  const rules = c.defs[e.definitionId].placementBehaviors
  const targets = rules.find((b) => b.type === 'rotate-to-snap-on-building')?.targetDeviceIds
  const align = rules.some((b) => b.type === 'auto-rotate-align-ports')
  if (!align && !targets) return e
  const scores = [0, 90, 180, 270].map((angle) => {
    const candidate = { ...e, rotation: (e.rotation + angle) % 360 }
    const score = ports(c, candidate).reduce((sum, t) => {
      if (targets) {
        return (
          sum +
          backCells(c, candidate).filter((back) =>
            grid
              .get(key(back))
              ?.some((v) => targets.includes(v.definitionId) && v.definitionId !== 'log_hongs_bus_source'),
          ).length
        )
      }
      const adjacent = grid.get(key(t.neighbor)) ?? []
      return (
        sum +
        Number(
          adjacent.some((v) =>
            ports(c, v).some(
              (u) =>
                equal(u.cell, t.neighbor) &&
                equal(u.neighbor, t.cell) &&
                u.input !== t.input &&
                u.pipe === t.pipe,
            ),
          ),
        )
      )
    }, 0)
    return { candidate, score }
  })
  return scores.sort((a, b) => b.score - a.score)[0].candidate
}
export function create(
  definitionId: string,
  position: Point,
  rotation = 0,
  id = crypto.randomUUID() as string,
): Entity {
  return {
    id,
    definitionId,
    position,
    rotation,
    config: definitionId === 'aic_gas_vent' ? { itemId: 'item_gas_xiranite', ratePerMin: 20 } : {},
    tags: [],
  }
}
export function route(
  c: Catalog,
  grid: Map<string, Entity[]>,
  start: Point,
  end: Point,
  pipe: boolean,
  vertical: boolean,
) {
  const connect = (p: Point, input: boolean) => {
    const here = (grid.get(key(p)) ?? []).filter((e) => !e.definitionId.endsWith('_1x1'))
    return here
      .flatMap((e) => ports(c, e))
      .find((t) => equal(p, t.cell) && t.input === input && t.pipe === pipe)
  }
  const existing = (p: Point) =>
    grid
      .get(key(p))
      ?.find((e) => e.definitionId.startsWith(pipe ? 'pipe_' : 'belt_') && e.definitionId.endsWith('_1x1'))
  const old = existing(start)
  if (old && equal(start, end)) {
    const id = old.definitionId.replace(/turn_(cw|ccw)/, (_, v) => 'turn_' + (v === 'cw' ? 'ccw' : 'cw'))
    const out = ports(c, old).find((t) => !t.input)!.dir
    const input = ports(c, { ...old, definitionId: id, rotation: 0 }).find((t) => t.input)!.dir
    return [{ ...old, definitionId: id, rotation: ((out - input + 4) % 4) * 90 }]
  }
  const from = connect(start, false),
    to = connect(end, true)
  const a = from?.neighbor ?? start,
    b = to?.neighbor ?? end
  if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 2048) throw Error('请分段铺设物流线路')
  const path = [a]
  for (const axis of vertical ? (['y', 'x'] as const) : (['x', 'y'] as const)) {
    const step = Math.sign(b[axis] - a[axis])
    for (let v = a[axis]; v !== b[axis]; v += step) path.push({ ...path.at(-1)!, [axis]: v + step })
  }
  function dir(p: Point, q: Point) {
    return steps.findIndex((s) => equal(add(p, s), q))
  }
  const defs = ['straight', 'turn_cw', 'turn_ccw'].map((t) => (pipe ? 'pipe_' : 'belt_') + t + '_1x1')
  return path.map((cell, i) => {
    const incoming = i
      ? dir(cell, path[i - 1])
      : from
        ? dir(cell, start)
        : path[1]
          ? dir(path[1], cell)
          : to
            ? to.dir
            : 3
    const outgoing = path[i + 1] ? dir(cell, path[i + 1]) : to ? dir(cell, end) : (incoming + 2) % 4
    for (const id of defs) {
      const e = create(id, cell)
      const ps = ports(c, e)
      const rotation = (incoming - ps.find((p) => p.input)!.dir + 4) % 4
      if ((ps.find((p) => !p.input)!.dir + rotation) % 4 === outgoing)
        return { ...(existing(cell) ?? e), definitionId: id, rotation: rotation * 90 }
    }
    throw Error('线路不能原地折返，请切换转弯方向')
  })
}
export function put(doc: Blueprint, es: Entity[], remove: string[] = []): Blueprint {
  const drop = new Set(remove)
  const entities = { ...doc.entities }
  for (const id of drop) delete entities[id]
  const order = doc.entityOrder.filter((id) => !drop.has(id))
  for (const e of es) {
    if (!Object.hasOwn(entities, e.id)) order.push(e.id)
    entities[e.id] = e
  }
  const slotLinks = doc.slotLinks.filter((l) => !drop.has(l.source.entityId) && !drop.has(l.target.entityId))
  return { ...doc, entities, entityOrder: order, slotLinks }
}
export function subgraph(doc: Blueprint, ids: string[]) {
  const keep = new Set(ids)
  return put(
    doc,
    [],
    doc.entityOrder.filter((k) => !keep.has(k)),
  )
}
export function duplicate(doc: Blueprint, copy: Blueprint, offset: Point) {
  const ids = new Map(copy.entityOrder.map((k) => [k, crypto.randomUUID()]))
  const next = put(
    doc,
    copy.entityOrder.map((k) => {
      const e = copy.entities[k]
      return { ...e, id: ids.get(k)!, position: add(e.position, offset) }
    }),
  )
  const links = copy.slotLinks.map((l) => ({
    ...l,
    id: crypto.randomUUID(),
    source: { ...l.source, entityId: ids.get(l.source.entityId) ?? l.source.entityId },
    target: { ...l.target, entityId: ids.get(l.target.entityId) ?? l.target.entityId },
  }))
  return { doc: { ...next, slotLinks: [...next.slotLinks, ...links] }, ids: [...ids.values()] }
}
export function backCells(c: Catalog, e: Entity) {
  const r = rect(c, e),
    port = ports(c, e)[0]
  if (!port) return []
  return Array.from({ length: r.w * r.h }, (_, i) =>
    add({ x: r.x + (i % r.w), y: r.y + Math.floor(i / r.w) }, steps[(port.dir + 2) % 4]),
  )
}
