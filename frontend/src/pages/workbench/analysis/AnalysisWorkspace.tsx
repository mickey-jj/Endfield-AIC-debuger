import { Activity, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { Activity as Pulse, ArrowLeft, Boxes, ChartColumn, CircuitBoard, LayoutDashboard, Route, Warehouse, Zap } from 'lucide-react'
import { computeWindowSummary } from '../../../apis/simulation/analysis'
import { createNavigation } from './navigation'
import { Timeline } from './Timeline'
import { ObjectDetail } from './ObjectDetail'
import { OverviewPage } from './OverviewPage'
import { ProductionPage } from './ProductionPage'
import { MachinesPage } from './MachinesPage'
import { LogisticsPage } from './LogisticsPage'
import { StoragePage } from './StoragePage'
import { PowerPage } from './PowerPage'
import { InvestigationPage } from './InvestigationPage'
import { DiagnosticsPage } from './DiagnosticsPage'
import type { Page, PageProps } from './types'
import './workspace.css'

const pages = {
  overview: ['运行总览', LayoutDashboard, OverviewPage],
  production: ['生产统计', ChartColumn, ProductionPage],
  machines: ['设备分析', CircuitBoard, MachinesPage],
  logistics: ['物流分析', Route, LogisticsPage],
  storage: ['仓储分析', Warehouse, StoragePage],
  power: ['电力分析', Zap, PowerPage],
  diagnostics: ['运行诊断', Pulse, DiagnosticsPage],
  investigation: ['目标分析', Pulse, InvestigationPage],
} as const

type Props = Omit<PageProps,'verified'|'remember'|'investigate'|'investigation'|'selected'|'select'|'win'|'go'|'range'|'windowed'> & {
  tick: number
  entry: {machine?: string}
  playing: boolean
  play: (v:boolean) => void
  close: () => void
  report: () => void
  compare?: () => void
  lab: () => void
}

export function AnalysisWorkspace(props: Props) {
  const {s, doc, entry, close, tick, play, playing, seek} = props
  const dialog = useRef<HTMLDialogElement>(null)
  const [store] = useState(() => createNavigation(s.ticks,s.rate))
  const {page,investigation,verified,remember,selected,past,visited,go,back,span,range} = useStore(store)
  const end = s.ticks / s.rate
  const scope = investigation ? null : span
  const win = useMemo(() => computeWindowSummary(s,scope?.[0] ?? 0,scope?.[1] ?? end),[s,scope,end])
  const p: PageProps = {
    ...props,win,windowed:!!scope,selected,go,range,investigation,verified,remember,
    investigate: next => go('investigation',null,next),
    select: t => go(page,t,investigation),
  }
  useLayoutEffect(() => {
    const el = dialog.current!
    const resize = () => el.style.setProperty('--aw-scale',String(Math.min(innerWidth/1920,innerHeight/980)))
    resize()
    window.addEventListener('resize',resize)
    if (entry.machine) store.getState().go('machines',{kind:'machine',id:entry.machine})
    el.showModal()
    return () => { el.close(); window.removeEventListener('resize',resize) }
  },[entry,store])
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({name:doc.name,summary:s,window:win,lastVerifiedScenario:verified})],{type:'application/json'}))
    const a = document.createElement('a')
    a.download='AIC-analysis.json'
    a.href=url
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <dialog ref={dialog} className="aw" role="dialog" aria-modal="true" aria-label="分析工作台"
    onCancel={e=>{e.preventDefault(); if(selected) p.select(null); else if(investigation) back(); else close()}}
    onKeyDown={e=>{
      if (e.key==='F10' || e.key==='F9') {
        e.preventDefault(); e.stopPropagation()
        if(!e.repeat) { if(e.key==='F10') close(); else props.lab() }
      }
    }}>
    <div className="aw-shell">
      <div className="aw-top aw-row">
        <strong><Boxes/> 分析工作台</strong>
        <span className="aw-project">{doc.name}</span>
        <button title={verified?'包含最近一次通过校验的副本复算':'导出运行报告'} onClick={download}>导出 JSON</button>
        <button onClick={props.report}>工业简报</button>
        {props.compare && <button onClick={props.compare}>全图对比</button>}
        <button onClick={props.lab}>实验室</button>
        <button className="active" onClick={close}>返回画布 · F10</button>
      </div>
      <div className="aw-nav aw-stack">
        <button onClick={back} disabled={!past.length}><ArrowLeft/> 返回</button>
        {(Object.keys(pages) as Page[]).map(k=>{
          if (k === 'investigation') return null
          const [name,Icon] = pages[k]
          const current = page === k || (page === 'investigation' && k === 'diagnostics')
          return <button key={k} aria-current={current?'page':undefined} className={current?'active':''} onClick={()=>go(k)}><Icon/>{name}</button>
        })}
      </div>
      <div className="aw-main">
        <div className="aw-row aw-tools">
          <strong>{pages[page][0]}</strong>
          {investigation ? <>
            <button onClick={()=>go('diagnostics')}>运行诊断</button>
            <span className="aw-muted">使用全程记录 · {end} 秒{span && ' · 返回后保留原区间'}</span>
          </> : <>
          <button className={!span?'active':''} onClick={()=>range(0,end)}>全程</button>
          {[60,600].filter(d=>d<end).map(d=><button key={d} onClick={()=>range(end-d,end)}>末 {d/60} 分</button>)}
          <form key={win.startTick+'-'+win.endTick} className="aw-row" onSubmit={e=>{
            e.preventDefault()
            const data=new FormData(e.currentTarget)
            const a=Number(data.get('a')), b=Number(data.get('b'))
            const input=e.currentTarget.querySelector<HTMLInputElement>('[name=b]')!
            input.setCustomValidity(Math.round(a*s.rate)<Math.round(b*s.rate)?'':'区间至少包含一拍')
            if(input.reportValidity()) range(a,b)
          }} onChange={e=>e.currentTarget.querySelector<HTMLInputElement>('[name=b]')!.setCustomValidity('')}>
            <input aria-label="起始秒" type="number" name="a" required min={0} max={end} step="any" defaultValue={win.startTick/s.rate}/>–
            <input aria-label="结束秒" type="number" name="b" required min={0} max={end} step="any" defaultValue={win.endTick/s.rate}/> 秒
            <button>应用区间</button>
          </form>
          {win.estimated && <span title="部分时间桶按比例分摊，库存边界使用插值" className="aw-neg">含估算</span>}
          </>}
        </div>
        {visited.map(k=>{
          const Content=pages[k][2]
          return <Activity key={k} mode={page===k?'visible':'hidden'}><div className="aw-body"><Content {...p}/></div></Activity>
        })}
        {selected && <ObjectDetail key={selected.kind+selected.id} {...p}/>}
      </div>
      <Timeline fullOnly={!!investigation} s={s} win={win} range={range} index={tick} playing={playing} seek={seek} play={v=>{if(v && tick>=s.ticks) seek(0); play(v)}}/>
    </div>
  </dialog>
}
