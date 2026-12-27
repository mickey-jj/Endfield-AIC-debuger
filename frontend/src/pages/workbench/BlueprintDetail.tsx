import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Maximize2, Minus, Plus, Scan, X } from 'lucide-react'
import type { Blueprint, Catalog, Point } from '../../api/model'
import type { LibraryInspection } from './Library'
import { diagnose } from './bases'
import { humanBase, icon, isWire, label } from './catalog'
import { bounds, ports, rect } from './geometry'
import './blueprintDetail.css'

type DetailProps = {
  c: Catalog
  inspecting: LibraryInspection
  expanded: boolean
  onExpand: (expanded: boolean) => void
  onClose: () => void
  actions: ReactNode
}

const origin = { x: 0, y: 0, scale: 1 }
type View = typeof origin

function zoom(view: View, factor: number, focus: Point = origin) {
  const scale = Math.min(32, Math.max(1, view.scale * factor))
  if (scale === 1) return origin
  return {
    scale,
    x: focus.x + (view.x - focus.x) * scale / view.scale,
    y: focus.y + (view.y - focus.y) * scale / view.scale,
  }
}

function localPoint(svg: SVGSVGElement, event: { clientX: number; clientY: number }) {
  const matrix = svg.getScreenCTM()
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix?.inverse())
}

