import { SpecialConfig, SpecialRuntime } from './SpecialPanels'
import { selectable } from './special'
import { Gas } from './Gas'
import { Analysis } from './Analysis'
import { vent, pump } from './resources'
import { Storage, Inventory } from './Storage'
import { Interior } from './Interior'
import { capabilities, slotName } from './capabilities.ts'
import { useEffect, useState, useMemo } from 'react'
import {
  Activity,
  AlertTriangle,
  Bolt,
  ChevronDown,
  CircleAlert,
  Focus,
  Maximize2,
  Pin,
  RotateCw,
  Trash2,
  Unplug,
  Zap,
} from 'lucide-react'
import type { Blueprint, Catalog, Entity, Frame, Replay, TraceEvent } from '../../api/model'
import { classifyDeviceTick } from '../../apis/simulation/deviceState'
import { useDialog } from '../../components/DialogHost'
import { analyzeBoundaryPorts, type PortIsolationOverrides } from './debug'
import type { HighlightChain } from './advisor'
import { baseId, icon, label } from './catalog'
import { ports, rect } from './geometry.ts'

export type WatchPinTarget = {
  entityId: string
  storageGroupId?: string
  slotId?: string
  label?: string
}

export function Art({ c, id }: { c: Catalog; id: string }) {
  const url = icon(c, id)
  return url ? <img className="art" src={url} alt="" draggable={false} /> : <Bolt />
}
type Props = {
  priority?: Record<string, number>
  es: Entity[]
  locate: (id: string) => void
  statistics?: () => void
  c: Catalog
  e: Entity
  update: (e: Entity) => void
  frame?: Frame
  remove: () => void
  rotate: () => void
  focus: () => void
  links: Blueprint['slotLinks']
  setLinks: (links: Blueprint['slotLinks']) => void
  openInteriorSeq?: number
  onOpenInterior?: () => void
  onPinWatch?: (target: WatchPinTarget) => void
  tracedEntityIds?: string[]
  onToggleTraceEntity?: (entityId: string) => void
}

