import { useMemo, useState } from 'react'
import { ArrowRight, MapPin } from 'lucide-react'
import { materialTrace } from '../../../apis/simulation/materialTrace'
import { deviceTag } from '../advisor'
import { label } from '../catalog'
import { fmt, PageTurn, pageSlice } from './DeviceMetrics'
import { sourceIndex } from './DiagnosticsPage'
import { LossPanel } from './LossPanel'
import { MaterialIcon } from './MaterialTrend'
import { ScenarioPanel } from './ScenarioPanel'
import type { Investigation, PageProps } from './types'

const tabs = { flow:'实测流向', loss:'产能损失', compare:'副本复算' } as const
const directionNames = {upstream:'上游',downstream:'下游',both:'双向'}

function Flow({p,focus}: {p:PageProps;focus:Investigation}) {
  const {s,doc,c,investigate,locate} = p
  const {itemId,entityId,direction} = focus
  const [page,setPage] = useState(0)
  const {available,truncated,edges} = useMemo(
    ()=>materialTrace(s,itemId,entityId,direction,512),[s,itemId,entityId,direction])
  const slice = pageSlice(edges,page,6)
  const evidence = focus.evidence
  const incoming = direction === 'upstream'
  const direct = edges.filter(e => entityId && (incoming ? e.to : e.from) === entityId)
  const first = Math.min(...direct.map(e => e.firstTick))
  const last = Math.max(...direct.map(e => e.lastTick))
  const colors = new Map<string,number>()
  for (const e of edges) {
    colors.set(e.from,0x51dcf1)
    colors.set(e.to,0x51dcf1)
  }
  if (entityId) colors.set(entityId,0xffe43b)
  const name = (id:string) => deviceTag(c,doc.entities,id)
  function endpoint(id:string) {
    return <button className="min-w-0 truncate" title={name(id)+' · '+id}
      onClick={()=>investigate({itemId,tab:'flow',entityId:id})}>
      <span className="truncate">{name(id)}</span>
    </button>
  }
  if (!available) return <div className="aw-card">该回放未记录物料运输端点，请重新运行仿真。</div>
  return <>
    <div className="aw-row">
      {entityId ? <>
        <button title={entityId} onClick={()=>p.select({kind:'machine',id:entityId})}>{name(entityId)}</button>
        {(Object.keys(directionNames) as (keyof typeof directionNames)[]).map(k=>
          <button key={k} className={k===(direction??'both')?'active':''}
            onClick={()=>investigate({itemId,entityId,tab:'flow',direction:k==='both'?undefined:k})}>{directionNames[k]}</button>)}
        <button onClick={()=>investigate({itemId,tab:'flow'})}>全图</button>
      </> : <strong>全图 · {edges.length} 条运输记录{truncated && '（部分）'}</strong>}
      {!!edges.length && <button onClick={()=>p.overlay(colors,label(c,itemId)+' · 蓝色运输端点'+(entityId?' 黄为起点':''))}>在画布标出端点</button>}
      <PageTurn {...slice} change={setPage}/>
    </div>
    {evidence && entityId && <div className="aw-card aw-stack">
      <div className="aw-row">
        <button onClick={()=>locate(entityId,evidence.tick)}>第 {evidence.tick} 拍 · {evidence.role}</button>
        {direct.length>0 && <span>
          该设备{incoming?'收到':'送出'}此物料的首拍 {first}，末拍 {last}。
          {first>evidence.tick && !truncated && <strong className="aw-neg">首次{incoming?'到货':'转出'}晚于异常 {fmt((first-evidence.tick)/s.rate)} 秒。</strong>}
        </span>}
      </div>
      {!!evidence.slots.length && <div className="aw-muted break-all">首发槽位 · {evidence.slots.join('、')}</div>}
    </div>}
    {truncated && <div className="aw-neg">记录或查询已达上限，未列出的端点仍可能发生过运输。</div>}
    {!edges.length ? <div className="aw-card">本次记录中没有匹配的实际运输。物料可能尚未离开槽位，也可能从未到达。可返回问题列表核对首发拍。</div> :
      <div className="aw-card aw-stack">
        <div className="aw-muted">按物料、方向及槽位汇总。每一行只证明这两个端点间发生过运输，同一件物料可能经过多行。</div>
        {slice.values.map((e,i)=>{
          const root = doc.entities[e.to] ? e.to : e.from
          const jump = (tick:number)=>locate(root,tick,{rootId:root,nodeIds:[e.from,e.to],tick})
          return <div className="border-t border-slate-600 pt-3" key={i}>
            <div className="grid items-center gap-3" style={{gridTemplateColumns:'minmax(0,1fr) auto minmax(0,1fr) 235px 240px 240px'}}>
              {endpoint(e.from)}<ArrowRight className="text-cyan-300"/>{endpoint(e.to)}
              <span>{fmt(e.amount)} 件 · {e.moves} 次</span>
              <button title="定位首笔运输" disabled={!doc.entities[root]} onClick={()=>jump(e.firstTick)}><MapPin/>首拍 {e.firstTick}</button>
              <button title="定位末笔运输" disabled={!doc.entities[root]} onClick={()=>jump(e.lastTick)}>末拍 {e.lastTick}</button>
            </div>
            <details key={e.sourceSlotId+e.targetSlotId}><summary className="aw-muted cursor-pointer">端口与槽位</summary>
              <div className="break-all">{e.sourceSlotId} → {e.targetSlotId}</div>
              {e.edgeId && <div className="aw-muted break-all">{e.edgeId}</div>}
            </details>
          </div>
        })}
      </div>}
  </>
}

export function InvestigationPage(p: PageProps) {
  const {s,c,doc,investigation:focus,investigate} = p
  const items = useMemo(()=>[...new Set([
    ...sourceIndex({s,c,doc}).keys(),...Object.keys(s.consumed),...Object.keys(s.warehouse),
    ...(s.materialFlows?.edges.map(e=>e.itemId)??[]),
    ...Object.values(s.machines).flatMap(m=>Object.values(m.faults).flatMap(f=>f.materials?.map(x=>x.itemId)??[])),
  ])].sort((a,b)=>label(c,a).localeCompare(label(c,b),'zh-CN')),[s,c,doc])
  if (!focus) return null
  const itemId = focus.itemId || items[0]
  if (!itemId) return <div className="aw-card">未找到产耗、配方或运输记录。</div>
  const options = items.includes(itemId) ? items : [itemId,...items]
  return <div className="aw-stack">
    <div className="aw-row">
      <MaterialIcon c={c} id={itemId}/>
      <select aria-label="分析物料" style={{maxWidth:500}} title={itemId} value={itemId}
        onChange={e=>investigate({itemId:e.target.value,tab:focus.tab})}>
        {options.map(k=><option key={k} value={k}>{label(c,k)}</option>)}
      </select>
      {(Object.keys(tabs) as Investigation['tab'][]).map(k=>
        <button key={k} className={focus.tab===k?'active':''} onClick={()=>investigate({...focus,tab:k})}>{tabs[k]}</button>)}
      <span className="aw-muted">配方产出 {fmt(s.produced[itemId]??0)} · 消耗 {fmt(s.consumed[itemId]??0)}</span>
    </div>
    {focus.tab==='flow' && <Flow key={JSON.stringify(focus)} p={p} focus={{...focus,itemId}}/>}
    {focus.tab==='loss' && <LossPanel key={itemId} p={p} itemId={itemId}/>}
    {focus.tab==='compare' && <ScenarioPanel key={itemId} p={p} itemId={itemId}/>}
  </div>
}