function Preview({ c, doc, expanded, onExpand, highlight }: Pick<DetailProps, 'c' | 'expanded' | 'onExpand'> & {
  doc: Blueprint
  highlight?: string
}) {
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ start: Point; view: View } | undefined>(undefined)
  const [view, setView] = useState(origin)
  const { box, shapes } = useMemo(() => {
    const entities = doc.entityOrder.map((id) => doc.entities[id])
    const box = bounds(c, entities)
    const shapes = entities.map((e) => {
      const r = rect(c, e)
      const id = e.definitionId
      const wire = isWire(id)
      const selected = id === highlight
      const color = selected ? '#ffe43b' : wire ? id.startsWith('pipe_') ? '#51dcf1' : '#ffac4f' : '#628eb8'
      const image = wire ? undefined : icon(c, id)
      const connections = ports(c, e)
      return (
        <g key={e.id} opacity={highlight && !selected ? 0.23 : 1}>
          <title>{label(c, id)} · ({r.x}, {r.y})</title>
          <rect x={r.x + .04} y={r.y + .04} width={r.w - .08} height={r.h - .08}
            rx={.1} fill={color} fillOpacity={wire || selected ? 1 : .44}
            stroke={color} strokeWidth={.06} />
          {image && <image href={image} x={r.x + r.w * .1} y={r.y + r.h * .1}
            width={r.w * .8} height={r.h * .8} preserveAspectRatio="xMidYMid meet" />}
          {connections.map(({ cell, dir, input, i, j }) => {
            if (wire && input) return null
            const angle = dir * 90
            return <path key={i + '-' + j}
              transform={`translate(${cell.x + .5} ${cell.y + .5}) rotate(${angle}) translate(0 ${wire ? 0 : -.32}) rotate(${input ? 180 : 0})`}
              d="M0,-.24 L.24,.18 H-.24 Z" fill={wire ? '#192432' : input ? '#51dcf1' : '#ffe43b'} />
          })}
        </g>
      )
    })
    return { box, shapes }
  }, [c, doc, highlight])
  useEffect(() => {
    const target = svg.current
    if (!target || !expanded) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const focus = localPoint(target, event)
      setView((prev) => zoom(prev, event.deltaY < 0 ? 1.2 : 1 / 1.2, focus))
    }
    target.addEventListener('wheel', wheel, { passive: false })
    return () => target.removeEventListener('wheel', wheel)
  }, [expanded])
  if (!doc.entityOrder.length) return <div className="bpMap">空白蓝图</div>
  return (
    <div className="bpMap">
      <svg ref={svg} role="img" aria-label={doc.name + ' 布局预览'}
        viewBox={`${-box.w * .54} ${-box.h * .54} ${box.w * 1.08} ${box.h * 1.08}`}
        onPointerDown={(e) => {
          if (!expanded || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { start: localPoint(e.currentTarget, e), view }
        }}
        onLostPointerCapture={() => { drag.current = undefined }}
        onPointerMove={(e) => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          const point = localPoint(e.currentTarget, e)
          const { start, view } = drag.current
          setView({ ...view, x: view.x + point.x - start.x, y: view.y + point.y - start.y })
        }}>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale}) translate(${-box.x - box.w / 2} ${-box.y - box.h / 2})`}>
          {shapes}
        </g>
      </svg>
      {expanded ? (
        <div className="bpZoom">
          <button type="button" aria-label="缩小预览" disabled={view.scale === 1} onClick={() => setView(zoom(view, 1 / 1.4))}><Minus /></button>
          <button type="button" title="恢复全图" aria-label="恢复全图" onClick={() => setView(origin)}><Scan />{Math.round(view.scale * 100)}%</button>
          <button type="button" aria-label="放大预览" disabled={view.scale === 32} onClick={() => setView(zoom(view, 1.4))}><Plus /></button>
        </div>
      ) : (
        <button type="button" className="bpExpand" onClick={() => onExpand(true)} aria-label="查看蓝图详情">
          <span><Maximize2 />详情</span>
        </button>
      )}
    </div>
  )
}

function ItemName({ c, id }: { c: Catalog; id: string }) {
  const src = icon(c, id)
  return <span className="bpItemName" title={id}>
    {src && <img src={src} alt="" loading="lazy" />}
    {label(c, id)}
  </span>
}

function LayoutIssues({ c, doc }: { c: Catalog; doc: Blueprint }) {
  const issues = useMemo(() => diagnose(c, doc, false), [c, doc])
  return <details className="bpWarn">
    <summary>布局提醒 · {issues.length} 项</summary>
    {issues.map(({ id, message }, i) => {
      const p = id && doc.entities[id]?.position
      return <p key={i}>{message}{p && `（${p.x}, ${p.y}）`}</p>
    })}
  </details>
}

const sections = ['概览', '物料', '设备'] as const

function DetailContent({ c, inspecting, expanded, onExpand }: Omit<DetailProps, 'actions' | 'onClose'>) {
  const [section, show] = useState<typeof sections[number]>('概览')
  const [highlight, select] = useState<string>()
  const { doc, stats, ambiguousMachines = [] } = inspecting
  const inventory = useMemo(() => {
    if (!doc) return []
    const counts = new Map<string, number>()
    for (const key of doc.entityOrder) {
      const id = doc.entities[key].definitionId
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    return [...counts].sort(([a, x], [b, y]) => Number(isWire(a)) - Number(isWire(b)) || y - x)
  }, [doc])
  if (inspecting.error) return <p role="alert" className="bpWarn">{inspecting.error}</p>
  if (!stats || !doc) return <p role="status">正在读取蓝图…</p>
  return (
    <div className="bpDetailBody">
      <Preview key={String(expanded)} c={c} doc={doc} expanded={expanded} onExpand={onExpand}
        highlight={section === '设备' ? highlight : undefined} />
      <div className="bpInfo">
        <div className="bpTabs">
          {sections.map((tab) => (
            <button type="button" key={tab} aria-pressed={section === tab} onClick={() => show(tab)}>{tab}</button>
          ))}
        </div>
        <div className="bpDetailScroll scroll" key={section}>
          {section === '概览' && <>
            <div className="quickStatsGrid">
              {[
                ['占地（格）', `${stats.width} × ${stats.height}`],
                ['额定功耗', `${stats.powerDemandKw} kW`],
                ['设备', `${stats.machineCount} 台`],
                ['物流', `${stats.wireCount} 格`],
              ].map(([key, value]) => <div className="quickStatCard" key={key}><small>{key}</small><b>{value}</b></div>)}
            </div>
            <p>{humanBase(doc.baseId)} · 占格率 {stats.compactPct}%</p>
            {stats.issueCount > 0 ? <LayoutIssues c={c} doc={doc} /> : <p className="bpPass">蓝图检查通过</p>}
            {inspecting.summary && <p>{inspecting.summary}</p>}
            {expanded && <p>摆放时按目标基地重新检查。</p>}
            {expanded && <p>拖动平移，滚轮缩放。<span className="text-[var(--cyan)]">蓝色</span>箭头指向输入端，<span className="text-[var(--accent)]">黄色</span>箭头指向输出端。</p>}
          </>}
          {section === '物料' && <>
            <h3>已识别输入</h3>
            {stats.inputs.length ? stats.inputs.map((id) => <ItemName key={id} c={c} id={id} />) : <p>未识别到供料来源</p>}
            <h3>理论产出 / 分</h3>
            <p>含中间产物。实际吞吐量请在独立调试中查看。</p>
            {stats.inferred && <p className="text-[var(--cyan)]">＊ 拓扑推导理论值</p>}
            {stats.outputs.length ? stats.outputs.map(({ itemId, inferred, perMin }) => (
              <div key={itemId} className="bpItemLine">
                <ItemName c={c} id={itemId} />
                <b>{perMin}{inferred && <span className="text-[var(--cyan)]">＊</span>}</b>
              </div>
            )) : <p>暂无可计算的理论产出。</p>}
            {ambiguousMachines.length > 0 && <details className="bpWarn">
              <summary>多配方候选设备 · {ambiguousMachines.length} 台</summary>
              {ambiguousMachines.map((m) => <p key={m.entityId + ':' + m.channelId}>
                {label(c, m.definitionId)}（{m.entityId}）· {m.candidateCount} 种候选
              </p>)}
            </details>}
          </>}
          {section === '设备' && <>
            <p>共 {inventory.length} 种。点选设备可在图中高亮，再次点击取消。</p>
            {inventory.map(([id, count]) => (
              <button type="button" className="bpItemLine" key={id} aria-pressed={highlight === id}
                onClick={() => select(highlight === id ? undefined : id)}>
                <ItemName c={c} id={id} />
                <b>× {count}</b>
              </button>
            ))}
          </>}
        </div>
      </div>
    </div>
  )
}

export function BlueprintDetail({ c, inspecting, expanded, onExpand, onClose, actions }: DetailProps) {
  return (
    <aside className={'libraryDetail bpDetail' + (expanded ? ' bpFull' : '')} aria-label="蓝图快速分析">
      <div className="row libraryDetailHead">
        {expanded && <button type="button" onClick={() => onExpand(false)}><ArrowLeft />返回蓝图库</button>}
        <b className="truncate" title={inspecting.name}>{inspecting.name}</b>
        {!expanded && <button type="button" title="关闭快速分析" aria-label="关闭快速分析" onClick={onClose}><X /></button>}
      </div>
      <DetailContent key={inspecting.stableId} c={c} inspecting={inspecting} expanded={expanded} onExpand={onExpand} />
      {inspecting.doc && <div className="row libraryDetailActions flex-wrap">{actions}</div>}
    </aside>
  )
}
