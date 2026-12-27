import { useMemo, useState } from 'react'
import { MapPin } from 'lucide-react'
import { label } from '../catalog'
import { PageTurn, faultKinds, faultNames, fmt, pageSlice, stateColors } from './DeviceMetrics'
import { lossByItem } from './loss'
import type { PageProps } from './types'

const quantity = (value: number) => fmt(value, 3)

export function LossPanel({ p, itemId }: { p: PageProps; itemId: string }) {
  const { c, doc, s, locate, select } = p
  const [page, setPage] = useState(0)
  const { total, sources, counted, measured } = useMemo(
    () => lossByItem(c, doc, s, itemId), [c, doc, s, itemId],
  )
  const slice = pageSlice(sources, page, 5)
  if (!sources.length) return <div className="aw-card aw-muted">没有该物料的产出或指定配方记录。</div>

  return <section className="aw-stack aw-card" aria-label="产能损失分析">
    <div className="aw-row">
      <strong>{label(c, itemId)} · 全程产能损失</strong>
      <span>实产 {fmt(measured)} 件</span>
      <span className="aw-muted">可折算 {counted} / {sources.length} 台</span>
      {p.windowed && <button onClick={() => p.range(0, s.ticks / s.rate)}>回到全程</button>}
      <PageTurn {...slice} change={setPage} />
    </div>
    {counted > 0 && <>
      <div className="aw-row">
        <b>可折算设备</b>
        <span>额定 {quantity(total.rated)}</span>
        <span className="aw-pos">实产 {quantity(total.actual)}</span>
        <span>差额 {quantity(total.rated - total.actual)} 件</span>
      </div>
      <div className="aw-row">
        {faultKinds.map(kind => <span key={kind} style={{ color: stateColors[kind] }}>
          {faultNames[kind]} {quantity(total[kind])} 件
        </span>)}
        <span>剩余差额 {quantity(total.residual)} 件</span>
      </div>
      <div className="aw-muted">按固定配方的额定速度乘以各类等待时长估算。剩余差额包含未完工周期等影响，可为负值。改造收益需复算确认。</div>
    </>}
    <div className="overflow-x-auto">
      <table className="aw-table">
        <thead><tr>
          <th>设备</th><th>实产</th><th>额定</th>
          {faultKinds.map(kind => <th key={kind}>{faultNames[kind]}</th>)}
          <th>{counted === sources.length ? '剩余差额' : '剩余差额或限制'}</th><th>定位</th>
        </tr></thead>
        <tbody>{slice.values.map(({ id, actual, estimate, reason }) => {
          const name = label(c, doc.entities[id].definitionId) + ' · ' + id
          const machine = s.machines[id]
          return <tr key={id}>
            <td><button title={name} onClick={() => select({kind:'machine', id})}>
              <span className="truncate" style={{maxWidth: '12em'}}>{name}</span>
            </button></td>
            <td>{fmt(actual)}</td>
            <td>{estimate ? quantity(estimate.rated) : '—'}</td>
            {faultKinds.map(kind => {
              const first = machine.faults[kind]
              const value = estimate ? quantity(estimate[kind]) : fmt(machine[kind] / s.rate) + ' s'
              return <td key={kind}>{first && machine[kind] > 0
                ? <button style={{color:stateColors[kind]}}
                    title={faultNames[kind] + ' ' + fmt(machine[kind] / s.rate) + ' 秒，定位第 ' + first.tick + ' 拍'}
                    onClick={() => locate(id, first.tick, { rootId:id, tick:first.tick, nodeIds:first.path })}>{value}</button>
                : value}</td>
            })}
            <td>{estimate ? quantity(estimate.residual) : reason}</td>
            <td><button title={'定位 ' + name} onClick={() => locate(id)}><MapPin/></button></td>
          </tr>
        })}</tbody>
      </table>
    </div>
    <div className="aw-muted">数量单位为件。{counted < sources.length && '无法折算的设备仅列实产与设备级异常秒数，不分摊到目标物料。'}点击带颜色的数值可回看首次异常。</div>
  </section>
}
