import { X, MapPin } from 'lucide-react'
import { useState } from 'react'
import { MaterialIcon } from './MaterialTrend'
import { label } from '../catalog'
import type { PageProps } from './types'

const fmt = (n: number) => +n.toFixed(2)
export function ObjectDetail(p: PageProps) {
  const { c, s, doc, win, selected, select, locate, windowed } = p
  const [limit, setLimit] = useState(16)
  if (!selected) return null
  const {kind, id} = selected
  const name = (k: string) => label(c,doc.entities[k]?.definitionId) + ' · ' + k
  const machine = s.machines[id]
  const ticks = windowed ? win.machineTicks?.[id] : machine
  const seg = win.segments.find(x => x.id === id)
  const item = (k: string,n: number) => <button key={k} onClick={() => select({kind:'item',id:k})}>{label(c,k)} × {fmt(n)}</button>
  const node = (k: string,n?: number) => <button key={k} onClick={() => select({kind:'machine',id:k})}>{name(k)}{n !== undefined && ' × '+fmt(n)}</button>
  const pos = (k:string) => doc.entities[k] && <button className="active" onClick={() => locate(k)}><MapPin/> 定位画布</button>
  const more = <button onClick={() => setLimit(limit+32)}>更多对象</button>
  return <div className="aw-detail aw-stack" aria-label="分析对象详情">
    <div className="aw-row" style={{justifyContent:'space-between'}}>
      <strong>{{item:'物料',machine:'设备',segment:'物流区段'}[kind]}详情</strong>
      <button title="关闭详情" onClick={() => select(null)}><X/></button>
    </div>
    {kind === 'item' && <>
      <div className="aw-row"><MaterialIcon c={c} id={id}/><strong>{label(c,id)}</strong></div>
      <span className="aw-muted">{id}</span>
      <div>区间生产 {fmt(win.produced[id] ?? 0)} · 消耗 {fmt(win.consumed[id] ?? 0)}</div>
      <div>净产 {fmt(win.netPerMin[id] ?? 0)} / 分</div>
      <button className="active" onClick={() => p.investigate({itemId:id,tab:'flow'})}>追踪物料流向</button>
      <button onClick={() => p.investigate({itemId:id,tab:'loss'})}>查看产能损失</button>
      <button onClick={() => p.investigate({itemId:id,tab:'compare'})}>副本复算</button>
      {win.warehouseForecast[id] && <div>仓库 · {win.warehouseForecast[id].text}</div>}
      {(['produced','consumed'] as const).map(key => {
        const list = Object.entries(s.machines).filter(([,m]) => m[key][id]).sort((a,b) => b[1][key][id]-a[1][key][id])
        return <div key={key} className="aw-stack"><strong>全程{key === 'produced' ? '来源' : '去向'} · {list.length} 台</strong>
          {list.slice(0,limit).map(([k,m]) => node(k,m[key][id]))}
          {list.length>limit && more}</div>
      })}
    </>}
    {kind === 'machine' && <>
      <strong>{name(id)}</strong>
      {pos(id)}
      {ticks && <div className="aw-card">区间加工 {fmt(100*ticks.active/(win.endTick-win.startTick))}%<br/>
        缺料 {fmt(ticks.starved/s.rate)} s · 堵塞 {fmt(ticks.blocked/s.rate)} s<br/>断电 {fmt(ticks.power/s.rate)} s</div>}
      {machine && <>
        {(['produced','consumed'] as const).map(key => Object.keys(machine[key]).length > 0 && <div className="aw-stack" key={key}>
          <strong>全程{key==='produced'?'产出':'消耗'}</strong>
          {Object.entries(machine[key]).map(([k,n]) => item(k,n))}
        </div>)}
        {Object.entries(machine.faults).map(([k,f]) => <button key={k} onClick={() => locate(id,f.tick,{rootId:id,nodeIds:f.path,tick:f.tick})}>
          首次{{blocked:'堵塞',starved:'缺料',power:'断电'}[k]} · 第 {f.tick} 拍</button>)}
      </>}
      {win.segments.filter(x => x.cells.includes(id)).map(x => <button key={x.id} onClick={() => select({kind:'segment',id:x.id})}>查看所属区段</button>)}
    </>}
    {kind === 'segment' && seg && <>
      <strong>{seg.pipe?'管道':'传送带'} · {seg.cells.length} 格</strong>
      <span>{id}</span>
      <div>额定 {fmt(seg.capacityPerMin)} 每分<br/>平均负载 {seg.avgLoadPct}%<br/>峰值负载 {seg.peakLoadPct}%</div>
      {!!seg.stallTicks && <div>疑似受阻 · {seg.bottleneckCellId} · {fmt(seg.stallTicks/s.rate)} s</div>}
      {pos(seg.stallTicks ? seg.bottleneckCellId : seg.cells[0])}
      <strong>沿线设备</strong>
      {seg.cells.slice(0,limit).map(k => node(k))}
      {seg.cells.length>limit && more}
    </>}
  </div>
}
