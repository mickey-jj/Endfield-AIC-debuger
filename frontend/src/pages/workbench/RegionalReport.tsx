import { useState } from 'react'
import type { Catalog } from '../../api/model'
import type { SimulateWorkspaceMessage, Workspace } from '../../apis/workspace/messages'
import { label } from './catalog'
type Result = Awaited<ReturnType<SimulateWorkspaceMessage['send']>>
export function RegionalReport({ c, ws, workspace }: { c: Catalog; ws: Result; workspace: Workspace }) {
  const [tab, go] = useState(0),
    [focus, set] = useState(''),
    [cursor, seek] = useState(0),
    [base, choose] = useState(0),
    [moment, jump] = useState(0)
  const stock = workspace.sharedWarehouse.stock
  const items = [
    ...new Set([
      ...Object.keys(stock),
      ...Object.keys(ws.finalWarehouse.stock),
      ...Object.keys(ws.globalNetPerMin),
    ]),
  ]
  const item = focus || items[0]
  const samples = ws.warehouseTimeline,
    current = samples[cursor]
  const counts = samples.map((s) => s.stock[item] ?? 0),
    max = Math.max(0, ...counts),
    low = Math.min(max - 1, ...counts),
    end = samples.at(-1)?.atMs || 1
  const path = counts
    .map((n, i) => (1000 * samples[i].atMs) / end + ',' + (170 - (160 * (n - low)) / (max - low)))
    .join(' ')
  const timeline = ws.bases[base]?.trace?.samples ?? [],
    active = timeline[moment]
  return (
    <section className="regional">
      <div className="row justify-between">
        <b>
          总负载 {ws.totalPowerLoadKw} kW　瓶颈 {ws.bottleneckCount} 次
        </b>
        <small>每基地 {ws.seconds} 秒 · 按序结转</small>
      </div>
      <div className="row innerTabs">
        {['共享仓库', '产耗统计', '瓶颈定位', '基地回看'].map((name, i) => (
          <button key={name} className={tab === i ? 'on' : ''} onClick={() => go(i)}>
            {name}
          </button>
        ))}
      </div>
      {tab === 0 && (
        <>
          {current && (
            <>
              <div className="row">
                <select aria-label="库存曲线物品" value={item} onChange={(ev) => set(ev.target.value)}>
                  {items.map((id) => (
                    <option key={id} value={id}>
                      {label(c, id)}
                    </option>
                  ))}
                </select>
                累计 {current.atMs / 1000} s　库存 {current.stock[item] ?? 0}　峰值 {max}
              </div>
              <svg className="trend" viewBox="0 0 1000 180" preserveAspectRatio="none">
                <polyline points={path} stroke="#ffe43b" fill="none" strokeWidth={3} />
                <path d={'M' + (current.atMs * 1000) / end + ' 0v180'} stroke="#62deed" strokeWidth={2} />
              </svg>
              <input
                type="range"
                aria-label="共享仓时间"
                min={0}
                max={samples.length - 1}
                value={cursor}
                onChange={(e) => seek(+e.target.value)}
              />
            </>
          )}
          <div className="matrix">
            <b>物品</b>
            <b>期初</b>
            <b>期末</b>
            <b>净变化</b>
          </div>
          {items.map((k) => {
            const a = stock[k] ?? 0,
              b = ws.finalWarehouse.stock[k] ?? 0
            return (
              <div className="matrix" key={k}>
                <button onClick={() => set(k)}>{label(c, k)}</button>
                <span>{a}</span>
                <span>{b}</span>
                <span>{b - a}</span>
              </div>
            )
          })}
        </>
      )}
      {tab === 1 && (
        <>
          <p>各基地末段每分钟产耗合计。运行满 60 秒后查看稳定窗口。</p>
          <div className="matrix">
            <b>物品</b>
            <b>生产</b>
            <b>消耗</b>
            <b>净值</b>
          </div>
          {Object.entries(ws.globalNetPerMin).map(([k, n]) => (
            <div className="matrix" key={k}>
              <span>{label(c, k)}</span>
              <span>{ws.globalProducedPerMin[k] ?? 0}</span>
              <span>{ws.globalConsumedPerMin[k] ?? 0}</span>
              <span>{n}</span>
            </div>
          ))}
        </>
      )}
      {tab === 2 && (
        <>
          {ws.bottlenecksTruncated && <p>仅保留部分事件</p>}
          {!ws.bottlenecks.length && <p>未记录输出堵塞</p>}
          {ws.bottlenecks.map((f, i) => (
            <button
              key={i}
              className="libraryRow"
              onClick={() => {
                const n = ws.bases.findIndex((b) => b.baseId === f.baseId)
                const trace = ws.bases[n]?.trace?.samples ?? []
                choose(n)
                jump(
                  Math.max(
                    0,
                    trace.reduce((found, t, i) => (t.atMs <= f.atMs - n * ws.seconds * 1000 ? i : found), 0),
                  ),
                )
                go(3)
              }}
            >
              {f.baseName} · {f.deviceId} · {f.atMs / 1000}s　{f.details}
            </button>
          ))}
        </>
      )}
      {tab === 3 && (
        <>
          <select
            aria-label="回看基地"
            value={base}
            onChange={(ev) => {
              choose(+ev.target.value)
              jump(0)
            }}
          >
            {ws.bases.map((b, i) => (
              <option key={i} value={i}>
                {b.baseName}
              </option>
            ))}
          </select>
          {active ? (
            <>
              <div className="row">
                {active.atMs / 1000}s
                <input
                  aria-label="基地时间"
                  type="range"
                  min={0}
                  max={timeline.length - 1}
                  value={moment}
                  onChange={(e) => jump(+e.target.value)}
                />
              </div>
              <p>阻塞线路　{active.blockedLines.join('、') || '无'}</p>
              {Object.entries(active.statuses)
                .filter(([, v]) => v !== 'Idle')
                .map(([id, v]) => (
                  <div key={id}>
                    {id}　{v}
                  </div>
                ))}
            </>
          ) : (
            <p>该基地无采样</p>
          )}
        </>
      )}
    </section>
  )
}
