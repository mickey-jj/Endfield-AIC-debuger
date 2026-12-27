import { useState, type PointerEvent } from 'react'
import { Boxes } from 'lucide-react'
import { icon, label } from '../catalog'
import { ChartCursor } from './DeviceMetrics'
import type { PageProps } from './types'
import './production.css'

const colors = ['#51dcf1', '#ffe43b', '#f59fc1']
export const fmt = (n: number) => Number(n.toFixed(2)).toLocaleString('zh-CN')
export const signed = (n: number) => (n > 0 ? '+' : '') + fmt(n)
export const tone = (n: number) => n > 0 ? 'aw-pos' : n < 0 ? 'aw-neg' : ''
export const perMinute = (n: number, duration: number) => duration > 0 ? n * 60 / duration : 0

export function MaterialIcon({ c, id }: { c: PageProps['c']; id: string }) {
  const [vessel, fill] = id.split('_filled_')
  const direct = icon(c, id, 'item-icons')
  const src = direct ?? icon(c, fill ? vessel : id.replace(/^(item_corp_.+)_2$/, '$1_1'), 'item-icons')
  if (!src) return <Boxes />
  const liquid = fill && !direct && icon(c, fill === 'water' ? 'item_liquid_water' : 'item_' + fill, 'item-icons')
  return <span className="mt-icon"><img alt="" src={src} />{liquid && <img alt="" src={liquid} />}</span>
}

export function ItemLink({ p, id }: { p: PageProps; id: string }) {
  return <button className="mt-item" title={id} onClick={() => p.select({ kind: 'item', id })}>
    <MaterialIcon c={p.c} id={id} />
    {label(p.c, id)}
  </button>
}

export function MaterialSearch({ query, setQuery, domain, setDomain }: {
  query: string; setQuery: (v: string) => void; domain: number; setDomain: (n: number) => void
}) {
  return <>
    <input type="search" aria-label="搜索物料" placeholder="物料名称或 ID" value={query}
      onChange={e => setQuery(e.target.value)} />
    <select aria-label="物料相态" value={domain} onChange={e => setDomain(Number(e.target.value))}>
      <option value={0}>所有相态</option><option value={1}>固体</option>
      <option value={2}>液体</option><option value={4}>气体</option>
    </select>
  </>
}

export function matches(p: PageProps, id: string, query: string, domain: number) {
  return (!domain || p.c.itemDomains[id] === domain) &&
    (label(p.c, id) + ' ' + id).toLowerCase().includes(query.trim().toLowerCase())
}

