import { useState } from 'react'
import { ArrowUpRight, CircuitBoard, Gauge, TriangleAlert, Zap } from 'lucide-react'
import { label } from '../catalog'
import { MaterialTrend, ItemLink, fmt, signed, tone } from './MaterialTrend'
import { faultKinds, faultNames, spanOf, stateColors } from './DeviceMetrics'
import type { PageProps } from './types'

export function OverviewPage(p: PageProps) {
  const { c, doc, s, win, go, selected } = p
  const [focus, setFocus] = useState('')
  const ids = [...new Set([...Object.keys(win.produced), ...Object.keys(win.consumed)])]
    .sort((a, b) => (win.produced[b] ?? 0) - (win.produced[a] ?? 0) || (win.consumed[b] ?? 0) - (win.consumed[a] ?? 0))
  const chosen = [focus, selected?.kind === 'item' ? selected.id : '', ids[0]].find(id => ids.includes(id))
  const machines = Object.entries(s.machines).filter(([, m]) => m.producer)
  const records = machines.flatMap(([id, m]) => {
    const row = p.windowed ? win.machineTicks?.[id] : m
    return row ? [{ id, ...row }] : []
  })
  const complete = records.length === machines.length
  const affected = records.filter(m => faultKinds.some(k => m[k] > 0)).length
  const states = (['active', ...faultKinds] as const).map(key => ({
    key, title: key === 'active' ? '加工' : faultNames[key],
    pct: 100 * records.reduce((total, m) => total + m[key], 0) / Math.max(1, records.length * spanOf(win)),
  }))
  const problems = faultKinds.flatMap(key => {
    const worst = records.reduce<(typeof records)[number] | undefined>((prev, r) =>
      r[key] > (prev?.[key] ?? 0) ? r : prev, undefined)
    return worst ? [{ key, id: worst.id, ticks: worst[key] }] : []
  }).sort((a, b) => b.ticks - a.ticks)
  const warning = Object.entries(win.warehouseForecast)
    .filter(([, w]) => w.etaSeconds !== undefined)
    .sort((a, b) => a[1].etaSeconds! - b[1].etaSeconds!)[0]
  const busiest = win.segments.reduce<(typeof win.segments)[number] | undefined>((prev, r) =>
    r.avgLoadPct > (prev?.avgLoadPct ?? 0) ? r : prev, undefined)

  return <div className="aw-stack mt-page">
    <div className="mt-kpis">
      {([
        [CircuitBoard, '生产设备', fmt(machines.length), '台', 'machines'],
        [Gauge, '平均运行率', complete && records.length ? fmt(states[0].pct) : '—', '%', 'machines'],
        [Zap, '平均功率', fmt(win.avgPowerKw), 'kW', 'power'],
        [TriangleAlert, '发生异常的生产设备', complete ? fmt(affected) : '—', '台', 'diagnostics'],
      ] as const).map(([Icon, title, value, unit, page]) => (
        <button key={title} className="aw-card" onClick={() => go(page)}>
          <span><Icon />{title}</span><strong>{value} <small>{unit}</small></strong>
        </button>
      ))}
    </div>
    <div className="mt-grid">
      <section className="aw-card">
        <div className="mt-heading">
          <button onClick={() => go('production', chosen ? { kind: 'item', id: chosen } : null)}>产耗趋势 <ArrowUpRight /></button>
          {chosen && <select aria-label="关注物料" value={chosen} onChange={e => setFocus(e.target.value)}>
            {ids.map(id => <option key={id} value={id}>{label(c, id)}</option>)}
          </select>}
        </div>
        <MaterialTrend p={p} ids={chosen ? [chosen] : []} compact />
      </section>
      <section className="aw-card">
        <div className="mt-heading">
          <button onClick={() => go('machines')}>生产设备时间占比 <ArrowUpRight /></button>
        </div>
        {complete && records.length ? states.map(row => (
          <div key={row.key} className="mt-state">
            {row.title}
            <div><i style={{ width: Math.min(100, row.pct) + '%', background: stateColors[row.key] }} /></div>
            <span>{fmt(row.pct)}%</span>
          </div>
        )) : <div className="aw-muted">暂无生产设备状态记录</div>}
      </section>
      <section className="aw-card">
        <div className="mt-heading">
          <button onClick={() => go('production')}>主要物料收支 <ArrowUpRight /></button>
          <span className="aw-muted">净值 / 分</span>
        </div>
        {ids.slice(0, 5).map(id => <div className="mt-entry" key={id}>
          <ItemLink p={p} id={id} />
          <strong className={tone(win.netPerMin[id])}>{signed(win.netPerMin[id])}</strong>
        </div>)}
        {!ids.length && <div className="aw-muted">无物料产耗记录</div>}
      </section>
      <section className="aw-card">
        <div className="mt-heading">
          <button onClick={() => go('diagnostics')}>重点关注 <ArrowUpRight /></button>
        </div>
        {problems.map(({key, id, ticks}) => <button key={key} className="mt-entry" title={id}
          onClick={() => go('diagnostics', { kind: 'machine', id })}>
          <span>{label(c, doc.entities[id]?.definitionId)} · {id}</span>
          <strong style={{ color: stateColors[key] }}>{faultNames[key]} {fmt(ticks / s.rate)}s</strong>
        </button>)}
        {warning && <button className="mt-entry" onClick={() => go('storage', {kind:'item', id:warning[0]})}>
          <span>{label(c, warning[0])}</span><strong>{warning[1].text}</strong>
        </button>}
        {busiest && <button className="mt-entry" onClick={() => go('logistics', {kind:'segment', id:busiest.id})}>
          <span>最高平均物流负载</span><strong>{fmt(busiest.avgLoadPct)}%</strong>
        </button>}
        {!problems.length && !warning && !busiest && <div className="aw-muted">暂无异常或物流记录</div>}
      </section>
    </div>
  </div>
}
