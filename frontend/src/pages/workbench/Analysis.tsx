import { useMemo, useState } from 'react'
import { forecast, type FaultKind, type RunSummary } from '../../apis/simulation/analysis'
import type { Catalog, Entity } from '../../api/model'
import { label } from './catalog'
import { diagnoseAdvice, formatMajorEvents } from './advisor'
const titles = { blocked: '堵塞', starved: '缺料', power: '断电' }
const fmt = (n: number) => Number(n.toFixed(2))
const list = (d: Record<string, number>, c: Catalog) =>
  Object.entries(d)
    .map(([id, n]) => label(c, id) + ' × ' + fmt(n))
    .join('、') || '无'
export function Analysis({
  summary: s,
  c,
  doc,
  locate,
}: {
  summary: RunSummary
  c: Catalog
  doc: Record<string, Entity>
  locate: (id: string, tick?: number) => void
}) {
  const [tab, choose] = useState('产能')
  const [filter, find] = useState('')
  const duration = s.ticks / s.rate
  const name = (id: string) => label(c, doc[id]?.definitionId) + ' · ' + id
  const records = useMemo(
    () =>
      Object.entries(s.machines).filter(
        ([id]) => doc[id] && name(id).toLowerCase().includes(filter.toLowerCase()),
      ),
    [s, filter, doc],
  )
  const producers = records.filter(([, m]) => m.producer)
  const faults = records
    .flatMap(([id, m]) =>
      (Object.keys(m.faults) as FaultKind[]).map((kind) => ({
        id,
        kind,
        amount: m[kind],
        ...m.faults[kind]!,
      })),
    )
    .sort((a, b) => a.tick - b.tick)
  const wires = records
    .filter(([, m]) => m.capacity)
    .sort((a, b) => b[1].transport / b[1].capacity! - a[1].transport / a[1].capacity!)
  const [limit, show] = useState(12)
  const items = Object.entries(s.warehouse).filter(([id]) => (label(c, id) + id).includes(filter))
  const advice = useMemo(() => diagnoseAdvice(c, doc, s), [c, doc, s])
  const events = useMemo(() => formatMajorEvents(c, doc, s), [c, doc, s])
  const rows =
    tab === '产能'
      ? producers
      : tab === '大事'
        ? events
        : tab === '故障'
          ? faults
          : tab === '物流'
            ? wires
            : items
  return (
    <section className="grid gap-3 py-3">
      <h3>全程分析 · {duration} s</h3>
      <p>累计供电需求 {Number(s.energy.toFixed(5))} kWh</p>
      {advice.slice(0, 2).map((a) => (
        <div key={a.id} className={'adviceCard ' + a.level}>
          <div className="row justify-between">
            <b>{a.title}</b>
            {a.entityId && (
              <button className="adviceJump" onClick={() => locate(a.entityId!, a.tick)}>
                定位
              </button>
            )}
          </div>
          <p>{a.cause}</p>
          <small className="adviceFix">建议：{a.fix}</small>
        </div>
      ))}
      <div className="analysisTabs">
        {['产能', '大事', '故障', '物流', '仓库预测'].map((t) => (
          <button
            key={t}
            className={tab === t ? 'activeTab' : ''}
            onClick={() => {
              choose(t)
              find('')
              show(12)
            }}
          >
            {t}
            {t === '大事' && events.length > 0 ? `·${events.length}` : ''}
          </button>
        ))}
      </div>
      {tab !== '大事' && (
        <input
          placeholder={tab === '仓库预测' ? '按物品筛选' : '设备名称或 ID'}
          type="search"
          value={filter}
          onChange={(e) => find(e.target.value)}
        />
      )}
      {!rows.length && <p>暂无记录</p>}
      {tab === '大事' && (
        <>
          <p>只记录爆仓、断供、首堵、断电与首产等重大事件。</p>
          {events.slice(0, limit).map((ev, i) => (
            <div className={'blockrow eventRow ' + ev.level} key={ev.tick + '-' + ev.badge + '-' + i}>
              <div className="row justify-between">
                <span className={'eventBadge ' + ev.level}>{ev.badge}</span>
                <b>{ev.seconds} s</b>
                {ev.entityId && (
                  <button className="adviceJump ml-auto" onClick={() => locate(ev.entityId!, ev.tick)}>
                    跳至现场
                  </button>
                )}
              </div>
              <strong>{ev.title}</strong>
              <p>{ev.detail}</p>
            </div>
          ))}
          {advice.length > 2 && (
            <>
              <h3>更多优化建议</h3>
              {advice.slice(2).map((a) => (
                <div key={a.id} className={'adviceCard ' + a.level}>
                  <div className="row justify-between">
                    <b>{a.title}</b>
                    {a.entityId && (
                      <button className="adviceJump" onClick={() => locate(a.entityId!, a.tick)}>
                        定位
                      </button>
                    )}
                  </div>
                  <p>{a.cause}</p>
                  <small className="adviceFix">建议：{a.fix}</small>
                </div>
              ))}
            </>
          )}
        </>
      )}
      {tab === '产能' &&
        producers.slice(0, limit).map(([id, m]) => {
          const e = doc[id]
          const configured = Object.values((e.config.channelRecipes ?? {}) as Record<string, string>)
          const recipeIds = new Set([...configured, ...Object.keys(m.recipes)])
          const recipes = c.recipeDefinitions.filter(
            (r) =>
              recipeIds.has(r.id) &&
              (r.ownerDeviceId ?? r.machineId) === e.definitionId &&
              r.outputs.length > 0,
          )
          return (
            <div className="blockrow" key={id}>
              <button onClick={() => locate(id)}>{name(id)}</button>
              <p>
                实际 / 分　
                {list(
                  Object.fromEntries(
                    Object.entries(m.produced).map(([i, n]) => [i, (60 * n) / (duration || 1)]),
                  ),
                  c,
                )}
              </p>
              {recipes.length ? (
                recipes.map((r) => (
                  <p key={r.id}>
                    配方理论 / 分　
                    {r.outputs
                      .map((o) => label(c, o.itemId) + ' × ' + fmt((60 * o.amount) / r.durationSeconds))
                      .join('、')}
                  </p>
                ))
              ) : (
                <p>尚无可核对配方</p>
              )}
              <p>
                利用率 {fmt((100 * m.active) / (s.ticks || 1))}% · 耗料 {list(m.consumed, c)}
              </p>
              <p>
                缺料 {m.starved / s.rate}s　堵塞 {m.blocked / s.rate}s　断电 {m.power / s.rate}s
              </p>
            </div>
          )
        })}
      {tab === '故障' && (
        <>
          <p>按首发拍排序。沿当拍连接排查，路径为关联线索。</p>
          {faults.slice(0, limit).map((f) => (
            <div className="blockrow" key={f.id + f.kind}>
              <button onClick={() => locate(f.id, f.tick)}>
                {titles[f.kind]} · 第 {f.tick} 拍 · {name(f.id)}
              </button>
              <p>累计 {f.amount / s.rate} 秒</p>
              {f.path.length > 1 && (
                <details>
                  <summary>
                    {f.kind === 'blocked' ? '下游' : '上游'} · {f.path.length - 1} 个节点
                  </summary>
                  {f.path.slice(1).map((k) => (
                    <button key={k} disabled={!doc[k]} onClick={() => locate(k, f.tick)}>
                      {name(k)}
                    </button>
                  ))}
                </details>
              )}
            </div>
          ))}
        </>
      )}
      {tab === '物流' && (
        <>
          <p>按实测出流量与额定输送能力之比排序。</p>
          {wires.slice(0, limit).map(([id, m]) => {
            const rate = (m.transport * 60) / (duration || 1),
              load = (100 * rate) / m.capacity!
            return (
              <div className="blockrow" key={id}>
                <button onClick={() => locate(id)}>{name(id)}</button>
                <p className={load >= 95 ? 'warn' : ''}>
                  {fmt(rate)} / {fmt(m.capacity!)} 每分 · {fmt(load)}% {load >= 95 ? '瓶颈候选' : ''}
                </p>
              </div>
            )
          })}
        </>
      )}
      {tab === '仓库预测' && (
        <>
          <p>按全程库存净变化外推，至少观察 60 秒。</p>
          {items.slice(0, limit).map(([id, w]) => {
            const pr = forecast(w, duration)
            return (
              <div className="blockrow" key={id}>
                {label(c, id)} × {w.count}
                <p>
                  {pr.net !== undefined ? '净 ' + fmt(pr.net) + ' / 分 · ' : ''}
                  {pr.text}
                </p>
              </div>
            )
          })}
        </>
      )}
      {rows.length > limit && <button onClick={() => show(limit + 24)}>显示更多 · 共 {rows.length}</button>}
      <h3>当前区间</h3>
    </section>
  )
}
