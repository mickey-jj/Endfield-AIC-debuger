import type { Definition, Entity } from '../../api/model.ts'
export function capabilities(def: Definition) {
  const has = (type: string) => def.inspectors.some((i) => i.type === type)
  const groups = (type: string) => def.inspectors.find((i) => i.type === type)?.slotGroupIds ?? []
  const tank = def.id === 'liquid_storager_1' || def.id === 'gas_storager_1'
  const box = has('submit-to-warehouse')
  const warehouse = groups('warehouse-item-link')
  const source = groups('infinite-storage')
  const editable = groups('slot-config')
  const slots = def.storageSlotGroups.flatMap((g, i) =>
    g.slots.map((s, j) => ({
      ...s,
      group: g.id,
      prefix: 'storageSlotGroups[' + i + '].slots[' + j + '].',
      warehouse: warehouse.includes(g.id),
      infinite: source.includes(g.id),
      editable:
        def.id !== 'gas_pump_1' && editable.includes(g.id) && !warehouse.includes(g.id) && !source.length,
    })),
  )
  return {
    box,
    tank,
    warehouse,
    source,
    slots,
    producer: def.tags.includes('Producer') && def.id !== 'gas_pump_1',
    clearance: has('blockage-auto-clearance'),
    logistics: has('logistics-item'),
    gate: has('admission-rule'),
  }
}
export type Slot = ReturnType<typeof capabilities>['slots'][number]
export function slotName(group: string) {
  const known: Record<string, string> = {
    item_input_buffer: '固体输入',
    item_output_buffer: '固体输出',
    fluid_input_buffer: '管道输入',
    fluid_output_buffer: '管道输出',
    gas_input_buffer: '气体输入',
    gas_output_buffer: '气体输出',
    liquid_input_buffer: '液体输入',
    liquid_output_buffer: '液体输出',
    consume_buffer: '消耗槽',
    ns_buffer: '南北通道',
    ew_buffer: '东西通道',
    loader_buffer: '存入',
    transport_input: '运输输入',
    liquid: '液体',
    sewage_buffer: '污水',
    xiranite_waste_buffer: '废液',
    shared_input_buffer: '反应缓存',
    liquid_storage: '储液',
    gas_storage: '储气',
    unloader_buffer: '仓库取货',
    item_buffer: '带上物品',
    fluid_buffer: '管道物料',
    infinite_output_buffer: '供货',
    destroy_buffer: '回收',
  }
  if (group.startsWith('storage_slot_')) return '储物格 ' + group.slice(13)
  return known[group] ?? group
}
export const allowed = (domain: number, slot: Slot, item: string) =>
  Boolean(domain & (slot.itemFilterType ?? 7)) &&
  (!slot.lock || slot.lock === item) &&
  (slot.itemFilter !== 'whitelist' || Boolean(slot.itemFilterIds?.includes(item)))
export function capacityText(def: Definition, e: Entity) {
  const { box, tank, slots } = capabilities(def)
  if (box) {
    const capacities = slots.map((s) => Number(e.config[s.prefix + 'capacity'] ?? s.capacity))
    return new Set(capacities).size === 1
      ? slots.length + ' 个独立储物格 × ' + capacities[0]
      : slots.length + ' 个独立储物格 · 自定义容量'
  }
  if (tank)
    return (
      (def.id === 'liquid_storager_1' ? '单种液体' : '单种气体') +
      ' · 容量 ' +
      (e.config[slots[0].prefix + 'capacity'] ?? slots[0].capacity)
    )
  return ''
}
