import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Boxes, ChartColumn, CircuitBoard, Gauge } from 'lucide-react'
import type { Blueprint, Catalog } from '../../../api/model'
import { theoreticalTotals } from '../../../apis/simulation/analysis'
import { label } from '../catalog'
import type { Run } from '../useDebugStack'
import { MaterialIcon, fmt, signed, tone } from './MaterialTrend'
import './workspace.css'

type Props = {
  c: Catalog; doc: Blueprint; run: Run; seconds: number
  close: () => void; start: () => void; stop: () => void; report: () => void
  locate: (id: string) => void
}

export function AnalysisPreview({c,doc,run,seconds,close,start,stop,report,locate}: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [devices,setDevices] = useState(false)
  const [query,setQuery] = useState('')
  useLayoutEffect(()=>{
    const el = ref.current!
    const resize = () => el.style.setProperty('--aw-scale',String(Math.min(innerWidth/1920,innerHeight/980)))
    resize()
    window.addEventListener('resize',resize)
    el.showModal()
    return ()=>{el.close(); window.removeEventListener('resize',resize)}
  },[])
  const stats = useMemo(()=>{
    const counts = new Map<string,number>()
    let power=0, producers=0
    for(const id of doc.entityOrder){
      const k=doc.entities[id].definitionId
      const d=c.defs[k]
      counts.set(k,(counts.get(k)??0)+1)
      power+=d?.powerDemand??0
      if(d?.tags.includes('Producer')) producers++
    }
    return {...theoreticalTotals(c,doc), counts:[...counts].sort((a,b)=>b[1]-a[1]), power,producers}
  },[c,doc])
  const busy=run.kind==='busy'
  const result=busy ? run.result : undefined
  const s=result?.summary
  const ids=[...new Set([...Object.keys(stats.producedPerMin),...Object.keys(stats.consumedPerMin),...Object.keys(s?.produced??{}),...Object.keys(s?.consumed??{})])]
  const matches=(k:string)=> (label(c,k)+' '+k).toLowerCase().includes(query.trim().toLowerCase())
  return <dialog ref={ref} role="dialog" aria-modal="true" aria-label="分析工作台" className="aw"
    onCancel={e=>{e.preventDefault();close()}} onKeyDown={e=>{if(e.key==='F10'){e.preventDefault();e.stopPropagation();if(!e.repeat)close()}}}>
    <div className="aw-shell">
      <div className="aw-top aw-row">
        <strong><Boxes/> 分析工作台</strong><span className="aw-project">{doc.name}</span>
        <button onClick={report}>产线概览</button>
        <button onClick={close}>返回画布 · F10</button>
      </div>
      <div className="aw-nav aw-stack">
        <button className={!devices?'active':''} onClick={()=>{setDevices(false);setQuery('')}}><ChartColumn/>物料平衡</button>
        <button className={devices?'active':''} onClick={()=>{setDevices(true);setQuery('')}}><CircuitBoard/>设备组成</button>
      </div>
      <div className="aw-main">
        <div className="aw-row aw-tools">
          <strong>{busy?'实时统计':'运行前分析'}</strong>
          <span>生产设备 {stats.producers} 台</span>
          <span>额定需求 {fmt(stats.power)} kW</span>
          <input type="search" placeholder={devices?'搜索设备':'搜索物料'} aria-label="筛选统计" value={query} onChange={e=>setQuery(e.target.value)}/>
        </div>
        <div className="aw-body aw-stack">
          {run.kind==='error' && <div role="alert" className="aw-neg">{run.issues.join(' · ')}</div>}
          {devices ? stats.counts.filter(([k])=>matches(k)).map(([k,n])=>
            <details className="aw-card" key={k}><summary className="cursor-pointer">{label(c,k)}　× {n}　·　{fmt((c.defs[k]?.powerDemand??0)*n)} kW</summary>
              <div className="aw-row mt-4">{doc.entityOrder.filter(id=>doc.entities[id].definitionId===k).map(id=>
                <button key={id} onClick={()=>locate(id)}>{id}</button>)}</div>
            </details>) : <>
            <div className="aw-muted">理论值按指定配方和矿点计算，未指定的自动配方不计入。{busy && (s?'累计产耗统计至第 '+s.ticks+' 拍。':'正在等待首帧。')}</div>
            {ids.length ? <table className="aw-table">
              <thead><tr><th>物料</th><th>理论产出 / 分</th><th>理论消耗 / 分</th><th>理论净值 / 分</th>{busy&&<><th>累计产出</th><th>累计消耗</th></>}</tr></thead>
              <tbody>{ids.filter(matches).map(k=>{
                const a=stats.producedPerMin[k]??0,b=stats.consumedPerMin[k]??0
                return <tr key={k}><td><div className="aw-row"><MaterialIcon c={c} id={k}/>{label(c,k)}</div></td>
                  <td>{fmt(a)}</td><td>{fmt(b)}</td><td className={tone(a-b)}>{signed(a-b)}</td>
                  {busy&&<><td>{s?s.produced[k]??0:'—'}</td><td>{s?s.consumed[k]??0:'—'}</td></>}
                </tr>
              })}</tbody>
            </table> : <div className="aw-card">暂无可统计的物料。可查看设备组成，或运行仿真获取实际产耗。</div>}
          </>}
        </div>
      </div>
      <div className="aw-top aw-row"><Gauge/>
        {busy ? <>
          <span>已计算 {result?.latest?.tickNumber??0} 拍 · 运输 {result?.transfers??0} 次</span>
          <progress className="flex-1" max={run.seconds} value={result?.latest?.elapsedSimulationSeconds??0}/>
          <button onClick={stop}>停止仿真</button>
        </> : <>
          <span className="flex-1">运行完成后自动进入七页分析，查看时间轴、物流和诊断。</span>
          <button className="active" disabled={!doc.entityOrder.length} onClick={start}>运行仿真 · {seconds} 秒</button>
        </>}
      </div>
    </div>
  </dialog>
}
