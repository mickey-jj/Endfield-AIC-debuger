import type { Catalog, Entity } from '../../api/model.ts'
import { rect } from './geometry.ts'
export const vent = 'aic_gas_vent',
  pump = 'gas_pump_1'
type Base = Catalog['baseDefinitions'][number]
export const gases: Record<string, string> = { item_gas_xiranite: '息壤气', item_gas_inert: '惰气' }
export function covered(c: Catalog, e: Entity, nodes: Entity[]) {
  const r = rect(c, e)
  return nodes.filter(
    (n) =>
      n.definitionId === vent &&
      n.position.x >= r.x &&
      n.position.x < r.x + r.w &&
      n.position.y >= r.y &&
      n.position.y < r.y + r.h,
  )
}
export function allowed(c: Catalog, e: Entity, b?: Base) {
  if (!b) return true
  const r = rect(c, e),
    d = c.defs[e.definitionId]
  return b.areas.some(({ id, bounds: a, outerRing: o }) => {
    if (
      d.placementWhitelist &&
      !d.placementWhitelist.some((w) => w.baseId === b.id && (!w.areaIds || w.areaIds.includes(id)))
    )
      return false
    const right = r.x + r.w,
      bottom = r.y + r.h
    const inside = r.x >= a.minX && right <= a.maxX && r.y >= a.minY && bottom <= a.maxY
    const outside =
      o &&
      r.x >= a.minX - o.left &&
      right <= a.maxX + o.right &&
      r.y >= a.minY - o.top &&
      bottom <= a.maxY + o.bottom
    if (d.tags.includes('InnerRingNotAllowed'))
      return outside && (right <= a.minX || r.x >= a.maxX || bottom <= a.minY || r.y >= a.maxY)
    return (
      inside ||
      (outside &&
        d.tags.includes('OuterRingAllowed') &&
        !d.placementBehaviors.some((t) => t.type === 'cannot-be-placed-outside-base'))
    )
  })
}
export function spacing(c: Catalog, e: Entity, others: Entity[]) {
  const range = c.defs[e.definitionId].placementBehaviors.find((b) => b.type === 'no-near-same-entity')?.range
  if (!range) return
  const a = rect(c, e)
  if (
    others.some((p) => {
      if (p.id === e.id || p.definitionId !== e.definitionId) return false
      const b = rect(c, p)
      return Math.max(a.x - b.x - b.w, b.x - a.x - a.w, a.y - b.y - b.h, b.y - a.y - a.h) < range
    })
  )
    return '同类设备至少间隔 ' + range + ' 格'
}
export function snapResource(c: Catalog, e: Entity, es: Entity[], base?: Base) {
  if (!c.defs[e.definitionId].placementBehaviors.some((b) => b.type === 'snap-to-outer-ring-edge')) return e
  const r = rect(c, e)
  const node =
    e.definitionId === pump
      ? es.find(
          (n) => n.definitionId === vent && e.position.x === n.position.x && e.position.y === n.position.y,
        )
      : undefined
  const x = r.x - (node ? 1 : 0),
    y = r.y - (node ? 1 : 0)
  for (const { bounds: a } of base?.areas ?? []) {
    if (y >= a.minY && y < a.maxY) {
      if (Math.abs(x + r.w - a.minX) <= 2) return { ...e, position: { x: a.minX - r.w, y } }
      if (Math.abs(x - a.maxX) <= 2) return { ...e, position: { x: a.maxX, y } }
    }
    if (x >= a.minX && x < a.maxX) {
      if (Math.abs(y + r.h - a.minY) <= 2) return { ...e, position: { x, y: a.minY - r.h } }
      if (Math.abs(y - a.maxY) <= 2) return { ...e, position: { x, y: a.maxY } }
    }
  }
  return { ...e, position: { x, y } }
}
