import type { Blueprint, Catalog, Entity } from '../../api/model.ts'
import type { Preset } from '../../apis/presets/GetPresetsMessage.ts'
import { key, add, steps, ports, create, overlap, put, rect, bounds, duplicate } from './geometry.ts'

// Legacy direct links may have zero transport cells. Insert a real belt or
// pipe only when one connected component can move intact into free space.
function bridge(c: Catalog, devices: Entity[]) {
  let result = devices
  for (const original of devices) {
    for (const port of ports(c, original).filter((p) => !p.input)) {
      const a = result.find((e) => e.id === original.id)!
      if (['beltLogistics', 'pipeLogistics', 'hidden'].includes(c.defs[a.definitionId].uiGroup)) continue
      const out = ports(c, a).find((p) => p.i === port.i && p.j === port.j)!
      const graph = result.map((e) => ({ e, ps: ports(c, e) }))
      const other = graph.find((t) =>
        t.ps.some(
          (p) =>
            p.input &&
            p.pipe === out.pipe &&
            key(p.cell) === key(out.neighbor) &&
            key(p.neighbor) === key(out.cell),
        ),
      )
      if (
        !other ||
        ['beltLogistics', 'pipeLogistics', 'hidden'].includes(c.defs[other.e.definitionId].uiGroup)
      )
        continue
      const neighbors = new Map<string, Set<string>>(result.map((e) => [e.id, new Set()]))
      for (const x of graph)
        for (const p of x.ps.filter((t) => !t.input))
          for (const y of graph) {
            if (x.e === a && y === other) continue
            if (
              y.ps.some(
                (t) =>
                  t.input &&
                  p.pipe === t.pipe &&
                  key(t.cell) === key(p.neighbor) &&
                  key(t.neighbor) === key(p.cell),
              )
            ) {
              neighbors.get(x.e.id)!.add(y.e.id)
              neighbors.get(y.e.id)!.add(x.e.id)
            }
          }
      function group(id: string) {
        const seen = new Set([id])
        for (const node of seen) for (const next of neighbors.get(node)!) seen.add(next)
        return seen
      }
      const left = group(a.id),
        right = group(other.e.id)
      if (left.has(other.e.id)) continue
      for (const set of [left, right].sort((x, y) => x.size - y.size)) {
        const by = steps[(out.dir + (set === left ? 2 : 0)) % 4]
        const wire = create(
          (out.pipe ? 'pipe' : 'belt') + '_straight_1x1',
          set === left ? out.cell : out.neighbor,
          90 * ((out.dir + 3) % 4),
        )
        const next = [
          ...result.map((e) => (set.has(e.id) ? { ...e, position: add(e.position, by) } : e)),
          wire,
        ]
        if (!overlap(c, next, new Set([...set, wire.id]))) {
          result = next
          break
        }
      }
    }
  }
  return result
}

// A demonstration is an editable copy. Keep supply/power additions out of raw imports.
export function demonstration(c: Catalog, doc: Blueprint, preset: Preset) {
  const devices = bridge(
    c,
    doc.entityOrder
      .map((k) => doc.entities[k])
      .map((e) => {
        const config = { ...e.config }
        if (e.definitionId === 'unloader_1') {
          const rule = config['portGroups[0].ports[0].acceptRule'] as
            { base?: { itemId?: string } } | undefined
          if (rule?.base?.itemId) {
            const k = 'storageSlotGroups[0].slots[0].'
            config[k + 'initialItemType'] = rule.base.itemId
            config[k + 'initialCount'] = 1
            config[k + 'ignoreStock'] = true
          }
        }
        const src = (
          preset.layout as {
            devices?: { id: string; supplyRatePerMin?: number; portItems?: Record<string, string> }[]
          }
        ).devices?.find((t) => t.id === e.id)
        if (e.definitionId === 'liquid_storager_1' && src?.supplyRatePerMin && src.portItems?.o0) {
          config['storageSlotGroups[0].slots[0].initialItemType'] = src.portItems.o0
          config['storageSlotGroups[0].slots[0].initialCount'] = Number(
            config['storageSlotGroups[0].slots[0].capacity'] ?? 500,
          )
        }
        const changes = preset.options.changes.filter(
          (t) => t.device === e.id && typeof t.powered === 'boolean',
        )
        if (changes.length) config.aicSchedule = changes.map((t) => ({ atMs: t.atMs, powered: t.powered }))
        return { ...e, config }
      }),
  )
  const supply: Entity[] = []
  for (const device of devices) {
    if (!c.defs[device.definitionId].powerDemand) continue
    const r = rect(c, device)
    const covered = (e: Entity) =>
      c.defs[e.definitionId].ranges.some((t) => {
        const a = t.localRect,
          x = e.position.x + a.x,
          y = e.position.y + a.y
        return (
          t.interactionKind === 'power' &&
          r.x < x + a.width &&
          r.x + r.w > x &&
          r.y < y + a.height &&
          r.y + r.h > y
        )
      })
    if (supply.some(covered)) continue
    const offsets = Array.from({ length: 121 }, (_, i) => ({
      x: (i % 11) - 5,
      y: Math.floor(i / 11) - 5,
    })).sort((a, b) => a.x * a.x + a.y * a.y - b.x * b.x - b.y * b.y)
    const pole = offsets
      .map((p) => create('power_diffuser_1', { x: r.x + p.x, y: r.y + p.y }))
      .find((p) => covered(p) && !overlap(c, [...devices, ...supply, p], new Set([p.id])))
    if (pole) supply.push(pole)
  }
  return put({ ...doc, name: preset.title + ' · 演示' }, [...devices, ...supply])
}

export function combine(c: Catalog, docs: Blueprint[]) {
  const head = docs[0]
  const areas: { name: string; ids: string[] }[] = []
  let result: Blueprint = {
    ...head,
    blueprintId: crypto.randomUUID(),
    name: '多基地联调',
    entities: {},
    slotLinks: [],
    entityOrder: [],
  }
  let x = 0
  for (const doc of docs) {
    const box = bounds(c, Object.values(doc.entities))
    const next = duplicate(result, doc, { x: x - box.x, y: -box.y })
    areas.push({ name: doc.name, ids: next.ids })
    result = next.doc
    x += box.w + 64
  }
  // One shared inventory for the joint run. Each base contributes its own inputs once.
  const stocks: Record<string, number> = {},
    rates: Record<string, number> = {}
  for (const doc of docs) {
    for (const [id, n] of Object.entries(doc.aicWarehouse?.stock ?? {}))
      stocks[id] = Math.min(90000, (stocks[id] ?? 0) + n)
    for (const [id, n] of Object.entries(doc.aicWarehouse?.rates ?? {}))
      rates[id] = Math.min(100000, (rates[id] ?? 0) + n)
  }
  if (docs.some((d) => d.aicWarehouse)) result.aicWarehouse = { stock: stocks, rates }
  return { ...result, aicAreas: areas }
}
