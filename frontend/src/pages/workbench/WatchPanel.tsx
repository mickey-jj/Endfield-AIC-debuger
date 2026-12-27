import { useState } from 'react'
import { ChevronDown, ChevronUp, Pin, Trash2, X } from 'lucide-react'
import type { Blueprint, Catalog, Definition, Entity, Frame } from '../../api/model'
import { capabilities, slotName } from './capabilities'
import { icon, label } from './catalog'

export type WatchTarget = {
  id: string
  entityId: string
  storageGroupId?: string
  slotId?: string
  label?: string
}

export type WatchPanelProps = {
  targets: WatchTarget[]
  onRemove: (id: string) => void
  onClear: () => void
  onJump: (entityId: string) => void
  catalog: Catalog
  doc: Blueprint
  frame?: Frame
}

type StatusMeta = {
  text: string
  dotClass: string
  textClass: string
}

const POWER_LABELS: Record<string, { text: string; tone: string }> = {
  'in-power-range': { text: '供电正常', tone: 'text-[#5ee0aa]' },
  'out-of-power-range': { text: '超出供电', tone: 'text-[#ff7864]' },
  'no-power-needed': { text: '无需供电', tone: 'text-[#51dcf1]' },
}

function readSlotCapacity(
  def: Definition | undefined,
  entity: Entity | undefined,
  groupId: string,
  slotId: string,
): number | null {
  if (!def || !entity) return null
  for (let gi = 0; gi < def.storageSlotGroups.length; gi++) {
    const group = def.storageSlotGroups[gi]
    if (group.id !== groupId) continue
    for (let si = 0; si < group.slots.length; si++) {
      const slot = group.slots[si]
      if (slot.id !== slotId) continue
      const key = `storageSlotGroups[${gi}].slots[${si}].capacity`
      const cap = Number(entity.config[key] ?? slot.capacity)
      return Number.isFinite(cap) ? cap : null
    }
  }
  return null
}

function classifyWatchDevice(
  def: Definition | undefined,
  dev: Frame['devices'][string],
  catalog: Catalog,
): StatusMeta {
  if (dev.powerStatus === 'out-of-power-range') {
    return { text: '断电', dotClass: 'bg-[#ff7864]', textClass: 'text-[#ff7864]' }
  }
  const channels = Object.entries(dev.channelRecipes)
  if (channels.some(([, ch]) => ch?.state === 'waiting-output')) {
    return { text: '输出受阻', dotClass: 'bg-[#ffa847]', textClass: 'text-[#ffa847]' }
  }
  if (channels.some(([, ch]) => ch?.isProgressing)) {
    return { text: '运行中', dotClass: 'bg-[#5ee0aa]', textClass: 'text-[#5ee0aa]' }
  }
  if (def && capabilities(def).producer) {
    const starved = def.recipeChannels.some((chDef) => {
      if ((chDef as Record<string, unknown>).type === 'consumption-channel') return false
      const ch = dev.channelRecipes[chDef.id]
      if (!ch || ch.isProgressing || ch.state === 'waiting-output' || !ch.recipeId) return false
      const recipe = catalog.recipeDefinitions.find((r) => r.id === ch.recipeId)
      if (!recipe) return false
      const inputGroups = new Set(chDef.ingredientStorageGroupIds ?? [])
      return recipe.inputs.some((inp) => {
        const available = dev.slotItems
          .filter((slot) => !inputGroups.size || inputGroups.has(slot.storageGroupId))
          .filter((slot) => slot.itemType === inp.itemId)
          .reduce(
            (sum, slot) => (slot.ignoreStock ? Infinity : sum + Math.max(0, slot.count - slot.reserved)),
            0,
          )
        return available < inp.amount
      })
    })
    if (starved) {
      return { text: '缺料', dotClass: 'bg-[#ffe43b]', textClass: 'text-[#ffe43b]' }
    }
  }
  return { text: '待机', dotClass: 'bg-[#889cab]', textClass: 'text-[#889cab]' }
}

