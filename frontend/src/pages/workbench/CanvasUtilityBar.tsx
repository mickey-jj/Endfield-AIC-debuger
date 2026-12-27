import { useMemo } from 'react'
import {
  AlertTriangle,
  Bug,
  Download,
  Eye,
  EyeOff,
  Layers,
  Pin,
  Redo2,
  Undo2,
  Upload,
  X,
  Zap,
} from 'lucide-react'
import type { Blueprint, Catalog, Frame, Replay } from '../../api/model'
import { diagnoseAdvice } from './advisor'
import {
  BreakpointsPanel,
  type BreakpointHit,
  type BreakpointRule,
} from './Breakpoints'
import { humanBase, label } from './catalog'
import type { WatchPinTarget } from './Inspector'
import { vent } from './resources'
import type { Run } from './useDebugStack'
import { WatchPanel, type WatchTarget } from './WatchPanel'

export function CanvasStatusFooter({
  c,
  doc,
  entityCount,
  tool,
  hasTrial,
  run,
  latest,
  onLocate,
  onFollowLive,
  onDismissError,
}: {
  c: Catalog
  doc: Blueprint
  entityCount: number
  tool: string
  hasTrial: boolean
  run: Run
  latest?: Frame
  onLocate: (id: string) => void
  onFollowLive: () => void
  onDismissError: () => void
}) {
  const hint =
    tool === vent
      ? '外圈放气矿 · 选中调速切气种'
      : tool === 'select'
        ? '左/右键平移 · 双击内部 · I 吸管 · Home 全图'
        : tool === 'box'
          ? '框选调试 · Shift 追加'
          : tool === 'move' || tool === 'paste'
            ? '单击放置 · Shift 连放 · 右键取消'
            : tool === 'pipe' || tool === 'belt'
              ? '拖动铺线 · 单击反向 · R 改弯'
              : `${label(c, tool)} · 单击放置 · Shift 连放 · R 旋转`

  return (
    <>
      <div className="status row">
        <i />{' '}
        {doc.aicAreas ? (
          <select
            className="areas"
            aria-label="切换联调基地"
            value=""
            onChange={(ev) => {
              const area = (doc.aicAreas as { ids: string[] }[])[Number(ev.target.value)]
              const id = area.ids.find((k) => doc.entities[k])
              if (id) onLocate(id)
            }}
          >
            <option disabled value="">
              联调基地
            </option>
            {(doc.aicAreas as { name: string }[]).map((a, i) => (
              <option key={i} value={i}>
                {a.name}
              </option>
            ))}
          </select>
        ) : (
          humanBase(doc.baseId)
        )}{' '}
        <span>{entityCount} 实体</span>
        {run.kind === 'busy' ? (
          <button type="button" className="ml-auto" onClick={onFollowLive}>
            跟随实时 · {latest?.elapsedSimulationSeconds ?? 0} / {run.seconds} s
          </button>
        ) : (
          <span className="ml-auto truncate">
            {run.kind === 'ready' && run.isolated
              ? '隔离回放 · 虚拟边界'
              : hasTrial
                ? '实录对比 · 只编辑选区，外部按原图运行'
                : hint}
          </span>
        )}
      </div>

      {run.kind === 'error' && (
        <div className="toast failure" role="alert">
          <div className="row">
            <AlertTriangle />
            仿真未完成
            <button type="button" className="ml-auto" onClick={onDismissError}>
              <X />
            </button>
          </div>
          {run.issues.join(' · ')}
        </div>
      )}
    </>
  )
}

