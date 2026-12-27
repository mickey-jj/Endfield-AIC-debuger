import { useMemo, useState } from 'react'
import { bounds, rect } from '../geometry'
import { label } from '../catalog'
import type { PageProps } from './types'

const modes = {avgLoadPct:'平均负载',peakLoadPct:'峰值负载',stallTicks:'疑似受阻',active:'加工',starved:'缺料',blocked:'堵塞',power:'断电'}
type Mode = keyof typeof modes
const heat = (v: number) => v >= 95 ? '#ff704c' : v >= 75 ? '#ffc242' : v >= 40 ? '#40d59f' : v > 0 ? '#4aa9d9' : '#50647b'

export function LogisticsPage({c, doc, win, s, windowed, selected, select, overlay}: PageProps) {
  const [type,setType] = useState('全部')
  const [mode,setMode] = useState<Mode>('avgLoadPct')
  const [limit,setLimit] = useState(20)
  const [query,setQuery] = useState('')
  const {es,box} = useMemo(() => {
    const es = Object.values(doc.entities)
    return {es,box:bounds(c,es)}
  },[c,doc])
  const span = win.endTick-win.startTick
  const wires = mode==='avgLoadPct'||mode==='peakLoadPct'||mode==='stallTicks'
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = wires ? win.segments.filter(seg => (type==='全部' || seg.pipe===(type==='管道')) && seg.cells.some(k=>k.toLowerCase().includes(q))).map(seg => ({
      id:seg.id,cells:seg.cells,title:(seg.pipe?'管道':'传送带')+' · '+seg.id, value:mode==='stallTicks' ? 100*(seg.stallTicks??0)/span : seg[mode],
      caption: +(seg.totalMoved*60/win.durationSeconds).toFixed(2)+' / '+ +seg.capacityPerMin.toFixed(2)+' 每分 · '+seg.cells.length+' 格',
    })) : Object.entries(windowed ? win.machineTicks??{} : s.machines)
      .filter(([id]) => doc.entities[id] && (mode==='power' ? c.defs[doc.entities[id].definitionId]?.powerDemand>0 : s.machines[id]?.producer))
      .map(([id,m]) => ({id,cells:[id],title:label(c,doc.entities[id].definitionId)+' · '+id,value:100*m[mode]/span,caption:+(m[mode]/s.rate).toFixed(2)+' s'}))
      .filter(x=>x.title.toLowerCase().includes(q))
    return list.sort((a,b)=>b.value-a.value)
  },[c,doc,mode,query,s,span,type,win,windowed,wires])
  const cells = new Map(rows.flatMap(x=>x.cells.map(id=>[id,x] as const)))
  const choose = (id:string) => select({kind:wires?'segment':'machine',id})
  return <div className="aw-stack">
    <div className="aw-row">
      <select aria-label="热力图指标" value={mode} onChange={e=>setMode(e.target.value as Mode)}>
        {Object.entries(modes).map(([key,title])=><option key={key} value={key}>{title}</option>)}
      </select>
      {wires && ['全部','传送带','管道'].map(k=><button key={k} className={type===k?'active':''} onClick={()=>setType(k)}>{k}</button>)}
      <input aria-label="搜索区段或设备" placeholder="搜索区段或设备" value={query} onChange={e=>setQuery(e.target.value)}/>
      <button disabled={!rows.length} onClick={()=>overlay(new Map([...cells].map(([k,x])=>[k,parseInt(heat(x.value).slice(1),16)])),modes[mode])}>叠加到编辑画布</button>
    </div>
    <div style={{display:'grid',gridTemplateColumns:'minmax(0, 1.6fr) minmax(0, 1fr)',gap:16}}>
      <div className="aw-card aw-stack">
        <div className="aw-row">{[0,1,40,75,95].map(n=><span key={n} style={{borderBottom:'8px solid '+heat(n)}}>{n===0?'0':n===1?'>0':'≥'+n}%</span>)}</div>
        <svg aria-label="空间负载图" style={{width:'100%',height:428,background:'#10171f'}} viewBox={[box.x-1,box.y-1,box.w+2,box.h+2].join(' ')}>
          {es.map(e=>{
            const r=rect(c,e), x=cells.get(e.id)
            return <rect key={e.id} x={r.x} y={r.y} width={r.w} height={r.h} rx={0.11}
              fill={x?heat(x.value):'#263340'} stroke={x && selected?.id===x.id?'#fff':'#10171f'} strokeWidth={0.09}
              style={{cursor:'pointer'}} onClick={()=>x?choose(x.id):select({kind:'machine',id:e.id})}>
              <title>{x?x.title+' · '+x.value.toFixed(1)+'%':label(c,e.definitionId)+' · '+e.id}</title></rect>
          })}
        </svg>
        <div className="aw-muted">{wires?'区段按入口流量计，峰值取最多 15 秒。超时停留仅作排查线索。':'颜色表示设备在所选时段内的状态占比。'}</div>
      </div>
      <div className="aw-card aw-stack" style={{maxHeight:670,overflow:'auto'}}>
        <strong>{modes[mode]}排行 · {rows.length}</strong>
        {!rows.length && <span className="aw-muted">没有匹配的数据</span>}
        {rows.slice(0,limit).map(x=><button key={x.id} style={{display:'block',textAlign:'left',borderLeft:'8px solid '+heat(x.value),overflowWrap:'anywhere'}} onClick={()=>choose(x.id)}>
          {x.title}<br/><span className="aw-muted">{x.caption}</span> · {+x.value.toFixed(1)}%
        </button>)}
        {rows.length>limit && <button onClick={()=>setLimit(limit+40)}>显示更多</button>}
      </div>
    </div>
  </div>
}