const TRACE_KIND_META: Record<TraceEvent['kind'], { label: string; badgeClass: string }> = {
  'port-accept': { label: '端口接收', badgeClass: 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200' },
  'port-reject': { label: '端口拒绝', badgeClass: 'border-red-400/50 bg-red-500/15 text-red-200' },
  'priority-hit': { label: '优先级仲裁', badgeClass: 'border-amber-300/50 bg-amber-400/15 text-amber-100' },
  'recipe-start': { label: '配方启动', badgeClass: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' },
  'recipe-starved': { label: '配方缺料', badgeClass: 'border-amber-400/50 bg-amber-500/15 text-amber-200' },
  'output-blocked': { label: '输出受阻', badgeClass: 'border-orange-400/50 bg-orange-500/15 text-orange-200' },
}

const STATE_KIND_META = {
  power: { text: '超出供电范围', tone: 'border-red-400/55 bg-red-500/15 text-red-200' },
  blocked: { text: '输出受阻', tone: 'border-orange-400/55 bg-orange-500/15 text-orange-200' },
  starved: { text: '输入缺料', tone: 'border-amber-400/55 bg-amber-500/15 text-amber-200' },
  full: { text: '容器已满', tone: 'border-orange-300/55 bg-orange-500/15 text-orange-100' },
  active: { text: '运行中', tone: 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' },
  idle: { text: '待机', tone: 'border-slate-500/50 bg-slate-700/35 text-slate-300' },
} as const

function record(x: unknown): Record<string, unknown> {
  return x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
}
function Runtime({
  c,
  e,
  frame,
  priority,
  onPinWatch,
  tracedEntityIds,
  onToggleTraceEntity,
}: {
  c: Catalog
  e: Entity
  frame: Frame
  priority?: Record<string, number>
  onPinWatch?: (target: WatchPinTarget) => void
  tracedEntityIds?: string[]
  onToggleTraceEntity?: (entityId: string) => void
}) {
  const d = frame.devices[e.id]
  if (!d) return <p>本次仿真未包含该实体</p>
  const def = c.defs[e.definitionId]
  const tickState = classifyDeviceTick(def, d, c, frame.tickNumber, e.config)
  const stateMeta = STATE_KIND_META[tickState.kind]
  const traces = frame.traces?.[e.id] ?? []
  const isTraced = Boolean(tracedEntityIds?.includes(e.id))
  const recipeNameById = new Map(c.recipeDefinitions.map((r) => [r.id, r]))

  return (
    <>
      <div className={`mb-2 rounded-md border px-2.5 py-1.5 text-sm ${stateMeta.tone}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{d.gridBlackout ? '地区停电' : d.scheduledPowerCut ? '计划断电' : stateMeta.text}</span>
          <span className="text-xs opacity-80">第 {frame.tickNumber} 拍</span>
        </div>
        {tickState.kind === 'starved' && tickState.missingItemIds.length > 0 && (
          <div className="mt-1 text-xs opacity-95">
            缺少原料：{tickState.missingItemIds.map((id) => label(c, id)).join('、')}
          </div>
        )}
        {tickState.kind === 'full' && (
          <div className="mt-1 text-xs opacity-95">
            槽位填充率：{Math.round(tickState.fillRatio * 100)}%
          </div>
        )}
      </div>
      <h3>
        供电状态 <span>{frame.elapsedSimulationSeconds} s</span>
      </h3>
      <p className={d.powerStatus === 'out-of-power-range' ? 'warn' : 'good'}>
        {{
          'out-of-power-range': d.gridBlackout ? '地区停电' : d.scheduledPowerCut ? '计划断电' : '超出供电范围',
          'in-power-range': '供电范围内',
          'no-power-needed': '无需供电',
        }[d.powerStatus] ?? '未知'}
      </p>
      <Inventory c={c} e={e} frame={frame} />
      {onPinWatch && d.slotItems.length > 0 && (
        <details className="mt-2">
          <summary>
            槽位监视 <ChevronDown />
          </summary>
          <div className="mt-1.5 flex flex-col gap-1">
            {d.slotItems.map((sl, idx) => (
              <div
                key={`${sl.storageGroupId}:${sl.slotId}:${idx}`}
                className="flex items-center justify-between gap-2 rounded border border-slate-700/70 bg-slate-900/60 px-2 py-1 text-xs"
              >
                <span className="truncate text-slate-200">
                  {slotName(sl.storageGroupId)} · {sl.slotId} · {sl.itemType ? label(c, sl.itemType) : '空槽'} × {sl.count}
                </span>
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-600/80 bg-slate-800/80 px-1.5 py-0.5 text-xs text-amber-200 hover:bg-slate-700"
                  title={`钉入监视槽位 ${slotName(sl.storageGroupId)} ${sl.slotId}`}
                  onClick={() =>
                    onPinWatch({
                      entityId: e.id,
                      storageGroupId: sl.storageGroupId,
                      slotId: sl.slotId,
                      label: `${label(c, e.definitionId)} · ${slotName(sl.storageGroupId)} ${sl.slotId}`,
                    })
                  }
                >
                  <Pin className="h-3 w-3" />
                  钉入监视
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
      {capabilities(def).producer && (
        <>
          <h3>当前加工</h3>
          {def.recipeChannels.map(({ id, type }, i) => {
            const ch = d.channelRecipes[id]
            const r = c.recipeDefinitions.find((r) => r.id === ch?.recipeId)
            const statusText =
              ch?.state === 'waiting-output'
                ? '输出受阻'
                : ch?.isProgressing
                  ? '运行中'
                  : '待机'
            const rateText =
              r && !r.periodicRangeConversion && r.durationSeconds > 0 && r.outputs.length > 0
                ? r.outputs
                    .map((o) => `${label(c, o.itemId)} ${Number(((60 * o.amount) / r.durationSeconds).toFixed(1))}/分`)
                    .join(' · ')
                : ''
            return (
              <div key={id} className="blockrow">
                <div className="row justify-between">
                  <b>{type === 'consumption-channel' ? `消耗通道 ${i + 1}` : def.recipeChannels.length > 1 ? `加工线 ${i + 1}` : '自动配方'}</b>
                  <span className={ch?.state === 'waiting-output' ? 'warn' : ch?.isProgressing ? 'good' : 'muted'}>
                    {statusText}
                  </span>
                </div>
                {ch && (
                  <>
                    <p>
                      {r?.periodicRangeConversion
                        ? label(c, r.machineId)
                        : r?.outputs.map((o) => label(c, o.itemId)).join(' + ') || ch.recipeId}
                    </p>
                    {rateText && <small className="good">满载理论 · {rateText}</small>}
                    <progress value={ch.progressSeconds} max={ch.desiredSeconds || 1} />
                    <div>
                      {ch.progressSeconds} / {ch.desiredSeconds} s
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </>
      )}
      {e.definitionId === 'storager_1' && (
        <p>转仓 · {d.channelRecipes.warehouse_submit?.isProgressing ? '进行中' : '未在转仓'}</p>
      )}
      <SpecialRuntime c={c} e={e} frame={frame} priority={priority} />
      {(onToggleTraceEntity || traces.length > 0) && (
        <section className="mt-3 rounded-md border border-slate-700/80 bg-slate-900/55 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
              <Activity className="h-4 w-4 text-cyan-300" />
              <span>单拍仲裁轨迹</span>
            </div>
            {onToggleTraceEntity && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={isTraced}
                  onChange={() => onToggleTraceEntity(e.id)}
                />
                <span>{isTraced ? '已启用追踪' : '追踪本设备'}</span>
              </label>
            )}
          </div>
          {traces.length > 0 ? (
            <ol className="mt-2 flex flex-col gap-1.5 border-l-2 border-cyan-500/40 pl-3">
              {traces.map((ev, idx) => {
                const meta = TRACE_KIND_META[ev.kind]
                const rec = ev.recipeId ? recipeNameById.get(ev.recipeId) : undefined
                return (
                  <li key={`${ev.kind}:${ev.portId ?? ''}:${idx}`} className="rounded border border-slate-700/70 bg-slate-950/60 px-2 py-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`rounded border px-1.5 py-0.5 font-medium ${meta.badgeClass}`}>
                        {meta.label}
                      </span>
                      {ev.portId && <span className="text-slate-300">端口 {ev.portId}</span>}
                      {ev.channelId && <span className="text-slate-300">通道 {ev.channelId}</span>}
                      {typeof ev.priorityGroup === 'number' && (
                        <span className="text-amber-200">优先组 {ev.priorityGroup}</span>
                      )}
                    </div>
                    {(ev.itemId || ev.recipeId || typeof ev.amount === 'number') && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-200">
                        {ev.itemId && (
                          <span>
                            {label(c, ev.itemId)}
                            {typeof ev.amount === 'number' ? ` × ${ev.amount}` : ''}
                          </span>
                        )}
                        {!ev.itemId && typeof ev.amount === 'number' && <span>数量 {ev.amount}</span>}
                        {ev.recipeId && (
                          <span className="text-cyan-200">
                            配方：{rec?.outputs.map((o) => label(c, o.itemId)).join(' + ') || ev.recipeId}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="mt-0.5 text-slate-400">{ev.reason}</div>
                  </li>
                )
              })}
            </ol>
          ) : (
            <p className="mt-1.5 text-xs text-slate-400">
              {isTraced ? '本拍无仲裁事件记录（重新运行仿真后捕获最新轨迹）。' : '勾选后重新运行仿真，仅记录本设备单拍仲裁事件，避免全局开销。'}
            </p>
          )}
        </section>
      )}
    </>
  )
}
function Mode({ c, e, update }: Pick<Props, 'c' | 'e' | 'update'>) {
  const dialog = useDialog()
  const cfg = e.config
  const variants = c.definitions.filter((d) => baseId(d.id) === baseId(e.definitionId))
  return (
    <>
      {' '}
      {variants.length > 1 && (
        <label>
          工作模式
          <select
            value={e.definitionId}
            onChange={async (ev) => {
              const definitionId = ev.target.value
              if (Object.keys(cfg).length) {
                const ok = await dialog.confirm({
                  title: '切换工作模式',
                  message: '切换模式将重置本设备配置，是否继续？',
                  confirmText: '切换并重置',
                  cancelText: '取消',
                  danger: true,
                })
                if (!ok) return
              }
              update({ ...e, definitionId, config: {} })
            }}
          >
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                {label(c, v.id)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  )
}
function Config({ c, e, update, links, setLinks, inside, es, locate }: Props & { inside?: boolean }) {
  const def = c.defs[e.definitionId],
    cfg = e.config

  const profile = capabilities(def)
  const recipes = selectable(c, def)
  const chosen = record(cfg.channelRecipes)
  const items = Object.keys(c.itemDomains)
  const portList = ports(c, e)
  const mappedPorts = def.inspectors.filter((t) => t.type === 'admission-rule')
  const outputPorts = def.inspectors.find((t) => t.type === 'port-output-config')?.portGroupIds ?? []
  const projectionChannels = def.recipeChannels.filter(
    (ch) => ch.type !== 'consumption-channel' && ch.projectionRangeIds && ch.projectionRangeIds.length > 0,
  )
  const activeConfiguredRecipes = def.recipeChannels
    .filter((ch) => ch.type !== 'consumption-channel' && !ch.projectionRangeIds?.length)
    .map((ch) => recipes.find((r) => r.id === chosen[ch.id]))
    .filter((r): r is NonNullable<typeof r> => Boolean(r && !r.periodicRangeConversion))
  function patch(next: Record<string, unknown>) {
    const config = { ...cfg, ...next }
    for (const k of Object.keys(next)) if (next[k] === undefined) delete config[k]
    update({ ...e, config })
  }
  return (
    <>
      {(e.definitionId === vent || e.definitionId === pump) && <Gas {...{ e, c, es, locate, update }} />}
      {e.definitionId === 'loader_1' && <p>仓库存货口 · 将输入的物品送入地区仓库。</p>}
      {def.placementBehaviors.some((b) => b.type === 'must-connect-to-hub-via-opposite-port-edge') && (
        <p>
          {e.definitionId === 'unloader_1'
            ? '背面至少一格贴合源桩或有效基段。'
            : '背面至少一格贴合已连通源桩的存取线基段。'}
        </p>
      )}
      {def.placementBehaviors.some((b) => b.type === 'must-connect-to-hub') && (
        <p>与源桩或有效基段至少共边一格。</p>
      )}
      {!inside && <Mode e={e} c={c} update={update} />}
      {portList.length > 0 && (
        <div className="portsummary">
          {[false, true].map((pipe) => {
            const list = portList.filter((p) => p.pipe === pipe)
            return (
              list.length > 0 && (
                <div key={String(pipe)}>
                  {pipe ? '管道' : '传送带'} · {list.filter((p) => p.input).length} 入 /{' '}
                  {list.filter((p) => !p.input).length} 出
                </div>
              )
            )
          })}
        </div>
      )}
      <SpecialConfig {...{ c, e, es, links, setLinks, patch, locate }} />
      {projectionChannels.length > 0 && (
        <section>
          <h3>投影域切换</h3>
          {projectionChannels.map((ch) => {
            const options = recipes.filter((r) =>
              ch.projectionRangeIds!.every((id) => r.periodicRangeConversion?.rangeIds.includes(id)),
            )
            return (
              <div key={ch.id}>
                <small>方向 {ch.id}</small>
                <select
                  aria-label={'配方 ' + ch.id}
                  value={String(chosen[ch.id] ?? '')}
                  onChange={(ev) => {
                    const values = { ...chosen }
                    if (ev.target.value) values[ch.id] = ev.target.value
                    else delete values[ch.id]
                    patch({ channelRecipes: values })
                  }}
                >
                  <option value="">跟随设备默认值</option>
                  {options.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.periodicRangeConversion ? label(c, r.machineId) : r.id} · {r.durationSeconds}s
                    </option>
                  ))}
                </select>
              </div>
            )
          })}
        </section>
      )}
      {profile.producer && projectionChannels.length === 0 && (
        <section>
          <h3>自动加工（随来料匹配）</h3>
          {activeConfiguredRecipes.length > 0 ? (
            activeConfiguredRecipes.map((recipe) => (
              <div key={recipe.id} className="formula">
                {[recipe.inputs, recipe.outputs].map((list, i) => (
                  <div key={i}>
                    <small>{i ? '产物' : '原料'}</small>
                    {list.map((it, j) => (
                      <div className="row" key={j}>
                        <Art c={c} id={it.itemId} />
                        {label(c, it.itemId)} × {it.amount}
                      </div>
                    ))}
                  </div>
                ))}
                <small>
                  周期 {recipe.durationSeconds}s · 理论{' '}
                  {recipe.outputs
                    .map((o) => `${label(c, o.itemId)} ${Number(((60 * o.amount) / recipe.durationSeconds).toFixed(1))}/分`)
                    .join(' + ')}
                </small>
              </div>
            ))
          ) : (
            <p>按接入原料自动匹配配方（共支持 {recipes.length} 种），不可手动强制指定。</p>
          )}
        </section>
      )}
      {(!inside || !profile.slots.some((s) => s.editable)) && (
        <Storage c={c} e={e} patch={patch} links={links} setLinks={setLinks} />
      )}
      {profile.clearance && (
        <label className="row">
          <input
            type="checkbox"
            checked={Boolean(cfg.blockageAutoClearanceEnabled)}
            onChange={(ev) => patch({ blockageAutoClearanceEnabled: ev.target.checked })}
          />
          堵塞时自动清空
        </label>
      )}
      {def.powerDemand > 0 && (
        <details>
          <summary>
            供电调试 <ChevronDown />
          </summary>
          <p>仅切断本设备供电。恢复后仍需在供电范围内。</p>
          <label>
            断电时刻（秒）
            <input
              type="number"
              min={0}
              max={536870911}
              step={0.25}
              placeholder="无"
              value={String(cfg.aicPowerOffAt ?? '')}
              onChange={(ev) =>
                patch({
                  aicPowerOffAt: ev.target.value === '' ? undefined : +ev.target.value,
                  aicRestoreAt: undefined,
                })
              }
            />
          </label>
          <label>
            恢复时刻（秒）
            <input
              type="number"
              min={Number(cfg.aicPowerOffAt ?? 0) + 0.25}
              max={536870911}
              step={0.25}
              placeholder="无"
              disabled={cfg.aicPowerOffAt === undefined}
              value={String(cfg.aicRestoreAt ?? '')}
              onChange={(ev) =>
                patch({ aicRestoreAt: ev.target.value === '' ? undefined : +ev.target.value })
              }
            />
          </label>
        </details>
      )}
      {profile.source.length > 0 && (
        <label>
          供货速度 / 分
          <input
            type="number"
            min={1}
            max={def.id.endsWith('solid') ? 120 : 480}
            value={Number(cfg['cheatSource.itemsPerMinute'] ?? (def.id.endsWith('solid') ? 120 : 480))}
            onChange={(ev) =>
              patch({
                'cheatSource.itemsPerMinute': Math.min(
                  def.id.endsWith('solid') ? 120 : 480,
                  Math.max(1, Math.trunc(+ev.target.value)),
                ),
              })
            }
          />
        </label>
      )}
      {def.portGroups.length > 0 && (
        <details>
          <summary>
            端口与优先级 <ChevronDown />
          </summary>
          <p>1 最高，9 最低，同组轮转。</p>
          <button onClick={() => patch({ customPortPriorityGroups: false, portPriorityGroups: undefined })}>
            恢复默认
          </button>
          {portList.map((p) => {
            const k = 'portGroups[' + p.i + '].ports[' + p.j + '].',
              ad = k + 'admissionRule',
              rule = record(cfg[ad]),
              priority = record(cfg.portPriorityGroups)
            const filter = k + 'acceptRule',
              target = record(record(cfg[filter]).base).itemId
            const gate = mappedPorts.some((t) => t.portGroupId === p.group.id && t.portId === p.port.id)
            const priorityKey = p.group.id + ':' + p.port.id
            return (
              <div key={k} className="blockrow">
                <div className="row">
                  {'↑→↓←'[p.dir]} {p.pipe ? '管' : '带'}
                  {p.input ? '输入' : '输出'} <small>{p.port.id}</small>
                </div>
                {p.stores.length > 0 && <small>关联 · {p.stores.map(slotName).join('、')}</small>}
                <select
                  aria-label={'优先级 ' + priorityKey}
                  value={
                    cfg.customPortPriorityGroups
                      ? Number(priority[priorityKey] ?? 5)
                      : Number(cfg[k + 'priorityGroup'] ?? p.port.priorityGroup)
                  }
                  onChange={(ev) =>
                    patch({
                      customPortPriorityGroups: true,
                      portPriorityGroups: { ...priority, [priorityKey]: +ev.target.value },
                    })
                  }
                >
                  {Array.from({ length: 9 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      优先组 {i + 1}
                    </option>
                  ))}
                </select>
                {(gate || outputPorts.includes(p.group.id)) && (
                  <select
                    aria-label="端口过滤"
                    value={String(target ?? rule.itemId ?? '')}
                    onChange={(ev) => {
                      const id = ev.target.value
                      patch({
                        [filter]: id ? { base: { kind: 'item', itemId: id }, exclude: [] } : undefined,
                        ...(gate
                          ? { [ad]: { limit: null, perMinuteLimit: null, ...rule, itemId: id || null } }
                          : {}),
                      })
                    }}
                  >
                    <option value="">默认物品过滤</option>
                    {items
                      .filter((id) => (p.pipe ? c.itemDomains[id] !== 1 : c.itemDomains[id] === 1))
                      .map((id) => (
                        <option value={id} key={id}>
                          {label(c, id)}
                        </option>
                      ))}
                  </select>
                )}
                {gate &&
                  ['limit', 'perMinuteLimit'].map((field) => (
                    <label key={field}>
                      {field === 'limit' ? '总量限制' : '每分钟限速'}
                      <input
                        type="number"
                        min={0}
                        placeholder="不限"
                        value={String(rule[field] ?? '')}
                        onChange={(ev) =>
                          patch({
                            [ad]: {
                              itemId: null,
                              limit: null,
                              perMinuteLimit: null,
                              ...rule,
                              [field]:
                                ev.target.value === '' ? null : Math.max(0, Math.trunc(+ev.target.value)),
                            },
                          })
                        }
                      />
                    </label>
                  ))}
              </div>
            )
          })}
        </details>
      )}
    </>
  )
}
export function Inspector(props: Props) {
  const { c, e, frame, remove, rotate, focus, openInteriorSeq, onOpenInterior } = props
  const [tab, setTab] = useState<'run' | 'config'>('run')
  const [expanded, expand] = useState(false)
  const hasFrame = Boolean(frame)
  useEffect(() => {
    if (hasFrame) setTab('run')
  }, [hasFrame])
  useEffect(() => {
    if (openInteriorSeq) {
      expand(true)
      onOpenInterior?.()
    }
  }, [openInteriorSeq])
  const r = rect(c, e),
    def = c.defs[e.definitionId]
  if (!def) return <p>目录没有此设备</p>
  return (
    <>
      <div className="row head">
        <b>设备详情</b>
        {props.onPinWatch && (
          <button
            title="钉入监视"
            className="inline-flex items-center gap-1"
            onClick={() => props.onPinWatch?.({ entityId: e.id, label: label(c, e.definitionId) })}
          >
            <Pin className="h-3.5 w-3.5" />
            <span>钉入监视</span>
          </button>
        )}
        <button
          title="查看设备内部"
          className="inspectOpen"
          onClick={() => {
            expand(true)
            onOpenInterior?.()
          }}
        >
          <Maximize2 />
          内部
        </button>
        <button title="定位" onClick={focus}>
          <Focus />
        </button>
      </div>
      <div className="detail row">
        <Art c={c} id={e.definitionId} />
        <div>
          <strong>{label(c, e.definitionId)}</strong>
          <div className="row muted">
            {r.w} × {r.h} <Zap />
            {def.powerDemand} kW
          </div>
        </div>
      </div>
      <div className="row coords">
        <span className="grow">
          X {r.x}　Y {r.y}
        </span>
        {e.rotation}°
        <button title="旋转 R" onClick={rotate}>
          <RotateCw />
        </button>
        <button title="删除 Delete" onClick={remove}>
          <Trash2 />
        </button>
      </div>
      {expanded && (
        <Interior
          key={e.definitionId}
          {...props}
          close={() => expand(false)}
          mode={<Mode {...props} />}
          settings={<Config {...props} inside />}
          runtime={
            frame ? (
              <Runtime
                priority={props.priority}
                e={e}
                c={c}
                frame={frame}
                onPinWatch={props.onPinWatch}
                tracedEntityIds={props.tracedEntityIds}
                onToggleTraceEntity={props.onToggleTraceEntity}
              />
            ) : (
              <p>运行仿真后可查看设备状态。</p>
            )
          }
        />
      )}
      <div className="tabs row">
        <button className={!frame || tab === 'config' ? 'on' : ''} onClick={() => setTab('config')}>
          配置
        </button>
        <button
          disabled={!frame}
          className={frame && tab === 'run' ? 'on' : ''}
          onClick={() => setTab('run')}
        >
          运行状态
        </button>
      </div>
      <div className="scroll inspector" key={frame && tab === 'run' ? 'runtime' : 'settings'}>
        {props.statistics && (
          <button className="primary" onClick={props.statistics}>
            基地统计
          </button>
        )}
        {frame && tab === 'run' ? (
          <Runtime
            priority={props.priority}
            e={e}
            c={c}
            frame={frame}
            onPinWatch={props.onPinWatch}
            tracedEntityIds={props.tracedEntityIds}
            onToggleTraceEntity={props.onToggleTraceEntity}
          />
        ) : (
          <Config {...props} />
        )}
      </div>
    </>
  )
}
export function Report({
  c,
  replay,
  frame,
  locate,
  doc,
  onHighlightChain,
  onHighlightSegment,
}: {
  c: Catalog
  replay: Replay
  frame: Frame
  locate: (k: string, n?: number) => void
  doc: Record<string, Entity>
  onHighlightChain?: (chain: HighlightChain | null) => void
  onHighlightSegment?: (seg: { id: string; cells: string[]; bottleneckCellId?: string } | null) => void
}) {
  const faults = useMemo(() => {
    return new Map(Object.entries(replay.faults ?? {}))
  }, [replay])
  const [metric, setMetric] = useState('')
  const history = useMemo(() => {
    const keys = new Set<string>()
    const rows = replay.frames.map((sample) => {
      const amounts: Record<string, number> = {}
      for (const [id, device] of Object.entries(sample.devices)) {
        if (!doc[id]) continue
        for (const slot of device.slotItems) {
          if (!slot.itemType || slot.ignoreStock || slot.viewRole === 'output-view' || slot.count === 0)
            continue
          keys.add(slot.itemType)
          amounts[slot.itemType] = (amounts[slot.itemType] ?? 0) + slot.count
        }
      }
      return amounts
    })
    return { keys: [...keys], rows }
  }, [replay, doc])
  const values = replay.frames.map((f, i) => (metric ? (history.rows[i][metric] ?? 0) : f.totalTransfers))
  const start = replay.frames[0].tickNumber,
    last = Math.max(1, replay.frames.at(-1)!.tickNumber - start)
  const max = Math.max(1, ...values)
  const outside = Object.keys(frame.devices).filter(
    (id) => frame.devices[id].powerStatus === 'out-of-power-range',
  )
  return (
    <>
      <h3>
        产线诊断 <span>{replay.verdict === 'Accepted' ? '通过' : '存在告警'}</span>
      </h3>
      {replay.issues.map((s, i) => (
        <p className="warn" key={i}>
          {s}
        </p>
      ))}
      {replay.summary && (
        <Analysis
          c={c}
          doc={doc}
          summary={replay.summary}
          locate={locate}
          links={replay.links}
          onHighlightChain={onHighlightChain}
          onHighlightSegment={onHighlightSegment}
        />
      )}
      <select aria-label="工业简报曲线" value={metric} onChange={(ev) => setMetric(ev.target.value)}>
        <option value="">累计运输次数</option>
        {history.keys.map((id) => (
          <option key={id} value={id}>
            {label(c, id)} · 实体库存
          </option>
        ))}
      </select>
      <small>
        区间 {start / replay.rate} – {replay.frames.at(-1)!.elapsedSimulationSeconds} s
      </small>
      <svg className="trend" viewBox="0 0 500 180" preserveAspectRatio="none">
        <polyline
          points={values
            .map(
              (v, i) => (500 * (replay.frames[i].tickNumber - start)) / last + ',' + (170 - (160 * v) / max),
            )
            .join(' ')}
          fill="none"
          stroke="#ffe43b"
          strokeWidth={3}
        />
        <path
          d={'M' + (500 * (frame.tickNumber - start)) / last + ' 0v180'}
          stroke="#6ce3f8"
          strokeWidth={3}
        />
      </svg>
      <small>
        {frame.elapsedSimulationSeconds} s　当前 {values[frame.tickNumber - start]}　区间峰值{' '}
        {Math.max(...values)}
      </small>
      <p>物理连接　{replay.links.length}</p>
      <p>运输累计　{frame.totalTransfers} 次</p>
      <p>需求功率　{frame.totalPowerDemand} kW</p>
      <h3>
        <Unplug />
        断电设备 <span>{outside.length}</span>
      </h3>
      {outside.map((k) => (
        <button key={k} onClick={() => locate(k)}>
          {label(c, doc[k]?.definitionId)} · {k}
        </button>
      ))}
      <h3>
        <CircleAlert />
        首次输出等待 <span>{faults.size}</span>
      </h3>
      {[...faults].map(([k, i]) => (
        <button key={k} onClick={() => locate(k, i)}>
          {label(c, doc[k]?.definitionId)} · {i / replay.rate}s
        </button>
      ))}
      <h3>仓库统计</h3>
      {!frame.warehouseStats?.statsWindowReady && <p>运行满 60 秒后显示每分钟产耗。</p>}
      {Object.entries(frame.warehouseStats?.items ?? {})
        .filter(([, a]) => a.warehouseCount || a.producedPerMinute || a.consumedPerMinute)
        .map(([id, a]) => (
          <div key={id} className="blockrow">
            {label(c, id)} × {a.warehouseCount ?? 0}
            {frame.warehouseStats?.statsWindowReady && (
              <p>
                产 {a.producedPerMinute ?? 0} / 消 {a.consumedPerMinute ?? 0} 每分钟
              </p>
            )}
          </div>
        ))}
    </>
  )
}

export type SelectionPortIsolationProps = {
  c: Catalog
  doc: Blueprint
  selectedIds: string[]
  defaultRate: number
  overrides: PortIsolationOverrides
  onChange: (next: PortIsolationOverrides) => void
  onLocate?: (id: string) => void
}

export function SelectionPortIsolation({
  c,
  doc,
  selectedIds,
  defaultRate,
  overrides,
  onChange,
  onLocate,
}: SelectionPortIsolationProps) {
  const portsInfo = useMemo(
    () => analyzeBoundaryPorts(c, doc, selectedIds, defaultRate),
    [c, doc, selectedIds, defaultRate],
  )
  const allItems = useMemo(() => Object.keys(c.itemDomains), [c])
  const hasOverrides = Object.keys(overrides).length > 0

  if (portsInfo.length === 0) {
    return <p className="px-3 py-1 text-xs text-slate-400">当前选区无跨界连接端口。</p>
  }

  return (
    <div className="flex flex-col gap-2 px-3 pb-2">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
        <span>跨界端口逐口隔离 · {portsInfo.length} 口</span>
        {hasOverrides && (
          <button
            type="button"
            className="rounded border border-slate-600/80 bg-slate-800/80 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700"
            onClick={() => onChange({})}
          >
            重置为全局供料
          </button>
        )}
      </div>
      {portsInfo.map((port) => {
        const ov = overrides[port.portKey]
        const currentItem = ov?.itemId ?? port.itemId ?? ''
        const currentRate = ov ? ov.ratePerMin : port.direction === 'input' ? defaultRate : 0
        const offsetActive = Boolean(ov?.offsetConflict)
        const owner = doc.entities[port.entityId]
        const domainItems = allItems.filter((id) =>
          port.medium === 'pipe' ? c.itemDomains[id] !== 1 : c.itemDomains[id] === 1,
        )
        const candidateSet = new Set(port.candidateItems)
        const otherItems = domainItems.filter((id) => !candidateSet.has(id))
        const updatePort = (patch: Partial<{ itemId?: string; ratePerMin: number; offsetConflict?: boolean }>) => {
          onChange({
            ...overrides,
            [port.portKey]: {
              itemId: currentItem || undefined,
              ratePerMin: currentRate,
              offsetConflict: offsetActive,
              ...patch,
            },
          })
        }

        return (
          <div
            key={port.portKey}
            className={`rounded-md border p-2 text-xs ${
              port.conflict
                ? 'border-amber-400/55 bg-amber-950/20'
                : 'border-slate-700/80 bg-slate-900/55'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="truncate text-left font-medium text-slate-100 hover:text-amber-200"
                onClick={() => onLocate?.(port.entityId)}
              >
                {port.medium === 'pipe' ? '管' : '带'}
                {port.direction === 'input' ? '输入' : '输出'} ·{' '}
                {owner ? `${label(c, owner.definitionId)} (${owner.position.x}, ${owner.position.y})` : port.entityId}
              </button>
              <span className="shrink-0 text-slate-400">{port.portId}</span>
            </div>
            {port.conflict && (
              <div className="mt-1 flex items-center justify-between gap-2 text-amber-200">
                <span className="inline-flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {port.conflictReason ?? '边界冲突'}
                </span>
                <button
                  type="button"
                  className={`rounded border px-1.5 py-0.5 text-xs ${
                    offsetActive
                      ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-100'
                      : 'border-amber-400/60 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25'
                  }`}
                  onClick={() => updatePort({ offsetConflict: !offsetActive })}
                >
                  {offsetActive ? '已偏移 1 格' : '偏移 1 格避让'}
                </button>
              </div>
            )}
            {port.direction === 'input' && (
              <div className="mt-1.5 flex flex-col gap-1.5">
                <label className="flex flex-col gap-1 text-slate-300">
                  <span>供料物品</span>
                  <select
                    aria-label={`端口物品 ${port.portKey}`}
                    value={currentItem}
                    onChange={(ev) => updatePort({ itemId: ev.target.value || undefined })}
                  >
                    <option value="">自动推断（{port.itemId ? label(c, port.itemId) : '未定'}）</option>
                    {port.candidateItems.length > 0 && (
                      <optgroup label="拓扑推断候选">
                        {port.candidateItems.map((id) => (
                          <option key={id} value={id}>
                            {label(c, id)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="全部匹配介质物品">
                      {otherItems.map((id) => (
                        <option key={id} value={id}>
                          {label(c, id)}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    aria-label={`端口速度 ${port.portKey}`}
                    className="min-w-0 flex-1"
                    type="range"
                    min={0}
                    max={480}
                    value={currentRate}
                    onChange={(ev) => updatePort({ ratePerMin: Math.max(0, Math.min(480, Math.round(+ev.target.value))) })}
                  />
                  <input
                    aria-label={`端口速率数值 ${port.portKey}`}
                    className="w-16 rounded border border-slate-600/80 bg-slate-950/70 px-1.5 py-0.5 text-right text-slate-100"
                    type="number"
                    min={0}
                    max={480}
                    value={currentRate}
                    onChange={(ev) =>
                      updatePort({ ratePerMin: Math.max(0, Math.min(480, Math.round(Number(ev.target.value) || 0))) })
                    }
                  />
                  <span className="shrink-0 text-slate-400">/分</span>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