export function CanvasUtilityBar({
  c,
  doc,
  issues,
  busy,
  hasTrial,
  hasOutside,
  canUndo,
  canRedo,
  power,
  overlayIcons,
  layer,
  watch,
  run,
  result,
  latest,
  frame,
  seconds,
  selected,
  breakpoints,
  breakpointHit,
  breakpointsOpen,
  watchTargets,
  hasActiveHighlight,
  onOpenOverview,
  onOpenChecks,
  onOpenWarehouse,
  onUndo,
  onRedo,
  onTogglePower,
  onToggleOverlay,
  onCycleLayer,
  onRestoreIsolation,
  onLocate,
  onChangeBreakpoints,
  onToggleBreakpointsOpen,
  onContinueBreakpoint,
  onClearBreakpointHit,
  onPinWatch,
  onRemoveWatch,
  onClearWatch,
  onExportDebugSession,
  onImportDebugSessionClick,
  onClearHighlights,
}: {
  c: Catalog
  doc: Blueprint
  issues: { id?: string; message: string }[]
  busy: boolean
  hasTrial: boolean
  hasOutside: boolean
  canUndo: boolean
  canRedo: boolean
  power: boolean
  overlayIcons: boolean
  layer: number
  watch: boolean
  run: Run
  result?: Replay
  latest?: Frame
  frame?: Frame
  seconds: number
  selected: string[]
  breakpoints: BreakpointRule[]
  breakpointHit: BreakpointHit | null
  breakpointsOpen: boolean
  watchTargets: WatchTarget[]
  hasActiveHighlight: boolean
  onOpenOverview: () => void
  onOpenChecks: () => void
  onOpenWarehouse: () => void
  onUndo: () => void
  onRedo: () => void
  onTogglePower: () => void
  onToggleOverlay: () => void
  onCycleLayer: () => void
  onRestoreIsolation: () => void
  onLocate: (id: string, tick?: number) => void
  onChangeBreakpoints: (next: BreakpointRule[]) => void
  onToggleBreakpointsOpen: () => void
  onContinueBreakpoint: () => void
  onClearBreakpointHit: () => void
  onPinWatch: (target: WatchPinTarget) => void
  onRemoveWatch: (id: string) => void
  onClearWatch: () => void
  onExportDebugSession: () => void
  onImportDebugSessionClick: () => void
  onClearHighlights: () => void
}) {
  const enabledBpCount = breakpoints.filter((b) => b.enabled).length

  const canvasFaults = useMemo(() => {
    if (issues.length > 0) {
      const first = issues.find((p) => p.id && doc.entities[p.id])
      return {
        count: issues.length,
        level: 'critical' as const,
        reason: '合规异常',
        firstId: first?.id,
        firstTick: undefined as number | undefined,
      }
    }
    if (run.kind === 'ready' && result?.summary) {
      const advices = diagnoseAdvice(c, doc.entities, result.summary, result.links).filter(
        (a) => a.level !== 'tip' && (!a.entityId || Boolean(doc.entities[a.entityId])),
      )
      if (advices.length > 0) {
        const top = advices[0]
        return {
          count: advices.length,
          level: top.level === 'critical' ? ('critical' as const) : ('warn' as const),
          reason: top.title,
          firstId: top.entityId,
          firstTick: top.tick,
        }
      }
    }
    return undefined
  }, [issues, run.kind, result, c, doc.entities])

  return (
    <>
      <div className="utility row">
        <button type="button" title="产线概览" onClick={onOpenOverview}>概览</button>
        <button
          type="button"
          className={issues.length ? 'warn' : ''}
          title="合规检查"
          onClick={onOpenChecks}
        >
          合规 {issues.length || '✓'}
        </button>
        <button
          type="button"
          disabled={busy || hasTrial || hasOutside}
          title="初始库存与外部矿产量"
          onClick={onOpenWarehouse}
        >
          仓库
        </button>
        <button type="button" title="撤销" disabled={!canUndo} onClick={onUndo}>
          <Undo2 />
        </button>
        <button type="button" title="重做" disabled={!canRedo} onClick={onRedo}>
          <Redo2 />
        </button>
        <button
          type="button"
          title="供电覆盖"
          className={power ? 'active' : ''}
          onClick={onTogglePower}
        >
          <Zap />
        </button>
        <button
          type="button"
          title="画布信息透视 Alt"
          className={overlayIcons ? 'active' : ''}
          onClick={onToggleOverlay}
        >
          {overlayIcons ? <Eye /> : <EyeOff />}
        </button>
        <button type="button" title="物流分层 F2" onClick={onCycleLayer}>
          <Layers />
          {['全部', '传送带', '管道'][layer]}
        </button>
        <button
          type="button"
          title="条件断点与调试现场 (F8 继续)"
          className={breakpointsOpen || breakpointHit ? 'active' : ''}
          onClick={onToggleBreakpointsOpen}
        >
          <Bug />
          <span>断点{enabledBpCount > 0 ? ` ${enabledBpCount}` : ''}</span>
        </button>
        {selected.length === 1 && doc.entities[selected[0]] && (
          <button
            type="button"
            title="将选中设备钉入监视面板"
            onClick={() => onPinWatch({ entityId: selected[0] })}
          >
            <Pin />
          </button>
        )}
        {hasActiveHighlight && (
          <button
            type="button"
            title="清除画布链路或干线高亮"
            className="text-[#ffe43b]"
            onClick={onClearHighlights}
          >
            <X />
            清除高亮
          </button>
        )}
      </div>

      {(breakpointsOpen || watchTargets.length > 0) && (
        <div className="debugFloatStack">
          {breakpointsOpen && (
            <div className="w-[340px] max-w-[calc(100vw-32px)] rounded-sm border border-[#354655] bg-[#111821]/95 shadow-[0_18px_40px_#000a] backdrop-blur-sm">
              <div className="flex items-center justify-between border-b border-[#2a3744] bg-[#17212b] px-3 py-1.5 text-xs text-[#c0ced8]">
                <span>调试断点与现场快照</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className="!px-2 !py-0.5 text-xs"
                    title="导出包含蓝图、仓库、断点、监视项与拍号的 .aic-debug.json"
                    onClick={onExportDebugSession}
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出
                  </button>
                  <button
                    type="button"
                    className="!px-2 !py-0.5 text-xs"
                    title="导入 .aic-debug.json 恢复调试现场"
                    onClick={onImportDebugSessionClick}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入
                  </button>
                  <button
                    type="button"
                    className="!p-1"
                    title="收起断点面板"
                    onClick={onToggleBreakpointsOpen}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <BreakpointsPanel
                rules={breakpoints}
                onChange={onChangeBreakpoints}
                hit={breakpointHit}
                catalog={c}
                doc={doc}
                selectedId={selected.length === 1 ? selected[0] : undefined}
                onJump={(id, tick) => onLocate(id, tick)}
                onContinue={onContinueBreakpoint}
                onClearHit={onClearBreakpointHit}
              />
            </div>
          )}
          {watchTargets.length > 0 && (
            <WatchPanel
              targets={watchTargets}
              onRemove={onRemoveWatch}
              onClear={onClearWatch}
              onJump={(id) => onLocate(id)}
              catalog={c}
              doc={doc}
              frame={frame}
            />
          )}
        </div>
      )}

      {watch && (
        <div className="streamInfo row" aria-live="off">
          <b>
            {run.kind === 'busy'
              ? '计算中'
              : run.kind === 'error'
                ? '已拒绝'
                : result
                  ? '已计算'
                  : '等待运行'}
          </b>
          {latest && (
            <>
              <span>
                {latest.elapsedSimulationSeconds} / {seconds} s
              </span>
              <span>{latest.tickNumber + 1} 帧</span>
              <span>运输 {frame?.totalTransfers ?? 0} 次</span>
            </>
          )}
        </div>
      )}

      {hasOutside && (
        <button type="button" className="exitIsolation" onClick={onRestoreIsolation}>
          退出隔离
        </button>
      )}

      {canvasFaults && !busy && (
        <button
          type="button"
          className={'canvasAlertPill ' + (canvasFaults.level === 'warn' ? 'warn' : '')}
          title="点击聚焦并选中根因异常设备"
          onClick={() => {
            if (canvasFaults.firstId) {
              onLocate(canvasFaults.firstId, canvasFaults.firstTick)
            } else {
              onOpenChecks()
            }
          }}
        >
          <AlertTriangle />
          <span>
            发现 {canvasFaults.count} 处产线异常（{canvasFaults.reason}）
          </span>
          <em>定位根因 →</em>
        </button>
      )}
    </>
  )
}
