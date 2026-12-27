import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { useState, type PointerEvent } from 'react'
import type { PageProps } from './types'

type TimelineProps = Pick<PageProps, 's' | 'win' | 'range' | 'seek'> & {
  fullOnly: boolean
  index: number; playing: boolean; play: (v: boolean) => void
}

export function Timeline({fullOnly,s, win, range, seek, index, playing, play}: TimelineProps) {
  const [drag, setDrag] = useState<[number, number] | null>(null)
  const tickAt = (ev: PointerEvent<HTMLDivElement>) => {
    const r = ev.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(s.ticks, Math.round((ev.clientX - r.left) / r.width * s.ticks)))
  }
  const a = fullOnly ? 0 : drag ? Math.min(...drag) : win.startTick
  const b = fullOnly ? s.ticks : drag ? Math.max(...drag) : win.endTick
  const pct = (tick: number) => tick * 100 / s.ticks + '%'
  const max = Math.max(1, ...s.buckets.map(b => b.blockedMachines + b.starvedMachines))
  return <div className="aw-timeline">
    <div className="aw-row">
      <button title="前一拍" onClick={() => seek(Math.max(0, index - 1))}><SkipBack /></button>
      <button title={playing ? '暂停回放' : '播放回放'} onClick={() => play(!playing)}>{playing ? <Pause/> : <Play/>}</button>
      <button title="后一拍" onClick={() => seek(Math.min(s.ticks, index + 1))}><SkipForward /></button>
      <span>第 {index} 拍 · {+(index / s.rate).toFixed(3)} s</span>
    </div>
    <div>
      <div className="aw-track" title={fullOnly ? '点击定位回放' : '点击定位回放，拖动框选统计区间'} onPointerDown={ev => {
        if (ev.button !== 0) return
        ev.currentTarget.setPointerCapture(ev.pointerId)
        setDrag([tickAt(ev),tickAt(ev)])
      }} onPointerMove={ev => { if (drag) setDrag([drag[0], tickAt(ev)]) }}
      onPointerCancel={() => setDrag(null)} onPointerUp={ev => {
        if (!drag) return
        const end = tickAt(ev)
        if (fullOnly || Math.abs(end - drag[0]) < Math.max(1, s.ticks / 400)) seek(end)
        else range(Math.min(drag[0],end) / s.rate, Math.max(drag[0],end) / s.rate)
        setDrag(null)
      }}>
        {s.buckets.map(x => <div key={x.startTick} style={{left:pct(x.startTick-1),width:pct(x.endTick-x.startTick+1),height:100*(x.blockedMachines+x.starvedMachines)/max+'%',background:'#da8560'}}/>)}
        {s.events.map((e,i) => <i key={i} style={{left:pct(e.tick)}}/>)}
        <div className="aw-span" style={{left:pct(a),width:pct(b-a)}}/>
        <div style={{left:pct(index),width:4,height:'100%',background:'#fff'}}/>
      </div>
      <div className="aw-row aw-muted" style={{justifyContent:'space-between'}}><span>缺料 + 堵塞台数 · ▾ 事件</span><span>{a/s.rate} – {b/s.rate} s</span><span>{fullOnly ? '点击定位回放' : '点击定位 / 拖选区间'}</span></div>
    </div>
  </div>
}
