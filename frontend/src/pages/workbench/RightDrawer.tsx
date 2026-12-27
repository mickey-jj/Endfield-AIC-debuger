import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  ChartNoAxesCombined,
  Copy,
  Maximize2,
  Minimize2,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react'
import type { Blueprint, Catalog, Entity, Frame, Replay } from '../../api/model'
import type { HighlightChain } from './advisor'
import { isCore } from './bases'
import type { HighlightSegment } from './Board'
import { isWire, label } from './catalog'
import { Comparison } from './Comparison'
import { inspectSelection, type PortIsolationOverrides } from './debug'
import type { EntityDiff, Trial } from './experiment'
import { subgraph } from './geometry'
import {
  Inspector,
  Report,
  SelectionPortIsolation,
  type WatchPinTarget,
} from './Inspector'
import { downloadBlueprint, type Run } from './useDebugStack'

const DRAWER_WIDTH_KEY = 'aic.drawerWidth.v1'
const MIN_DRAWER_W = 360
const MAX_DRAWER_W = 840
const DEFAULT_DRAWER_W = 410
const WIDE_DRAWER_W = 760

function readStoredDrawerWidth(): number {
  try {
    const raw = Number(localStorage.getItem(DRAWER_WIDTH_KEY))
    if (Number.isFinite(raw) && raw >= MIN_DRAWER_W && raw <= MAX_DRAWER_W) return Math.round(raw)
  } catch {}
  return DEFAULT_DRAWER_W
}

