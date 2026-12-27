import { useMemo, useState } from 'react'
import { ArrowLeft, ChevronRight, Zap } from 'lucide-react'
import { deviceTag } from '../advisor'
import { label } from '../catalog'
import type { PageProps } from './types'
import {
  ChartCursor, TimeScale, PageTurn, pageSlice, visibleBuckets, tickAt,
  fraction, at, fmt, spanOf,
} from './DeviceMetrics'

function PowerTrace({ s, win, seek, tick }: PageProps) {
  const [hover, setHover] = useState<number>()
  const bins = useMemo(() => visibleBuckets({ s, win }), [s, win])
  if (!bins.length) return <div className="ad-empty">无分时功率记录</div>
  const peak = Math.max(...bins.map(({ b }) => b.powerKw), 0)
  const point = hover && bins.find(({ start, end }) => hover > start && hover <= end)
  const y = (kw: number) => 98 - kw / Math.max(1, peak) * 95
  const trace = 'M0 ' + y(bins[0].b.powerKw) +
    bins.map(({ b, end }) => ' V' + y(b.powerKw) + ' H' + 1000 * fraction(end, win)).join('')
  return (
    <div className="aw-card aw-stack">
      <div className="aw-row">
        <Zap /><b>通电设备额定功率 · kW</b>
        <span className="aw-muted">{point
          ? at(point.start / s.rate) + ' – ' + at(point.end / s.rate) + ' · ' + fmt(point.b.powerKw) + ' kW'
          : '每段取均值，点击曲线跳转'}</span>
      </div>
      <div className="ad-power-chart">
        <div className="aw-muted flex flex-col justify-between text-right"><span>{fmt(peak)}</span><span>0</span></div>
        <button className="ad-plot ad-power" aria-label="额定功率趋势"
          onMouseMove={(e) => setHover(tickAt(e, win))} onMouseLeave={() => setHover(undefined)}
          onClick={(e) => seek(tickAt(e, win))}>
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={trace + 'V100H0Z'} fill="#51dcf120" />
            <path d={trace} fill="none" stroke="#51dcf1" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          </svg>
          <ChartCursor win={win} tick={hover ?? tick} />
        </button>
        <div /><TimeScale win={win} rate={s.rate} />
      </div>
    </div>
  )
}

function consumptionRows({ s, doc, c, win, windowed }: Pick<PageProps, 's' | 'doc' | 'c' | 'win' | 'windowed'>) {
  const devices = Object.entries(s.machines).flatMap(([id, m]) => {
    const type = doc.entities[id]?.definitionId
    const demand = c.defs[type]?.powerDemand ?? 0
    if (demand <= 0) return []
    const outage = windowed ? win.machineTicks?.[id]?.power : m.power
    const energy = windowed
      ? outage == null ? undefined : demand * Math.max(0, spanOf(win) - outage) / s.rate / 3600
      : m.energy
    return [{ id, type, demand, outage, energy, count: 1, name: deviceTag(c, doc.entities, id) }]
  })
  const grouped = new Map<string, typeof devices[number]>()
  for (const d of devices) {
    const prev = grouped.get(d.type)
    if (!prev) grouped.set(d.type, { ...d, id: d.type, name: label(c, d.type) })
    else {
      prev.energy = d.energy != null && prev.energy != null ? d.energy + prev.energy : undefined
      prev.outage = d.outage != null && prev.outage != null ? d.outage + prev.outage : undefined
      prev.count++
      prev.demand += d.demand
    }
  }
  return { devices, types: [...grouped.values()] }
}

export function PowerPage(props: PageProps) {
  const { c, s, doc, win, windowed, select } = props
  const [type, setType] = useState('')
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState<'outage' | 'energy'>('energy')
  const { devices, types } = useMemo(() => consumptionRows({ s, doc, c, win, windowed }), [c, s, doc, win, windowed])
  const rows = (type ? devices.filter((d) => d.type === type) : [...types])
    .sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1))
  const slice = pageSlice(rows, page)
  const drill = (id: string) => { setType(id); setPage(0) }
  return (
    <div className="ad-view aw-stack">
      <div className="aw-card aw-row justify-between">
        <span>平均功率 <b className="text-cyan-300">{fmt(win.avgPowerKw)} kW</b></span>
        <span>累计能耗 <b>{fmt(win.energyKwh, 4)} kWh</b></span>
        <span>用电设备 <b>{devices.length} 台</b></span>
      </div>
      <PowerTrace {...props} />
      <div className="aw-card aw-stack">
        <div className="aw-row">
          {type
            ? <button onClick={() => drill('')}><ArrowLeft /> {label(c, type)} · {rows.length} 台</button>
            : <b>用电排行 · 按类型汇总</b>}
          <select aria-label="用电排序" value={sort} onChange={(e) => { setSort(e.target.value as typeof sort); setPage(0) }}>
            <option value="energy">累计能耗</option>
            <option value="outage">累计断电</option>
          </select>
          <PageTurn {...slice} change={setPage} />
        </div>
        {!rows.length ? <div className="ad-empty">当前蓝图无额定用电需求</div> : (
          <div className="overflow-x-auto">
            <table className="aw-table ad-power-table">
              <thead><tr><th>{type ? '设备 / 坐标' : '设备类型'}</th><th>额定 kW</th><th>能耗 kWh</th><th>能耗占比</th><th>断电台秒</th></tr></thead>
              <tbody>
                {slice.values.map(({ id, name, count, demand, energy, outage }) => {
                  const share = energy != null && win.energyKwh > 0 ? energy * 100 / win.energyKwh : undefined
                  return (
                    <tr key={id}>
                      <td><button title={id} onClick={() => type ? select({ kind: 'machine', id }) : drill(id)}>
                        {name}{!type && ' × ' + count}<ChevronRight />
                      </button></td>
                      <td>{fmt(demand)}</td><td>{energy != null ? fmt(energy, 4) : '—'}</td>
                      <td>
                        {share != null ? <div className="ad-share">{fmt(share, 1)}%<span style={{ width: Math.min(100, share) + '%' }} /></div> : '—'}
                      </td>
                      <td className={outage ? 'aw-neg' : ''}>{outage != null ? fmt(outage / s.rate) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="aw-muted">能耗按设备通电时长与额定功率计算。断电台秒为各设备断电秒数之和。{win.estimated && '区间边界按时长折算。'}</div>
      </div>
    </div>
  )
}
