import { useMemo, useState } from 'react'
import { MapPin } from 'lucide-react'
import { deviceTag } from '../advisor'
import { label } from '../catalog'
import type { PageProps } from './types'
import {
  ChartCursor, TimeScale, PageTurn, pageSlice, visibleBuckets, tickAt, fmt,
  spanOf, fraction, stateColors, faultKinds, faultNames, at,
} from './DeviceMetrics'

const stateKeys = ['active', ...faultKinds] as const
const names = { active: '加工', ...faultNames }
const ordering = {
  active: '运行率最低优先',
  blocked: '堵塞最长优先',
  starved: '缺料最长优先',
  power: '断电最长优先',
}
type Metric = keyof typeof names
type Bins = ReturnType<typeof visibleBuckets>

// A multi-channel machine may still be processing while another channel waits.
// Keep independent heights for processing (top) and fault fractions (bottom).
function historyPaths(bins: Bins, id: string, win: PageProps['win']) {
  const paths = { active: '', blocked: '', starved: '', power: '', missing: '' }
  for (const { b, start, end } of bins) {
    const x = fraction(start, win) * 1000
    const width = (end - start) / spanOf(win) * 1000
    const row = b.machineTicks?.[id]
    if (!row) {
      paths.missing += `M${x} 0h${width}v100H${x}Z`
      continue
    }
    const duration = Math.max(1, b.endTick - b.startTick + 1)
    let faultBase = 100
    for (const kind of stateKeys) {
      if (!row[kind]) continue
      const height = (kind === 'active' ? 61 : 34) * row[kind] / duration
      const base = kind === 'active' ? 61 : faultBase
      paths[kind] += `M${x} ${base}h${width}v-${height}H${x}Z`
      if (kind !== 'active') faultBase -= height
    }
  }
  return paths
}

function HistoryStrip({ bins, id, win }: { bins: Bins; id: string; win: PageProps['win'] }) {
  const paths = useMemo(() => historyPaths(bins, id, win), [bins, win, id])
  if (!bins.some(({ b }) => b.machineTicks?.[id])) return <span className="aw-muted">无分时记录</span>
  return (
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
      <path fill="#35434f" d="M0 0H1000V61H0Z M0 66H1000V100H0Z" />
      {stateKeys.map((key) => <path key={key} fill={stateColors[key]} d={paths[key]} />)}
      <path fill="#101519" d={paths.missing} />
    </svg>
  )
}

export function MachinesPage(props: PageProps) {
  const { c, s, doc, win, windowed, tick, seek, locate, selected, select } = props
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState<Metric>('active')
  const [page, setPage] = useState(0)
  const [hover, setHover] = useState<{ id: string; tick: number }>()
  const bins = useMemo(() => visibleBuckets({ s, win }), [s, win])
  const list = useMemo(() => {
    const q = query.toLowerCase().trim()
    return Object.entries(s.machines).flatMap(([id, machine]) => {
      const e = doc.entities[id]
      if (!machine.producer || !e || !(deviceTag(c, doc.entities, id) + ' ' + id).toLowerCase().includes(q)) return []
      const data = windowed ? win.machineTicks?.[id] : machine
      return [{ id, data, name: label(c, e.definitionId), position: e.position }]
    }).sort((a, b) => {
      if (!a.data || !b.data) return Number(!!b.data) - Number(!!a.data)
      return (order === 'active' ? 1 : -1) * (a.data[order] - b.data[order])
    })
  }, [query, order, s, doc, win, c, windowed])
  const slice = pageSlice(list, page)
  const point = hover && bins.find(({ start, end }) => hover.tick > start && hover.tick <= end)
  const sample = hover && point?.b.machineTicks?.[hover.id]
  return (
    <div className="ad-view aw-stack">
      <div className="aw-row">
        <b>生产设备 · {list.length} 台</b>
        <input type="search" aria-label="筛选生产设备" placeholder="名称、坐标或 ID" value={query}
          onChange={(e) => { setPage(0); setQuery(e.target.value) }} />
        <select aria-label="设备排序" value={order} onChange={(e) => { setPage(0); setOrder(e.target.value as Metric) }}>
          {stateKeys.map((key) => <option key={key} value={key}>{ordering[key]}</option>)}
        </select>
        <PageTurn {...slice} change={setPage} />
      </div>
      <div className="aw-card aw-stack">
        <div className="aw-row">
          <b>设备状态时间图</b>
          {stateKeys.map((k) => (
            <span key={k} className="ad-key"><span style={{ background: stateColors[k] }} />{names[k]}</span>
          ))}
        </div>
        <div className="aw-muted" aria-live="off">
          {hover && point && sample
            ? <>{at(point.start / s.rate)} – {at(point.end / s.rate)} · {stateKeys.map((k) => names[k] + ' ' + fmt(sample[k] / s.rate) + 's').join(' · ')}</>
            : <>上轨为加工占比，下轨为异常占比。点击轨道跳转到对应拍。</>}
        </div>
        <div className="overflow-x-auto">
          <div className="ad-machine-grid">
            <div className="ad-machine-row aw-muted">
              <span>设备 / 坐标</span><span>{order === 'active' ? '运行率' : names[order]}</span>
              <TimeScale win={win} rate={s.rate} /><span>定位</span>
            </div>
            {slice.values.map(({ id, data, name, position }) => (
              <div className="ad-machine-row" key={id}>
                <button className="ad-name" aria-pressed={selected?.kind === 'machine' && selected.id === id}
                  title={name + ' · ' + id} onClick={() => select({ kind: 'machine', id })}>
                  <span className="truncate">{name}</span>
                  <span className="aw-muted">{position.x}, {position.y}</span>
                </button>
                <b style={{ color: stateColors[order] }}>
                  {data ? order === 'active' ? fmt(100 * data.active / spanOf(win), 1) + '%' : fmt(data[order] / s.rate) + 's' : '—'}
                </b>
                <button className="ad-plot" aria-label={name + ' · ' + id + ' 状态时间图'}
                  onMouseMove={(e) => setHover({ id, tick: tickAt(e, win) })} onMouseLeave={() => setHover(undefined)}
                  onClick={(e) => seek(tickAt(e, win))}>
                  <HistoryStrip bins={bins} id={id} win={win} />
                  <ChartCursor win={win} tick={hover?.tick ?? tick} />
                </button>
                <button title={'定位 ' + name + ' · ' + id} onClick={() => locate(id, tick)}><MapPin /></button>
              </div>
            ))}
          </div>
          {!slice.values.length && <div className="ad-empty">{query ? '没有匹配的设备' : '当前蓝图没有生产设备'}</div>}
        </div>
        <div className="aw-muted">多通道设备可同时加工和等待。{windowed && '跨越区间边界的统计段按时长折算。'}</div>
      </div>
    </div>
  )
}