export function RightDrawer({
  c,
  doc,
  es,
  base,
  trial,
  issues,
  selected,
  chosen,
  report,
  checks,
  canCompare,
  busy,
  run,
  result,
  frame,
  frames,
  rate,
  portOverrides,
  interiorOpen,
  tracedEntityIds,
  ghostDiffEnabled,
  onSetRate,
  onSetPortOverrides,
  onOpenAnalysis,
  onShowReport,
  onShowChecks,
  onCloseDrawer,
  onStartTrial,
  onLocate,
  onEditDoc,
  onPlaceSingle,
  onRemove,
  onRotate,
  onCopy,
  onSimulateIsolated,
  onJumpTick,
  onMarkAnalyzed,
  onMarkInspected,
  onPinWatch,
  onToggleTraceEntity,
  onHighlightChain,
  onHighlightSegment,
  onToggleGhostDiff,
}: {
  c: Catalog
  doc: Blueprint
  es: Entity[]
  base: boolean
  trial?: Trial
  issues: { id?: string; message: string }[]
  selected: string[]
  chosen: Entity[]
  report: boolean
  checks: boolean
  canCompare: boolean
  busy: boolean
  run: Run
  result?: Replay
  frame?: Frame
  frames?: Frame[]
  rate: number
  portOverrides: PortIsolationOverrides
  interiorOpen: { id: string; seq: number }
  tracedEntityIds: string[]
  ghostDiffEnabled: boolean
  onSetRate: (n: number) => void
  onSetPortOverrides: (next: PortIsolationOverrides) => void
  onOpenAnalysis: (id?: string) => void
  onShowReport: (v: boolean) => void
  onShowChecks: (v: boolean) => void
  onCloseDrawer: () => void
  onStartTrial: (ids: string[]) => void
  onLocate: (id: string, tick?: number) => void
  onEditDoc: (next: Blueprint) => void
  onPlaceSingle: (e: Entity) => void
  onRemove: () => void
  onRotate: () => void
  onCopy: () => void
  onSimulateIsolated: () => void
  onJumpTick: (tick: number) => void
  onMarkAnalyzed: () => void
  onMarkInspected: () => void
  onPinWatch: (target: WatchPinTarget) => void
  onToggleTraceEntity: (entityId: string) => void
  onHighlightChain: (chain: HighlightChain | null) => void
  onHighlightSegment: (seg: HighlightSegment | null) => void
  onToggleGhostDiff: (enabled: boolean, diff: EntityDiff | null) => void
}) {
  const [width, setWidth] = useState<number>(readStoredDrawerWidth)
  const [analysis, setAnalysis] = useState(false)

  useEffect(() => {
    setAnalysis(false)
  }, [selected])

  const stats = useMemo(
    () => (analysis && selected.length ? inspectSelection(c, doc, selected, Object.keys(portOverrides).length ? portOverrides : rate) : undefined),
    [analysis, selected, c, doc, portOverrides, rate],
  )

  function persistWidth(next: number) {
    const clamped = Math.max(MIN_DRAWER_W, Math.min(MAX_DRAWER_W, Math.round(next)))
    setWidth(clamped)
    try {
      localStorage.setItem(DRAWER_WIDTH_KEY, String(clamped))
    } catch {}
  }

  function handleResizeStart(ev: ReactPointerEvent<HTMLDivElement>) {
    ev.preventDefault()
    const target = ev.currentTarget
    target.setPointerCapture(ev.pointerId)
    const startX = ev.clientX
    const startW = width

    const onMove = (moveEv: PointerEvent) => {
      const maxAllowed = Math.min(MAX_DRAWER_W, Math.max(MIN_DRAWER_W, window.innerWidth - 340))
      const next = Math.max(MIN_DRAWER_W, Math.min(maxAllowed, startW + (startX - moveEv.clientX)))
      setWidth(Math.round(next))
    }
    const onUp = (upEv: PointerEvent) => {
      const maxAllowed = Math.min(MAX_DRAWER_W, Math.max(MIN_DRAWER_W, window.innerWidth - 340))
      const finalW = Math.max(MIN_DRAWER_W, Math.min(maxAllowed, startW + (startX - upEv.clientX)))
      persistWidth(finalW)
      target.removeEventListener('pointermove', onMove)
      target.removeEventListener('pointerup', onUp)
      target.removeEventListener('pointercancel', onUp)
    }
    target.addEventListener('pointermove', onMove)
    target.addEventListener('pointerup', onUp)
    target.addEventListener('pointercancel', onUp)
  }

  const isWide = width >= 620
  function toggleWide() {
    const maxAllowed = Math.min(MAX_DRAWER_W, Math.max(MIN_DRAWER_W, window.innerWidth - 340))
    persistWidth(isWide ? DEFAULT_DRAWER_W : Math.min(WIDE_DRAWER_W, maxAllowed))
  }

  return (
    <aside className="right" style={{ width: `${width}px` }}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整右侧面板宽度"
        title="左右拖动调整面板宽度（360px – 840px）"
        className="drawerResizer"
        onPointerDown={handleResizeStart}
      />
      <div className="drawerTopActions">
        <button
          type="button"
          className="wideToggleBtn"
          title={isWide ? '恢复标准面板宽度' : '宽屏展开分析抽屉'}
          onClick={toggleWide}
        >
          {isWide ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          <span>{isWide ? '标准宽度' : '宽屏展开'}</span>
        </button>
        <button type="button" className="closePanel" title="收起面板" onClick={onCloseDrawer}>
          <X />
        </button>
      </div>

      <button
        type="button"
        className="summary row"
        onClick={() => {
          onShowChecks(false)
          onShowReport(!report)
        }}
      >
        <ChartNoAxesCombined />
        产线概览<span className="ml-auto">{report ? '收起' : '查看'}</span>
      </button>

      {run.kind === 'ready' && result?.summary && (
        <button className="row" onClick={() => onOpenAnalysis(!report && chosen.length === 1 ? chosen[0].id : undefined)}>
          {!report && chosen.length === 1 ? '查看设备运行历史' : '打开分析工作台'}
        </button>
      )}
      {!report && chosen.length > 0 && (
        <details className="trialTools shrink-0 order-last">
          <summary>选区调试</summary>
          {canCompare && (
            <button
              type="button"
              title="用原图的供电和物料条件对比选区改造前后的物流与产出"
              className="secondary shrink-0"
              onClick={() => onStartTrial(selected)}
            >
              实录对比
            </button>
          )}
          <details className="shrink-0 px-3">
            <summary>合成供料 · {rate} / 分</summary>
            <input
              aria-label="合成供料速度"
              className="w-full"
              type="range"
              min={0}
              max={120}
              value={rate}
              onChange={(e) => onSetRate(+e.target.value)}
            />
          </details>
          <SelectionPortIsolation
            c={c}
            doc={doc}
            selectedIds={selected}
            defaultRate={rate}
            overrides={portOverrides}
            onChange={onSetPortOverrides}
            onLocate={onLocate}
          />
        </details>
      )}

      {report && checks && (
        <div className="scroll inspector">
          <h3>合规检查 · {issues.length}</h3>
          {!issues.length && <p>占格、存取线{base || trial?.strict ? '、边界和协议核心' : ''}检查通过</p>}
          {!base && !trial?.strict && <p>独立调试可运行局部结构，摆入基地后须通过基地检查。</p>}
          {issues.map((p, i) => (
            <button type="button" className="listEntry" key={i} onClick={() => p.id && onLocate(p.id)}>
              {p.message}
            </button>
          ))}
          <button type="button" onClick={() => onShowChecks(false)}>
            查看统计
          </button>
        </div>
      )}

      {report && checks ? null : !report && chosen.length === 1 ? (
        <Inspector
          es={es}
          locate={onLocate}
          statistics={
            isCore(chosen[0])
              ? () => {
                  onShowChecks(false)
                  onShowReport(true)
                  onMarkAnalyzed()
                }
              : undefined
          }
          key={chosen[0].id}
          c={c}
          priority={result?.priorities?.[chosen[0].id]}
          e={chosen[0]}
          frame={frame}
          links={doc.slotLinks}
          setLinks={(slotLinks) => onEditDoc({ ...doc, slotLinks })}
          update={onPlaceSingle}
          remove={onRemove}
          rotate={onRotate}
          focus={() => onLocate(selected[0])}
          openInteriorSeq={interiorOpen.id === chosen[0].id ? interiorOpen.seq : 0}
          onOpenInterior={onMarkInspected}
          onPinWatch={onPinWatch}
          tracedEntityIds={tracedEntityIds}
          onToggleTraceEntity={onToggleTraceEntity}
        />
      ) : (
        <div className="scroll inspector">
          {chosen.length > 1 && !report ? (
            <>
              <h3>已选择 {chosen.length} 个实体</h3>
              <p>
                设备 {chosen.filter((e) => !isWire(e.definitionId)).length} · 额定需求{' '}
                {chosen.reduce((s, e) => s + c.defs[e.definitionId].powerDemand, 0)} kW
              </p>
              <div className="row">
                <button type="button" onClick={onCopy}>
                  <Copy />
                  复制
                </button>
                <button type="button" onClick={onRotate}>
                  <RotateCw />
                </button>
                <button type="button" onClick={onRemove}>
                  <Trash2 />
                </button>
              </div>
              <button type="button" onClick={() => setAnalysis(!analysis)}>
                自动分析
              </button>
              {stats && (
                <section className="analysis">
                  <h3>选区边界</h3>
                  <p>
                    {stats.area.w} × {stats.area.h} · 紧凑度 {stats.compact}%
                  </p>
                  <p>
                    需求 {stats.power} kW · 供电设施 {stats.supplies}
                  </p>
                  <h3>
                    配方净产耗 / 分
                    {stats.inferenceNote ? <span>{stats.inferenceNote}</span> : null}
                  </h3>
                  {!stats.net.length && <p>无已指定或可唯一推导的生产配方</p>}
                  {stats.net.map(([id, n]) => (
                    <div key={id}>
                      {label(c, id)}　{n > 0 ? '+' : ''}
                      {+n.toFixed(2)}
                    </div>
                  ))}
                  {stats.ambiguous.length > 0 && (
                    <p className="warn">
                      存在 {stats.ambiguous.length} 台多配方候选设备，请指定配方以获得精确净产耗
                    </p>
                  )}
                  <h3>跨界连接 {stats.crossings.length}</h3>
                  {stats.crossings.map((p, i) => (
                    <p key={i}>
                      ({p.cell.x},{p.cell.y}) {p.input ? '输入' : '输出'} ·{' '}
                      {p.item ? label(c, p.item) : p.pipe ? '管道' : '传送带'}
                    </p>
                  ))}
                  {stats.warnings.map((t, i) => (
                    <p className="warn" key={i}>
                      {t}
                    </p>
                  ))}
                </section>
              )}
              <button type="button" disabled={busy} onClick={onSimulateIsolated}>
                隔离调试
              </button>
              <button type="button" onClick={() => downloadBlueprint(subgraph(doc, selected))}>
                导出选区
              </button>
              {chosen.map((e) => (
                <button type="button" className="listEntry" key={e.id} onClick={() => onLocate(e.id)}>
                  {label(c, e.definitionId)} · {e.position.x}, {e.position.y}
                </button>
              ))}
            </>
          ) : (
            <>
              <h3>{doc.name}</h3>
              <p>
                {es.filter((e) => !isWire(e.definitionId)).length} 台设备 ·{' '}
                {es.filter((e) => isWire(e.definitionId)).length} 格物流
              </p>
              <p>
                {doc.slotLinks.length} 个槽位关联 · {c.standardTickRate} 拍/秒
              </p>
              {canCompare && (
                <button type="button" onClick={() => onStartTrial(doc.entityOrder)}>
                  全图对比
                </button>
              )}
              {trial && run.kind === 'ready' && !run.isolated && (
                <Comparison
                  c={c}
                  trial={trial}
                  doc={doc}
                  result={run.result}
                  frame={frame ?? run.result.latest!}
                  jump={onJumpTick}
                  ghostDiffEnabled={ghostDiffEnabled}
                  onToggleGhostDiff={onToggleGhostDiff}
                />
              )}
              {result && frame && frames && !trial ? (
                <Report
                  c={c}
                  frame={frame}
                  replay={{ ...result, frames }}
                  locate={onLocate}
                  doc={doc.entities}
                  onHighlightChain={onHighlightChain}
                  onHighlightSegment={(seg) =>
                    onHighlightSegment(
                      seg ? { cells: seg.cells, bottleneckCellId: seg.bottleneckCellId } : null,
                    )
                  }
                />
              ) : (
                <>
                  <p>
                    {trial ? '选择设备编辑，重新运行后对比。' : '点击设备定位，运行后可回看库存和堵塞。'}
                  </p>
                  {es
                    .filter((e) => !isWire(e.definitionId))
                    .map((e) => (
                      <button type="button" key={e.id} onClick={() => onLocate(e.id)}>
                        {label(c, e.definitionId)} · {e.id}
                      </button>
                    ))}
                </>
              )}
              {chosen.length > 0 && (
                <button type="button" className="secondary" onClick={() => onShowReport(false)}>
                  返回选中设备
                </button>
              )}
            </>
          )}
        </div>
      )}

      {!report && chosen.length === 1 && (
        <div className="bottom row">
          <button type="button" onClick={onCopy}>
            <Copy />
            复制
          </button>
          <button type="button" disabled={busy} onClick={onSimulateIsolated}>
            单机运行
          </button>
        </div>
      )}
    </aside>
  )
}
