import { useEffect, useMemo, useRef, useState } from 'react'
import { runScenarios, scenarioOptions, type ScenarioMetrics } from '../../../apis/simulation/scenarios'
import { deviceTag } from '../advisor'
import { label } from '../catalog'
import { fmt, PageTurn, pageSlice } from './DeviceMetrics'
import type { PageProps } from './types'

type Results = Awaited<ReturnType<typeof runScenarios>>
type Status =
  | { kind:'idle' | 'cancelled' }
  | { kind:'busy'; stage:string; percent:number }
  | { kind:'error'; message:string }
  | { kind:'done'; result:Results }

const delta = (n:number) => (n>0?'+':'') + fmt(n,4)
const metrics = [
  ['produced','目标产出 · 件'],['perMinute','目标产速 · 件/分'],
  ['blockedSeconds','堵塞 · 台秒'],['starvedSeconds','缺料 · 台秒'],
  ['powerLossSeconds','断电 · 台秒'],['energyKwh','额定能耗 · kWh'],['transfers','运输次数'],
] as const

function Comparison({p,itemId,a,b}: {p:PageProps;itemId:string;a:ScenarioMetrics;b:ScenarioMetrics}) {
  const outputs = [...new Set([...Object.keys(a.outputs),...Object.keys(b.outputs)])]
    .filter(k=>k!==itemId && a.outputs[k]!==b.outputs[k])
  const machines = Object.keys(a.machines).filter(id=>{
    const x=a.machines[id], y=b.machines[id]
    return y && (x.produced!==y.produced || x.blockedSeconds!==y.blockedSeconds ||
      x.starvedSeconds!==y.starvedSeconds || x.powerLossSeconds!==y.powerLossSeconds)
  })
  return <div className="aw-stack">
    <div className="overflow-x-auto">
      <table className="aw-table" aria-label="副本复算指标">
        <thead><tr><th>全厂指标</th><th>A 原图</th><th>B 副本</th><th>变化</th></tr></thead>
        <tbody>{metrics.map(([key,title])=><tr key={key}>
          <td>{title}</td><td>{fmt(a[key],4)}</td><td>{fmt(b[key],4)}</td><td>{delta(b[key]-a[key])}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!!outputs.length && <details><summary>其他产物变化 · {outputs.length} 种</summary>
      {outputs.map(id=><div className="aw-row" key={id}>
        <button onClick={()=>p.select({kind:'item',id})}>{label(p.c,id)}</button>
        <span>{a.outputs[id]??0} → {b.outputs[id]??0} 件</span>
      </div>)}
    </details>}
    {!!machines.length && <details><summary>设备变化 · {machines.length} 台</summary>
      <div className="overflow-x-auto"><table className="aw-table">
        <thead><tr><th>原图设备</th><th>目标产量差</th><th>堵塞差 / s</th><th>缺料差 / s</th><th>断电差 / s</th></tr></thead>
        <tbody>{machines.map(id=><tr key={id}>
          <td><button title={id} onClick={()=>p.select({kind:'machine',id})}>{deviceTag(p.c,p.doc.entities,id)}</button></td>
          {(['produced','blockedSeconds','starvedSeconds','powerLossSeconds'] as const).map(k=>
            <td key={k}>{delta(b.machines[id][k]-a.machines[id][k])}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>}
  </div>
}

export function ScenarioPanel({p,itemId}: {p:PageProps;itemId:string}) {
  const {c,doc,s,scenarioInput} = p
  const options = useMemo(()=>scenarioOptions(doc,s),[doc,s])
  const saved = p.verified?.itemId === itemId ? p.verified : null
  const [checked,setChecked] = useState<string[]>(()=>saved ? saved.options.map(o=>o.id) : options.length ? [options[0].id] : [])
  const [page,setPage] = useState(0)
  const [status,setStatus] = useState<Status>(()=>saved ? {kind:'done',result:saved.result} : {kind:'idle'})
  const run = useRef<AbortController | null>(null)
  useEffect(()=>{
    // React Activity reconnects effects after a trip to the canvas.
    setStatus(prev=>prev.kind==='busy'?{kind:'cancelled'}:prev)
    return ()=>{ run.current?.abort(); run.current=null }
  },[])
  if (!scenarioInput || !Number.isInteger(s.ticks/s.rate)) return <div className="aw-card">请先完成一次完整仿真，再用相同输入复算。</div>
  if (!options.length) return <div className="aw-card">当前图没有可直接测试的转仓、计划停电或库存调整。可在顶部选择全图对比，手动改造副本。</div>
  const slice = pageSlice(options,page,4)
  const title = (id:string)=>{
    const o=options.find(x=>x.id===id)
    return o?.itemId ? label(c,o.itemId)+' · '+o.title : o?.title??id
  }
  const busy = status.kind==='busy'
  async function start(strictBase:boolean) {
    if (run.current || !checked.length) return
    const controller = new AbortController()
    run.current=controller
    let variant = ''
    setStatus({kind:'busy',stage:'A 原图校验',percent:0})
    try {
      const result = await runScenarios({
        c,doc,baseline:s,strictBase,optionIds:checked,itemId,signal:controller.signal,
        onOption:id=>{variant=id},
        onProgress:(stage,fraction)=>{
          if (controller.signal.aborted) return
          setStatus({kind:'busy',stage:stage==='A'?'A 原图校验':'B '+title(variant),percent:Math.floor(100*fraction)})
        },
      })
      if (!controller.signal.aborted) {
        p.remember({itemId,seconds:s.ticks/s.rate,strictBase,options:options.filter(o=>checked.includes(o.id)),result})
        setStatus({kind:'done',result})
      }
    } catch (error) {
      if (!controller.signal.aborted) setStatus({kind:'error',message:error instanceof Error ? error.message : String(error)})
    } finally {
      if (run.current===controller) run.current=null
    }
  }
  return <div className="aw-stack">
    <div className="aw-card aw-stack">
      <div className="aw-row">
        <strong>单变量对照 · {s.ticks/s.rate} 秒</strong>
        <span className="aw-muted">先复算原图，再为每项改动单独运行副本。原图和回放保持不变。</span>
        <PageTurn {...slice} change={setPage}/>
      </div>
      <div className="aw-row">
        {slice.values.map(o=><button key={o.id} aria-pressed={checked.includes(o.id)} disabled={busy}
          className={checked.includes(o.id)?'active':''} style={{maxWidth:'100%',overflowWrap:'anywhere'}}
          onClick={()=>{
            setStatus({kind:'idle'})
            setChecked(list=>list.includes(o.id)?list.filter(id=>id!==o.id):[...list,o.id])
          }}>{title(o.id)}</button>)}
      </div>
      <div className="aw-row" aria-live="polite">
        {busy ? <>
          <button onClick={()=>{run.current?.abort();run.current=null;setStatus({kind:'cancelled'})}}>取消复算</button>
          <span>{status.stage} · {status.percent}%</span>
        </> : <button className="active" disabled={!checked.length} onClick={()=>void start(scenarioInput.strictBase)}>开始复算 · {checked.length} 项</button>}
        {status.kind==='error' && <span role="alert" className="aw-neg">{status.message}</span>}
        {status.kind==='cancelled' && <span>已取消，未采用未完成的结果。</span>}
        {status.kind==='done' && <span className="aw-pos">原图校验通过 · 按目标产出从高到低排列</span>}
      </div>
    </div>
    {status.kind==='done' && [...status.result.variants].sort((x,y)=>y.after.produced-x.after.produced).map(({optionId,after},index)=>{
      const before=status.result.before
      const change=after.produced-before.produced
      return <details key={optionId} className="aw-card" open={index===0}>
        <summary className="cursor-pointer">{title(optionId)}　·　{label(c,itemId)}　
          <strong className={change>0?'aw-pos':change<0?'aw-neg':''}>{delta(change)} 件</strong>
          {before.produced>0 && '（'+delta(100*change/before.produced)+'%）'}
        </summary>
        <Comparison p={p} itemId={itemId} a={before} b={after}/>
      </details>
    })}
  </div>
}
