import type { Catalog, Entity } from '../../api/model.ts'
import { allowed, type Slot } from './capabilities.ts'

export function initialStack(e: Entity, s: Slot) {
  const read = (field: string) => e.config[s.prefix + field]
  return {
    item: String((read('initialItemType') === undefined ? s.initialItemType : read('initialItemType')) ?? ''),
    count: Number(read('initialCount') ?? s.initialCount ?? 0),
    capacity: Number(read('capacity') ?? s.capacity),
  }
}

// This only edits the starting configuration. The engine owns all subsequent movement.
export function transfer(c: Catalog, e: Entity, slot: Slot, amount: number, incoming?: string) {
  const { item, count, capacity } = initialStack(e, slot)
  if (!slot.editable) return { error: '该槽位由设备管理' }
  if (!Number.isSafeInteger(amount) || amount <= 0) return { error: '请先设置数量' }
  if (incoming !== undefined) {
    if (!allowed(c.itemDomains[incoming], slot, incoming)) return { error: '物料不符合槽位限制' }
    if (count && item !== incoming) return { error: '请先取出格内的其他物品' }
    if (count >= capacity) return { error: '该槽位已满' }
  } else if (!count) return { error: '该槽位为空' }
  const next = incoming ? Math.min(capacity, count + amount) : Math.max(0, count - amount)
  const config = {
    ...e.config,
    [slot.prefix + 'initialItemType']: next ? (incoming ?? item) : null,
    [slot.prefix + 'initialCount']: next,
  }
  return { entity: { ...e, config }, moved: Math.abs(next - count) }
}
