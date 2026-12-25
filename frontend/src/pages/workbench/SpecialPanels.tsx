import type { Blueprint, Catalog, Entity, Frame } from '../../api/model'
import { darkLink, hasPanel, worldRange } from './special'
import { owner } from '../../apis/simulation/analysis'
import { label } from './catalog'
import { ports } from './geometry'
import { slotName } from './capabilities'

type Props = {
  c: Catalog
  e: Entity
  es: Entity[]
  links: Blueprint['slotLinks']
  setLinks: (l: Blueprint['slotLinks']) => void
  locate: (id: string) => void
  patch: (delta: Record<string, unknown>) => void
}
export function SpecialConfig({ c, e, es, links, setLinks, locate, patch }: Props) {
  const d = c.defs[e.definitionId],
    cfg = e.config
  const manual = cfg.waterPurifierOutputMode === 'manual-rate'
  const pipe = hasPanel(d, 'dark-pipe-link')
  const receiver = d.storageSlotGroups.some((g) => g.id === 'transport_input')
  const roots =
    pipe && receiver
      ? es.filter(
          (t) =>
            hasPanel(c.defs[t.definitionId], 'dark-pipe-link') &&
            c.defs[t.definitionId].storageSlotGroups.some((g) => g.id === 'loader_buffer'),
        )
      : []
  const matches = links.filter(
    (l) =>
      l.source.storageSlotGroupId === 'transport_input' &&
      l.target.storageSlotGroupId === 'loader_buffer' &&
      (receiver ? l.source.entityId : l.target.entityId) === e.id,
  )
  return (
    <>
      {pipe && (
        <section>
          <h3>暗管关联</h3>
          {receiver ? (
            <label>
              连接入口
              <select
                aria-label="暗管入口"
                value={matches[0]?.target.entityId ?? ''}
                onChange={(ev) =>
                  setLinks(
                    darkLink(
                      c,
                      links,
                      e,
                      roots.find((t) => t.id === ev.target.value),
                    ),
                  )
                }
              >
                <option value="">未连接</option>
                {roots.map((t) => (
                  <option key={t.id} value={t.id}>
                    {label(c, t.definitionId)} ({t.position.x}, {t.position.y}) · {t.id}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>在暗管出口指定此入口 · 已关联 {matches.length} 个出口</p>
          )}
          {matches.map((l) => {
            const id = receiver ? l.target.entityId : l.source.entityId
            return (
              <button className="listEntry" key={id} onClick={() => locate(id)}>
                定位 · {id}
              </button>
            )
          })}
        </section>
      )}
      {hasPanel(d, 'water-purifier-node') && (
        <section>
          <h3>净水副产物</h3>
          <p>三路接收污水，经汇集槽处理。</p>
          <select
            aria-label="净水输出方式"
            value={manual ? 'manual-rate' : 'input-derived'}
            onChange={(ev) => patch({ waterPurifierOutputMode: ev.target.value })}
          >
            <option value="input-derived">按实际进水</option>
            <option value="manual-rate">手动输出</option>
          </select>
          {manual && (
            <label>
              每分钟输出
              <input
                type="number"
                min={0}
                step="any"
                value={Number(cfg.waterPurifierManualOutputPerMinute ?? 0)}
                onChange={(ev) =>
                  patch({ waterPurifierManualOutputPerMinute: Math.max(0, +ev.target.value) })
                }
              />
            </label>
          )}
        </section>
      )}
      {hasPanel(d, 'regional-rebuilding-depot') && <p>区域重建仓库 · 在端口与优先级中分别设置各入口。</p>}
      {hasPanel(d, 'metered-consumption') && <p>计量消耗 · 由消耗槽向内部通道供料。</p>}
      {hasPanel(d, 'device-state') && <p>生长阶段由环境和灌溉推进。运行后查看阶段与邻接增益。</p>}
      {d.ranges.length > 0 && (
        <details>
          <summary>作用范围 · {e.rotation}°</summary>
          {d.ranges.map((t, i) => {
            const r = worldRange(d, e, t)
            return (
              <p key={i}>
                {t.interactionKind === 'power'
                  ? '供电'
                  : t.interactionKind === 'irrigation'
                    ? '灌溉'
                    : String(t.id ?? '环境')}{' '}
                · ({r.x}, {r.y}) · {r.width} × {r.height}
              </p>
            )
          })}
        </details>
      )}
    </>
  )
}

const phases: Record<string, string> = {
  seedling: '育苗',
  watering: '待灌溉',
  growing: '生长',
  harvest: '收获',
}
export function SpecialRuntime({
  c,
  e,
  frame,
  priority,
}: {
  c: Catalog
  e: Entity
  frame: Frame
  priority?: Record<string, number>
}) {
  const d = c.defs[e.definitionId],
    snap = frame.devices[e.id]
  const state = snap.deviceState,
    crop = snap.cultivation
  const meter = new Set(
    d.recipeChannels
      .filter((ch) => ch.type === 'consumption-channel')
      .flatMap((ch) => ch.ingredientStorageGroupIds ?? []),
  )
  const moves = frame.transfers.filter(
    (m) => owner(m.sourceSlotId) === e.id || owner(m.targetSlotId) === e.id,
  )
  const counters = Object.entries(snap.admissionCounters ?? {})
  const ps = ports(c, e)
  return (
    <>
      {!state && hasPanel(d, 'device-state') && <p>生长阶段 · 等待启动</p>}
      {state && (
        <section>
          <h3>生长阶段 · {phases[state.stateId.split('-')[0]] ?? state.stateId}</h3>
          <p>
            {state.stateId} · 自 {state.enteredAtSeconds} s
          </p>
          {state.endsAtSeconds != null && (
            <p>剩余 {Math.max(0, state.endsAtSeconds - frame.elapsedSimulationSeconds)} s</p>
          )}
          {crop && (
            <>
              <p>
                有效邻地 {crop.effectiveNeighborCount} / {crop.adjacentPlotCount} · 增益{' '}
                {+(crop.yieldBonusRatio * 100).toFixed(2)}%
              </p>
              <p>
                邻接累计 {crop.neighborProgressSeconds} s · {crop.isNeighborProgressing ? '推进中' : '未推进'}
              </p>
            </>
          )}
        </section>
      )}
      {hasPanel(d, 'metered-consumption') && (
        <section>
          <h3>运行消耗</h3>
          {snap.slotItems
            .filter((s) => meter.has(s.storageGroupId))
            .map((s) => (
              <p key={s.slotId}>
                {label(c, s.itemType)} · {s.count} × 6 = {s.count * 6}
              </p>
            ))}
        </section>
      )}
      {hasPanel(d, 'regional-rebuilding-depot') && (
        <section>
          <h3>重建仓库 · 共享库存</h3>
          {snap.slotItems.map((s) => (
            <p key={s.slotId}>
              {label(c, s.itemType ?? s.slotId)} × {s.count}
            </p>
          ))}
        </section>
      )}
      {counters.length > 0 && (
        <section>
          <h3>准入与限流</h3>
          {counters.map(([key, t]) => (
            <div key={key} className="blockrow">
              <b>
                {t.portId} · {t.itemType ? label(c, t.itemType) : '全部物品'}
              </b>
              <p>
                累计 {t.count} / {t.limit ?? '不限'}
              </p>
              <p>
                限速窗口 {t.rateWindowCount} / {t.perMinuteLimit ?? '不限'} · 近一分钟 {t.oneMinuteCount}
              </p>
            </div>
          ))}
        </section>
      )}
      {!d.tags.includes('Producer') &&
        hasPanel(d, 'dark-pipe-link') &&
        Object.entries(snap.channelRecipes).map(([id, ch]) => (
          <p key={id}>
            暗管输送 · {id} ·{' '}
            {ch?.state === 'waiting-output' ? '输出受阻' : ch?.isProgressing ? '运行中' : '空闲'}
          </p>
        ))}
      {ps.length > 0 && (
        <section>
          <h3>本拍运输 · {moves.length}</h3>
          {moves.map((m, i) => (
            <div key={i} className="break-all">
              {label(c, m.itemType)} × {m.amount} · {owner(m.sourceSlotId)} → {owner(m.targetSlotId)}
            </div>
          ))}
          <details>
            <summary>生效优先级 · 第 {frame.tickNumber} 拍</summary>
            {ps.map((p) => {
              const key = p.group.id + ':' + p.port.id
              const actual = moves.filter((m) =>
                m.edgeId?.includes('device:' + e.id + '/port:' + p.group.id + '.' + p.port.id + '.'),
              )
              return (
                <div key={key} className="blockrow">
                  <b>
                    {'↑→↓←'[p.dir]} {p.input ? '入' : '出'} · {p.port.id} · 组 {priority?.[key] ?? '—'}
                  </b>
                  <p>
                    {p.stores.map(slotName).join('、')} ·{' '}
                    {actual.length
                      ? actual.map((t) => label(c, t.itemType) + ' × ' + t.amount).join('、')
                      : '无运输'}
                  </p>
                </div>
              )
            })}
          </details>
        </section>
      )}
    </>
  )
}