export function MaterialTrend({ p, ids, warehouse = false, compact = false }: {
  p: PageProps; ids: string[]; warehouse?: boolean; compact?: boolean
}) {
  const { s, win, c } = p
  const [hover, setHover] = useState<number | null>(null)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [hidden, setHidden] = useState<string[]>([])
  const span = win.endTick - win.startTick
  const buckets = s.buckets.filter(b => b.endTick > win.startTick && b.startTick <= win.endTick)
  if (!ids.length || !buckets.length || span <= 0) return (
    <div className="aw-muted mt-empty">{ids.length ? '此区间无时间序列' : '没有可绘制的物料'}</div>
  )
  const x = (tick: number) => (tick - win.startTick) / span
  const samples = buckets.map(b => Math.min(1, x(b.endTick)))
  const lines = ids.flatMap((id, i) => {
    const color = colors[i % colors.length]
    if (warehouse) {
      const forecast = win.warehouseForecast[id]
      return [{ color, id, name: label(c, id), dashed: false,
        values: [forecast.startCount, ...buckets.map((b, j) => j === buckets.length - 1
          ? forecast.endCount : b.warehouseStock[id] ?? 0)] }]
    }
    return (['produced', 'consumed'] as const).map((key) => ({
      color, id: id + key, dashed: key === 'consumed',
      name: label(c, id) + (key === 'produced' ? ' · 产' : ' · 耗'),
      values: buckets.map(b => perMinute(b[key][id] ?? 0, (b.endTick - b.startTick + 1) / s.rate)),
    }))
  })
  const visible = lines.filter(l => !hidden.includes(l.id))
  const max = Math.max(1, ...visible.flatMap(l => l.values))
  const tickAt = (r: number) => win.startTick + Math.round(r * span)
  const time = (r: number) => fmt(tickAt(r) / s.rate) + ' s'
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  }
  const idx = hover == null ? -1 : samples.findIndex(v => v >= hover)
  const sampleIndex = warehouse && idx >= 0 && hover !== null &&
    Math.abs((samples[idx - 1] ?? 0) - hover) < Math.abs(samples[idx] - hover) ? idx : idx + (warehouse ? 1 : 0)
  const at = warehouse ? samples[sampleIndex - 1] ?? 0 : samples[idx] ?? 0
  return <div className="mt-chart">
    <div className="mt-key">
      {!compact && ids.length === 1 && !warehouse && <strong>{label(c, ids[0])}</strong>}
      <span className="aw-muted">{warehouse ? '库存' : '每分'} · 拖选区间</span>
      {lines.map(l => <button key={l.id} aria-pressed={!hidden.includes(l.id)}
        onClick={() => setHidden(prev => prev.includes(l.id) ? prev.filter(k => k !== l.id) : [...prev, l.id])}>
        <i style={{ borderColor: l.color, borderTopStyle: l.dashed ? 'dashed' : 'solid' }} />
        {ids.length === 1 && !warehouse ? (l.dashed ? '消耗' : '生产') : l.name}
      </button>)}
    </div>
    <div className="mt-frame">
      <div className="mt-axis"><span>{fmt(max)}</span><span>0</span></div>
      <div className="mt-plot" onPointerMove={e => setHover(point(e))}
        onPointerDown={e => { if (e.button === 0) {
          e.currentTarget.setPointerCapture(e.pointerId)
          setAnchor(point(e))
        } }}
        onPointerLeave={() => setHover(null)}
        onPointerCancel={() => { setAnchor(null); setHover(null) }}
        onPointerUp={e => {
          setAnchor(null)
          setHover(null)
          if (anchor === null) return
          const end = point(e)
          if (Math.abs(end - anchor) * e.currentTarget.clientWidth < 8) return
          const a = tickAt(Math.min(anchor, end)), b = tickAt(Math.max(anchor, end))
          if (b > a) p.range(a / s.rate, b / s.rate)
        }}>
        <svg role="img" aria-label={warehouse ? '库存趋势' : '物料产耗趋势'} viewBox="0 0 1000 110" preserveAspectRatio="none">
          {visible.map(l => {
            const y = (v: number) => 106 - (v / max) * 102
            const d = 'M0 ' + y(l.values[0]) + samples.map((r, j) =>
              warehouse ? ' L' + r * 1000 + ' ' + y(l.values[j + 1])
                : ' V' + y(l.values[j]) + ' H' + r * 1000).join('')
            return <path key={l.id} d={d} stroke={l.color} fill="none" strokeWidth={3}
              vectorEffect="non-scaling-stroke" strokeDasharray={l.dashed ? '9 6' : undefined} />
          })}
        </svg>
        <ChartCursor tick={p.tick} win={win} />
        {hover !== null && <div className="mt-cursor" style={{ left: (warehouse ? at : hover) * 100 + '%' }} />}
        {hover !== null && idx >= 0 && anchor === null && !!visible.length &&
          <div className="mt-tip" style={hover < .5 ? { right: 0 } : { left: 0 }}>
            <strong>{warehouse ? time(at) : time(samples[idx - 1] ?? 0) + ' – ' + time(at)}</strong>
            {visible.map(l => <div key={l.id} style={{color: l.color}}>
              {l.name}　{fmt(l.values[sampleIndex])}
            </div>)}
          </div>}
        {anchor !== null && hover !== null && <div className="mt-band" style={{
          left: Math.min(anchor, hover) * 100 + '%', width: Math.abs(hover - anchor) * 100 + '%',
        }} />}
      </div>
      <div className="mt-times"><span>{time(0)}</span><span>{time(.5)}</span><span>{time(1)}</span></div>
    </div>
  </div>
}
