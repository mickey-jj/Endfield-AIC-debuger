import type { Catalog, Entity, Blueprint, Definition } from '../../api/model.ts'
export const panels = {
  problem: '合规与定位',
  'slot-config': '输入槽位',
  'submit-to-warehouse': '通电转仓',
  'warehouse-item-link': '共享仓绑定',
  'recipe-status': '通道状态',
  'port-output-config': '产物过滤',
  'logistics-item': '当拍物流',
  'dark-pipe-link': '暗管关联',
  'blockage-auto-clearance': '堵塞清理',
  'metered-consumption': '运行消耗',
  'water-purifier-node': '净水副产物',
  'admission-rule': '准入与限流',
  'infinite-storage': '模拟供货',
  'device-state': '生长阶段',
  'regional-rebuilding-depot': '重建仓库',
}
export function hasPanel(d: Definition, type: keyof typeof panels) {
  return d.inspectors.some((i) => i.type === type)
}
export function selectable(c: Catalog, d: Definition) {
  if (
    !d.tags.includes('Producer') ||
    hasPanel(d, 'device-state') ||
    d.recipeChannels.some((ch) => ch.startPolicy === 'environment-demand') ||
    hasPanel(d, 'water-purifier-node') ||
    d.id === 'gas_pump_1'
  )
    return []
  return c.recipeDefinitions.filter(
    (r) =>
      (r.ownerDeviceId ?? r.machineId) === d.id &&
      !r.tags?.includes(c.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'),
  )
}
type Link = Blueprint['slotLinks'][number]
export function darkLink(c: Catalog, links: Link[], source: Entity, target?: Entity) {
  const endpoint = (e: Entity, k: string) => {
    const def = c.defs[e.definitionId]
    const s = def.storageSlotGroups.find((g) => g.id === k)?.slots[0]
    if (!s || !hasPanel(def, 'dark-pipe-link')) throw Error('暗管端点不匹配')
    return { entityId: e.id, storageSlotGroupId: k, slotId: s.id }
  }
  const old = links.find(
    (l) => l.source.entityId === source.id && l.source.storageSlotGroupId === 'transport_input',
  )
  const rest = links.filter((l) => l !== old)
  if (!target) return rest
  return [
    ...rest,
    {
      ...old,
      id: old?.id ?? crypto.randomUUID(),
      linkType: 'share-all',
      source: endpoint(source, 'transport_input'),
      target: endpoint(target, 'loader_buffer'),
    },
  ]
}
export function worldRange(d: Definition, e: Entity, range: Definition['ranges'][number]) {
  let { x, y, width, height } = range.localRect
  let h = d.footprint.height,
    w = d.footprint.width
  for (let angle = 0; angle < e.rotation; angle += 90) {
    ;[x, y, width, height] = [h - y - height, x, height, width]
    ;[w, h] = [h, w]
  }
  return { x: x + e.position.x, y: y + e.position.y, width, height }
}