export function WatchPanel({
  targets,
  onRemove,
  onClear,
  onJump,
  catalog,
  doc,
  frame,
}: WatchPanelProps) {
  const [collapsed, setCollapsed] = useState(false)

  if (!targets.length) return null

  return (
    <aside
      aria-label="设备监视面板"
      className="flex w-[320px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-sm border border-[#2a3744] bg-[#111821]/95 text-[#edf3f7] shadow-[0_18px_40px_#00000080] backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#2a3744] bg-[#17212b] px-3 py-2">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-expanded={!collapsed}
          className="inline-flex min-w-0 flex-1 items-center justify-start gap-1.5 !bg-transparent !p-0 text-[14px] font-semibold text-[#edf3f7] hover:text-[#ffe43b] motion-reduce:transition-none"
        >
          <Pin className="h-4 w-4 shrink-0 text-[#ffe43b]" aria-hidden="true" />
          <span className="truncate">设备监视</span>
          <span className="rounded-sm border border-[#2a3744] bg-[#0d1319] px-1.5 py-0.5 font-mono text-[11.5px] text-[#51dcf1]">
            {targets.length}
          </span>
          {collapsed ? (
            <ChevronDown className="ml-auto h-4 w-4 text-[#889cab]" aria-hidden="true" />
          ) : (
            <ChevronUp className="ml-auto h-4 w-4 text-[#889cab]" aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          onClick={onClear}
          title="清空全部监视项"
          aria-label="清空监视"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm !p-0 text-[#889cab] hover:bg-[#ff7864]/20 hover:text-[#ff7864] motion-reduce:transition-none"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {!collapsed && (
        <ul className="flex max-h-[420px] flex-col divide-y divide-[#2a3744] overflow-y-auto">
          {targets.map((target) => {
            const entity = doc.entities[target.entityId]
            const def = entity ? catalog.defs[entity.definitionId] : undefined
            const dev = frame?.devices[target.entityId]
            const title =
              target.label?.trim() ||
              (entity
                ? `${label(catalog, entity.definitionId)} (${entity.position.x}, ${entity.position.y})`
                : target.entityId)
            const status = dev ? classifyWatchDevice(def, dev, catalog) : null
            const power = dev ? POWER_LABELS[dev.powerStatus] : null

            const visibleSlots = dev
              ? dev.slotItems.filter((slot) => {
                  if (target.storageGroupId && slot.storageGroupId !== target.storageGroupId) return false
                  if (target.slotId && slot.slotId !== target.slotId) return false
                  return true
                })
              : []

            const activeChannels = dev
              ? Object.entries(dev.channelRecipes).filter(
                  (entry): entry is [string, NonNullable<(typeof entry)[1]>] => Boolean(entry[1]),
                )
              : []

            return (
              <li key={target.id} className="flex flex-col gap-2 bg-[#111821] px-3 py-2.5">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onJump(target.entityId)}
                    className="flex min-w-0 flex-1 flex-col items-start gap-0.5 !bg-transparent !p-0 text-left hover:text-[#51dcf1] motion-reduce:transition-none"
                  >
                    <div className="flex w-full items-center gap-1.5">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${status?.dotClass ?? 'bg-[#526271]'}`}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[13.5px] font-medium text-[#edf3f7]">
                        {title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pl-4 text-[11.5px]">
                      <span className={status?.textClass ?? 'text-[#889cab]'}>
                        {status?.text ?? (entity ? '未运行' : '设备已移除')}
                      </span>
                      {power && <span className={power.tone}>{dev?.gridBlackout ? '地区停电' : dev?.scheduledPowerCut ? '计划断电' : power.text}</span>}
                      {target.storageGroupId && (
                        <span className="truncate text-[#889cab]">
                          {slotName(target.storageGroupId)}
                        </span>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemove(target.id)}
                    aria-label={`取消监视 ${title}`}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm !p-0 text-[#889cab] hover:bg-[#2a3744] hover:text-[#edf3f7] motion-reduce:transition-none"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {dev && visibleSlots.length > 0 && (
                  <div className="flex flex-col gap-1">
                    {visibleSlots.slice(0, 6).map((slot) => {
                      const capacity = readSlotCapacity(def, entity, slot.storageGroupId, slot.slotId)
                      const itemUrl = slot.itemType ? icon(catalog, slot.itemType, 'item-icons') : undefined
                      const fillPct =
                        capacity !== null && capacity > 0
                          ? Math.min(100, Math.round((slot.count / capacity) * 100))
                          : 0
                      return (
                        <div
                          key={`${slot.storageGroupId}:${slot.slotId}`}
                          className="flex flex-col gap-0.5 rounded-sm border border-[#2a3744]/80 bg-[#0d1319] px-2 py-1 text-[12px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex min-w-0 items-center gap-1.5 text-[#c0ced8]">
                              {itemUrl && (
                                <img
                                  src={itemUrl}
                                  alt=""
                                  draggable={false}
                                  className="h-4 w-4 shrink-0 object-contain"
                                />
                              )}
                              <span className="truncate">
                                {slot.itemType ? label(catalog, slot.itemType) : slotName(slot.storageGroupId)}
                              </span>
                            </span>
                            <span className="shrink-0 font-mono text-[#edf3f7]">
                              {slot.count}
                              {capacity !== null && !slot.ignoreStock ? `/${capacity}` : ''}
                              {slot.reserved > 0 ? (
                                <span className="ml-1 text-[#ffa847]">预留 {slot.reserved}</span>
                              ) : null}
                            </span>
                          </div>
                          {capacity !== null && capacity > 0 && !slot.ignoreStock && (
                            <div className="h-1 w-full overflow-hidden rounded-full bg-[#17212b]">
                              <div
                                className={`h-full transition-[width] duration-100 motion-reduce:transition-none ${
                                  fillPct >= 100 ? 'bg-[#ffa847]' : 'bg-[#51dcf1]'
                                }`}
                                style={{ width: `${fillPct}%` }}
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                    {visibleSlots.length > 6 && (
                      <span className="text-right text-[11px] text-[#889cab]">
                        另有 {visibleSlots.length - 6} 个槽位
                      </span>
                    )}
                  </div>
                )}

                {dev && activeChannels.length > 0 && (
                  <div className="flex flex-col gap-1">
                    {activeChannels.map(([channelId, ch]) => {
                      const pct =
                        ch.desiredSeconds > 0
                          ? Math.min(100, Math.max(0, (ch.progressSeconds / ch.desiredSeconds) * 100))
                          : 0
                      const recipe = ch.recipeId
                        ? catalog.recipeDefinitions.find((r) => r.id === ch.recipeId)
                        : undefined
                      const recipeText = recipe?.outputs?.length
                        ? recipe.outputs.map((o) => label(catalog, o.itemId)).join(' + ')
                        : channelId
                      const waiting = ch.state === 'waiting-output'
                      return (
                        <div key={channelId} className="flex flex-col gap-0.5 text-[11.5px]">
                          <div className="flex items-center justify-between gap-2 text-[#c0ced8]">
                            <span className="truncate">{recipeText}</span>
                            <span className={`shrink-0 font-mono ${waiting ? 'text-[#ffa847]' : 'text-[#889cab]'}`}>
                              {ch.progressSeconds.toFixed(1)}/{ch.desiredSeconds.toFixed(1)} s
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0d1319]">
                            <div
                              className={`h-full transition-[width] duration-100 motion-reduce:transition-none ${
                                waiting
                                  ? 'bg-[#ffa847]'
                                  : ch.isProgressing
                                    ? 'bg-[#5ee0aa]'
                                    : 'bg-[#526271]'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
