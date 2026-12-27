import { useMemo, useState } from 'react'
import {
  Crosshair,
  Play,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react'
import type { Blueprint, Catalog, Definition, Entity, Frame } from '../../api/model'
import { label } from './catalog'

export type BreakpointKind =
  | 'device-blocked'
  | 'device-power-loss'
  | 'slot-full'
  | 'slot-empty'
  | 'item-passes'
  | 'warehouse-threshold'

export type BreakpointOp = '<' | '<=' | '>=' | '>'

export type BreakpointRule = {
  id: string
  enabled: boolean
  kind: BreakpointKind
  entityId?: string
  itemId?: string
  op?: BreakpointOp
  threshold?: number
  label?: string
}

export type BreakpointHit = {
  rule: BreakpointRule
  tick: number
  entityId?: string
  message: string
}

export type BreakpointsPanelProps = {
  rules: BreakpointRule[]
  onChange: (rules: BreakpointRule[]) => void
  hit?: BreakpointHit | null
  catalog: Catalog
  doc: Blueprint
  selectedId?: string
  onJump?: (entityId: string, tick?: number) => void
  onContinue?: () => void
  onClearHit?: () => void
}

const KIND_LABELS: Record<BreakpointKind, string> = {
  'device-blocked': '输出受阻',
  'device-power-loss': '设备断电',
  'slot-full': '槽位已满',
  'slot-empty': '槽位为空',
  'item-passes': '物品经过',
  'warehouse-threshold': '仓库阈值',
}

const OP_OPTIONS: BreakpointOp[] = ['<', '<=', '>=', '>']

function compareOp(value: number, op: BreakpointOp, threshold: number): boolean {
  switch (op) {
    case '<':
      return value < threshold
    case '<=':
      return value <= threshold
    case '>=':
      return value >= threshold
    case '>':
      return value > threshold
  }
}

function entityTitle(catalog: Catalog, doc: Blueprint, entityId: string): string {
  const entity = doc.entities[entityId]
  if (!entity) return entityId
  return `${label(catalog, entity.definitionId)} (${entity.position.x}, ${entity.position.y})`
}

function readSlotCapacityMap(def: Definition | undefined, entity: Entity | undefined): Map<string, number> {
  const capacities = new Map<string, number>()
  if (!def || !entity) return capacities
  def.storageSlotGroups.forEach((group, groupIndex) => {
    group.slots.forEach((slot, slotIndex) => {
      const cfgKey = `storageSlotGroups[${groupIndex}].slots[${slotIndex}].capacity`
      const configured = entity.config[cfgKey]
      const capacity = Number(configured ?? slot.capacity)
      if (Number.isFinite(capacity)) capacities.set(`${group.id}:${slot.id}`, capacity)
    })
  })
  return capacities
}

function slotEndpointMatchesEntity(endpoint: string, entityId: string): boolean {
  const prefix = `device:${entityId}`
  return endpoint === prefix || endpoint.startsWith(`${prefix}/`)
}

function checkEntityBlocked(
  frame: Frame,
  entityId: string,
): boolean {
  const dev = frame.devices[entityId]
  if (!dev) return false
  return Object.values(dev.channelRecipes).some((ch) => ch?.state === 'waiting-output')
}

function checkEntityPowerLoss(frame: Frame, entityId: string): boolean {
  const dev = frame.devices[entityId]
  return dev?.powerStatus === 'out-of-power-range'
}

function checkEntitySlotFull(
  rule: BreakpointRule,
  frame: Frame,
  catalog: Catalog,
  doc: Blueprint,
  entityId: string,
): string | null {
  const entity = doc.entities[entityId]
  const dev = frame.devices[entityId]
  if (!entity || !dev) return null
  const def = catalog.defs[entity.definitionId]
  const capacities = readSlotCapacityMap(def, entity)
  for (const slot of dev.slotItems) {
    if (slot.ignoreStock) continue
    if (rule.itemId && slot.itemType !== rule.itemId) continue
    const capacity = capacities.get(`${slot.storageGroupId}:${slot.slotId}`)
    if (capacity !== undefined && capacity > 0 && slot.count >= capacity) {
      return `${entityTitle(catalog, doc, entityId)} 槽位已满（${slot.count}/${capacity}${slot.itemType ? ` · ${label(catalog, slot.itemType)}` : ''}）`
    }
  }
  return null
}

function checkEntitySlotEmpty(
  rule: BreakpointRule,
  frame: Frame,
  entityId: string,
): boolean {
  const dev = frame.devices[entityId]
  if (!dev) return false
  const relevant = dev.slotItems.filter((slot) => !slot.ignoreStock)
  if (!relevant.length) return false
  if (rule.itemId) {
    const total = relevant.reduce(
      (sum, slot) => (slot.itemType === rule.itemId ? sum + slot.count : sum),
      0,
    )
    return total === 0
  }
  return relevant.every((slot) => slot.count === 0)
}

function matchWarehouseThreshold(rule: BreakpointRule, frame: Frame): { matched: boolean; count: number } | null {
  if (!rule.itemId) return null
  const entry = frame.warehouseStats?.items[rule.itemId]
  if (!entry || entry.warehouseCount === undefined) return null
  const op: BreakpointOp = rule.op ?? '<'
  const threshold = rule.threshold ?? 0
  return {
    matched: compareOp(entry.warehouseCount, op, threshold),
    count: entry.warehouseCount,
  }
}

export function evaluateBreakpoints(
  rules: BreakpointRule[],
  frame: Frame,
  prevFrame: Frame | undefined,
  catalog: Catalog,
  doc: Blueprint,
): BreakpointHit | null {
  for (const rule of rules) {
    if (!rule.enabled) continue
    const targets = rule.entityId ? [rule.entityId] : Object.keys(frame.devices)

    if (rule.kind === 'device-blocked') {
      for (const entityId of targets) {
        const nowBlocked = checkEntityBlocked(frame, entityId)
        const wasBlocked = prevFrame ? checkEntityBlocked(prevFrame, entityId) : false
        if (nowBlocked && !wasBlocked) {
          return {
            rule,
            tick: frame.tickNumber,
            entityId,
            message: `${entityTitle(catalog, doc, entityId)} 发生输出受阻`,
          }
        }
      }
      continue
    }

    if (rule.kind === 'device-power-loss') {
      for (const entityId of targets) {
        const nowLost = checkEntityPowerLoss(frame, entityId)
        const wasLost = prevFrame ? checkEntityPowerLoss(prevFrame, entityId) : false
        if (nowLost && !wasLost) {
          return {
            rule,
            tick: frame.tickNumber,
            entityId,
            message: `${entityTitle(catalog, doc, entityId)} ${frame.devices[entityId]?.gridBlackout ? '地区停电' : frame.devices[entityId]?.scheduledPowerCut ? '计划断电' : '超出供电范围'}`,
          }
        }
      }
      continue
    }

    if (rule.kind === 'slot-full') {
      for (const entityId of targets) {
        const nowFull = checkEntitySlotFull(rule, frame, catalog, doc, entityId)
        const wasFull = prevFrame ? checkEntitySlotFull(rule, prevFrame, catalog, doc, entityId) : null
        if (nowFull && !wasFull) {
          return {
            rule,
            tick: frame.tickNumber,
            entityId,
            message: nowFull,
          }
        }
      }
      continue
    }

    if (rule.kind === 'slot-empty') {
      for (const entityId of targets) {
        const nowEmpty = checkEntitySlotEmpty(rule, frame, entityId)
        const wasEmpty = prevFrame ? checkEntitySlotEmpty(rule, prevFrame, entityId) : false
        if (nowEmpty && !wasEmpty) {
          return {
            rule,
            tick: frame.tickNumber,
            entityId,
            message: rule.itemId
              ? `${entityTitle(catalog, doc, entityId)} 缺少 ${label(catalog, rule.itemId)}`
              : `${entityTitle(catalog, doc, entityId)} 槽位已空`,
          }
        }
      }
      continue
    }

    if (rule.kind === 'item-passes') {
      let totalAmount = 0
      let matchedEntityId = rule.entityId
      for (const transfer of frame.transfers) {
        if (rule.itemId && transfer.itemType !== rule.itemId) continue
        if (rule.entityId) {
          const hitSource = slotEndpointMatchesEntity(transfer.sourceSlotId, rule.entityId)
          const hitTarget = slotEndpointMatchesEntity(transfer.targetSlotId, rule.entityId)
          if (!hitSource && !hitTarget) continue
        } else if (!matchedEntityId) {
          const m = transfer.targetSlotId.match(/^device:([^/]+)/) ?? transfer.sourceSlotId.match(/^device:([^/]+)/)
          if (m) matchedEntityId = m[1]
        }
        totalAmount += transfer.amount
      }
      if (totalAmount > 0) {
        const thresholdOk =
          rule.op && rule.threshold !== undefined
            ? compareOp(totalAmount, rule.op, rule.threshold)
            : true
        if (thresholdOk) {
          return {
            rule,
            tick: frame.tickNumber,
            entityId: matchedEntityId,
            message: `${matchedEntityId ? entityTitle(catalog, doc, matchedEntityId) : '物流网络'} 经过 ${rule.itemId ? label(catalog, rule.itemId) : '物料'} × ${totalAmount}`,
          }
        }
      }
      continue
    }

    if (rule.kind === 'warehouse-threshold') {
      const nowState = matchWarehouseThreshold(rule, frame)
      if (!nowState?.matched) continue
      const prevState = prevFrame ? matchWarehouseThreshold(rule, prevFrame) : null
      if (!prevState?.matched) {
        const op: BreakpointOp = rule.op ?? '<'
        const threshold = rule.threshold ?? 0
        return {
          rule,
          tick: frame.tickNumber,
          message: `仓库 ${label(catalog, rule.itemId)} 存量 ${nowState.count} 满足 ${op} ${threshold}`,
        }
      }
    }
  }
  return null
}

function describeRule(rule: BreakpointRule, catalog: Catalog, doc: Blueprint): string {
  if (rule.label?.trim()) return rule.label.trim()
  const who = rule.entityId ? entityTitle(catalog, doc, rule.entityId) : '任意设备'
  const item = rule.itemId ? label(catalog, rule.itemId) : '任意物料'
  switch (rule.kind) {
    case 'device-blocked':
      return `${who} · 输出受阻`
    case 'device-power-loss':
      return `${who} · 断电`
    case 'slot-full':
      return `${who} · ${rule.itemId ? `${item} ` : ''}槽位已满`
    case 'slot-empty':
      return `${who} · ${rule.itemId ? `${item} ` : ''}槽位为空`
    case 'item-passes':
      return `${who} · ${item} 经过${rule.op && rule.threshold !== undefined ? ` (${rule.op} ${rule.threshold})` : ''}`
    case 'warehouse-threshold':
      return `仓库 · ${item} ${rule.op ?? '<'} ${rule.threshold ?? 0}`
  }
}

let ruleSeq = 1
function createRuleId(): string {
  return `bp-${Date.now().toString(36)}-${ruleSeq++}`
}

export function BreakpointsPanel({
  rules,
  onChange,
  hit,
  catalog,
  doc,
  selectedId,
  onJump,
  onContinue,
  onClearHit,
}: BreakpointsPanelProps) {
  const [kind, setKind] = useState<BreakpointKind>('device-blocked')
  const [entityId, setEntityId] = useState<string>(selectedId ?? '')
  const [itemId, setItemId] = useState<string>('')
  const [op, setOp] = useState<BreakpointOp>('<')
  const [threshold, setThreshold] = useState<string>('100')

  const entities = useMemo(
    () =>
      doc.entityOrder
        .map((id) => doc.entities[id])
        .filter((e): e is Entity => Boolean(e))
        .map((e) => ({
          id: e.id,
          name: `${label(catalog, e.definitionId)} (${e.position.x}, ${e.position.y})`,
        })),
    [catalog, doc],
  )

  const itemIds = useMemo(
    () => Object.keys(catalog.itemDomains).sort((a, b) => label(catalog, a).localeCompare(label(catalog, b), 'zh-CN')),
    [catalog],
  )

  const needsEntity = kind !== 'warehouse-threshold'
  const needsItem = kind === 'warehouse-threshold' || kind === 'item-passes' || kind === 'slot-full' || kind === 'slot-empty'
  const needsThreshold = kind === 'warehouse-threshold' || kind === 'item-passes'

  const addRule = () => {
    const numericThreshold = Number(threshold)
    const next: BreakpointRule = {
      id: createRuleId(),
      enabled: true,
      kind,
      ...(needsEntity && entityId ? { entityId } : {}),
      ...(needsItem && itemId ? { itemId } : {}),
      ...(needsThreshold && Number.isFinite(numericThreshold)
        ? { op, threshold: Math.max(0, numericThreshold) }
        : {}),
    }
    onChange([...rules, next])
  }

  const addPreset = (preset: Omit<BreakpointRule, 'id' | 'enabled'>) => {
    onChange([...rules, { ...preset, id: createRuleId(), enabled: true }])
  }

  const toggleRule = (id: string) => {
    onChange(rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)))
  }

  const removeRule = (id: string) => {
    onChange(rules.filter((r) => r.id !== id))
  }

  const enabledCount = rules.filter((r) => r.enabled).length
  const canAdd = kind !== 'warehouse-threshold' || Boolean(itemId)

  return (
    <section className="flex flex-col gap-3 rounded-sm border border-[#2a3744] bg-[#111821] p-3.5 text-[#edf3f7]">
      <div className="flex items-center justify-between gap-2 border-b border-[#2a3744] pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Zap className="h-4.5 w-4.5 shrink-0 text-[#ffe43b]" aria-hidden="true" />
          <h3 className="text-[15.5px] font-semibold text-[#edf3f7]">条件断点</h3>
          <span className="rounded-sm border border-[#2a3744] bg-[#17212b] px-1.5 py-0.5 font-mono text-[12px] text-[#51dcf1]">
            {enabledCount}/{rules.length}
          </span>
        </div>
        {onContinue && (
          <button
            type="button"
            onClick={onContinue}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#ffe43b]/70 bg-[#ffe43b]/15 !px-2.5 !py-1 text-[13px] font-semibold text-[#ffe43b] hover:bg-[#ffe43b]/25 motion-reduce:transition-none"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            继续 (F8)
          </button>
        )}
      </div>

      {hit && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-sm border border-[#ffa847]/75 bg-[#ffa847]/12 px-3 py-2.5 text-[13.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="font-semibold text-[#ffa847]">
              命中断点 · 第 {hit.tick} 拍
            </strong>
            {onClearHit && (
              <button
                type="button"
                onClick={onClearHit}
                className="!px-1.5 !py-0.5 text-[12px] text-[#c0ced8] hover:text-[#edf3f7]"
              >
                忽略
              </button>
            )}
          </div>
          <p className="text-[#edf3f7]">{hit.message}</p>
          {hit.entityId && onJump && (
            <button
              type="button"
              onClick={() => onJump(hit.entityId!, hit.tick)}
              className="inline-flex w-fit items-center gap-1 rounded-sm border border-[#51dcf1]/55 bg-[#17212b] !px-2.5 !py-1 text-[12.5px] text-[#51dcf1] hover:bg-[#1e2b37] motion-reduce:transition-none"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              定位设备
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5">
        <span className="w-full text-[12px] text-[#889cab]">快速模板</span>
        <button
          type="button"
          onClick={() => addPreset({ kind: 'device-blocked', ...(selectedId ? { entityId: selectedId } : {}) })}
          className="rounded-sm border border-[#2a3744] bg-[#17212b] !px-2 !py-1 text-[12px] text-[#c0ced8] hover:border-[#ffa847] hover:text-[#edf3f7] motion-reduce:transition-none"
        >
          {selectedId ? '选中设备受阻' : '任意设备受阻'}
        </button>
        <button
          type="button"
          onClick={() => addPreset({ kind: 'device-power-loss', ...(selectedId ? { entityId: selectedId } : {}) })}
          className="rounded-sm border border-[#2a3744] bg-[#17212b] !px-2 !py-1 text-[12px] text-[#c0ced8] hover:border-[#ff7864] hover:text-[#edf3f7] motion-reduce:transition-none"
        >
          {selectedId ? '选中设备断电' : '任意设备断电'}
        </button>
        <button
          type="button"
          onClick={() => addPreset({ kind: 'slot-full', ...(selectedId ? { entityId: selectedId } : {}) })}
          className="rounded-sm border border-[#2a3744] bg-[#17212b] !px-2 !py-1 text-[12px] text-[#c0ced8] hover:border-[#5ee0aa] hover:text-[#edf3f7] motion-reduce:transition-none"
        >
          {selectedId ? '选中槽位已满' : '任意槽位已满'}
        </button>
        {itemIds[0] && (
          <button
            type="button"
            onClick={() =>
              addPreset({
                kind: 'warehouse-threshold',
                itemId: itemIds[0],
                op: '<',
                threshold: 100,
              })
            }
            className="rounded-sm border border-[#2a3744] bg-[#17212b] !px-2 !py-1 text-[12px] text-[#c0ced8] hover:border-[#51dcf1] hover:text-[#edf3f7] motion-reduce:transition-none"
          >
            仓库低于 100
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 rounded-sm border border-[#2a3744] bg-[#0d1319] p-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-[12px] text-[#889cab]">
            条件类型
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value as BreakpointKind)}
              className="rounded-sm border border-[#2a3744] bg-[#111821] px-2 py-1.5 text-[13px] text-[#edf3f7]"
            >
              {(Object.keys(KIND_LABELS) as BreakpointKind[]).map((key) => (
                <option key={key} value={key}>
                  {KIND_LABELS[key]}
                </option>
              ))}
            </select>
          </label>

          {needsEntity && (
            <label className="flex flex-col gap-1 text-[12px] text-[#889cab]">
              目标设备
              <select
                value={entityId}
                onChange={(event) => setEntityId(event.target.value)}
                className="rounded-sm border border-[#2a3744] bg-[#111821] px-2 py-1.5 text-[13px] text-[#edf3f7]"
              >
                <option value="">任意设备</option>
                {entities.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {needsItem && (
            <label className="flex flex-col gap-1 text-[12px] text-[#889cab]">
              物品{kind === 'warehouse-threshold' ? '（必选）' : '（可选）'}
              <select
                value={itemId}
                onChange={(event) => setItemId(event.target.value)}
                className="rounded-sm border border-[#2a3744] bg-[#111821] px-2 py-1.5 text-[13px] text-[#edf3f7]"
              >
                <option value="">{kind === 'warehouse-threshold' ? '请选择物品' : '任意物品'}</option>
                {itemIds.map((id) => (
                  <option key={id} value={id}>
                    {label(catalog, id)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {needsThreshold && (
            <div className="flex flex-col gap-1 text-[12px] text-[#889cab]">
              <span>比较条件</span>
              <div className="flex gap-1.5">
                <select
                  aria-label="比较运算符"
                  value={op}
                  onChange={(event) => setOp(event.target.value as BreakpointOp)}
                  className="w-[70px] rounded-sm border border-[#2a3744] bg-[#111821] px-2 py-1.5 font-mono text-[13px] text-[#edf3f7]"
                >
                  {OP_OPTIONS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="阈值"
                  type="number"
                  min={0}
                  value={threshold}
                  onChange={(event) => setThreshold(event.target.value)}
                  className="min-w-0 flex-1 rounded-sm border border-[#2a3744] bg-[#111821] px-2 py-1.5 font-mono text-[13px] text-[#edf3f7]"
                />
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={!canAdd}
          onClick={addRule}
          className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-[#51dcf1]/55 bg-[#51dcf1]/12 !px-3 !py-1.5 text-[13px] font-medium text-[#51dcf1] hover:bg-[#51dcf1]/22 disabled:opacity-40 motion-reduce:transition-none"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          添加断点规则
        </button>
      </div>

      {!rules.length ? (
        <p className="py-3 text-center text-[13px] text-[#889cab]">
          暂无断点规则，可通过上方模板或表单添加
        </p>
      ) : (
        <ul className="flex max-h-[280px] flex-col gap-1.5 overflow-y-auto pr-0.5">
          {rules.map((rule) => {
            const isActiveHit = hit?.rule.id === rule.id
            return (
              <li
                key={rule.id}
                className={`flex items-center gap-2 rounded-sm border px-2.5 py-2 text-[13px] ${
                  isActiveHit
                    ? 'border-[#ffa847] bg-[#ffa847]/12'
                    : rule.enabled
                      ? 'border-[#2a3744] bg-[#17212b]'
                      : 'border-[#2a3744]/60 bg-[#0d1319] opacity-65'
                }`}
              >
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={() => toggleRule(rule.id)}
                  aria-label={`启用断点 ${KIND_LABELS[rule.kind]}`}
                  className="h-4 w-4 shrink-0 accent-[#ffe43b]"
                />
                <span className="shrink-0 rounded-sm border border-[#2a3744] bg-[#111821] px-1.5 py-0.5 text-[11.5px] text-[#51dcf1]">
                  {KIND_LABELS[rule.kind]}
                </span>
                <span className="min-w-0 flex-1 truncate text-[#edf3f7]">
                  {describeRule(rule, catalog, doc)}
                </span>
                {rule.entityId && onJump && (
                  <button
                    type="button"
                    onClick={() => onJump(rule.entityId!)}
                    aria-label="定位设备"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm !p-0 text-[#889cab] hover:bg-[#2a3744] hover:text-[#51dcf1] motion-reduce:transition-none"
                  >
                    <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => removeRule(rule.id)}
                  aria-label="删除断点"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm !p-0 text-[#889cab] hover:bg-[#ff7864]/20 hover:text-[#ff7864] motion-reduce:transition-none"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
