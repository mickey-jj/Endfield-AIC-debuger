import { allowed, spacing, covered, vent, pump, gases } from './resources.ts'
import { blueprintSchema, type Catalog, type Entity, type Blueprint } from '../../api/model.ts'
import { backCells, create, key, occupancy, overlap, put, rect } from './geometry.ts'
import { empty, example } from './demo.ts'
import { humanBase, label } from './catalog.ts'
export const isCore = (e: Entity) => ['sp_hub_1', 'sp_sub_hub_1'].includes(e.definitionId)
export function baseDoc(id: string) {
  const core = create(
    id.endsWith('protocol_core') || id === 'regional_main' ? 'sp_hub_1' : 'sp_sub_hub_1',
    { x: id === 'regional_main' ? -4 : 15, y: id === 'regional_main' ? -4 : 16 },
    0,
    'core',
  )
  if (id !== 'wuling_protocol_core') return put(empty(humanBase(id), id), [core])
  const d = example()
  return put(d, [
    ...Object.values(d.entities).map((e) => ({
      ...e,
      position: { x: e.position.x + 30, y: e.position.y + 16 },
    })),
    core,
    create('log_hongs_bus_source', { x: 26, y: 12 }, 0, 'source'),
    create('log_hongs_bus', { x: 26, y: 16 }, 0, 'bus1'),
    create('log_hongs_bus', { x: 26, y: 24 }, 0, 'bus2'),
  ])
}
export const basesKey = 'aic.bases.v1'
export function readBases(c: Catalog) {
  try {
    const docs = blueprintSchema.array().parse(JSON.parse(localStorage.getItem(basesKey) ?? '[]'))
    if (
      docs.length &&
      docs.every(
        (d) =>
          Object.values(d.entities).filter(isCore).length === 1 &&
          d.entityOrder.every((k) => c.defs[d.entities[k].definitionId]),
      )
    )
      return docs
  } catch {}
  return [baseDoc('wuling_protocol_core')]
}
export function diagnose(c: Catalog, doc: Blueprint, base: boolean) {
  const region = c.baseDefinitions.find((b) => b.id === doc.baseId)
  const es = Object.values(doc.entities),
    builtin = base ? (region?.builtinEntities ?? []) : []
  const problems: { id?: string; message: string }[] = []
  const conflict = overlap(c, [...es, ...builtin], new Set(doc.entityOrder))
  if (conflict) problems.push({ message: conflict })
  if (base && es.filter(isCore).length !== 1) problems.push({ message: '基地须有且只有一个协议核心' })
  const valid = (e: Entity) => !base || allowed(c, e, region)
  const rules = (e: Entity, type: string) =>
    c.defs[e.definitionId].placementBehaviors.some((b) => b.type === type)
  const isBus = (e: Entity) => rules(e, 'must-connect-to-hub')
  const source = (e: Entity) => e.definitionId === 'log_hongs_bus_source'
  const nodes = [...es.filter(valid), ...builtin]
  const active = new Set(nodes.filter(source)),
    segments = nodes.filter(isBus)
  // BusTopology uses any positive common edge, including a single cell. Corners do not conduct.
  for (const e of active) {
    const a = rect(c, e)
    for (const next of segments) {
      if (active.has(next)) continue
      const b = rect(c, next),
        w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
        h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      if ((!w && h > 0) || (!h && w > 0)) active.add(next)
    }
  }
  const backs = occupancy(
    c,
    segments.filter((e) => active.has(e)),
  )
  const sources = occupancy(c, nodes.filter(source))
  for (const e of es) {
    const add = (s: string) => problems.push({ id: e.id, message: label(c, e.definitionId) + ' · ' + s })
    if (!valid(e))
      add(
        c.defs[e.definitionId].placementWhitelist &&
          !c.defs[e.definitionId].placementWhitelist?.some((w) => w.baseId === region?.id)
          ? '当前基地不可放置'
          : c.defs[e.definitionId].tags.includes('InnerRingNotAllowed')
            ? '须整体放置在允许的外圈'
            : '超出允许建造区域',
      )
    if (base) {
      const error = spacing(c, e, es)
      if (error) add(error)
    }
    if (e.definitionId === pump) {
      const vs = covered(c, e, es)
      if (!vs.length) add('未覆盖气矿，不产气')
      if (vs.length > 1) add('一台泵只能覆盖一个气矿')
    }
    if (e.definitionId === vent && !Object.hasOwn(gases, String(e.config.itemId))) add('无效气种')
    const rate =
      e.definitionId === vent
        ? e.config.ratePerMin
        : e.definitionId === pump
          ? e.config.supplyRatePerMin
          : undefined
    if (
      rate !== undefined &&
      (typeof rate !== 'number' || !Number.isInteger(rate) || rate < 0 || rate > 100000)
    )
      add('采集产速应为 0 至 100000 的整数')
    // A module may rely on a bus or hub outside its selection. Check the
    // connecting edge once it is placed in an actual base.
    if (!base) continue
    if ((source(e) || isBus(e)) && region?.tag === '四号谷地') add('谷地使用外围固定存取线')
    if (isBus(e) && !active.has(e)) add('须至少一格共边连通源桩')
    if (
      rules(e, 'must-connect-to-hub-via-opposite-port-edge') &&
      !backCells(c, e).some(
        (p) => backs.has(key(p)) || (e.definitionId === 'unloader_1' && sources.has(key(p))),
      )
    )
      add(
        e.definitionId === 'unloader_1'
          ? '背面至少一格须贴源桩或有效基段'
          : '背面至少一格须紧贴已连通源桩的基段',
      )
  }
  if (base)
    for (const [id, limit] of Object.entries(region?.facilityLimits ?? {})) {
      if (es.filter((e) => e.definitionId === id).length > limit)
        problems.push({ message: label(c, id) + ' 超出基地上限 ' + limit })
    }
  return problems
}
