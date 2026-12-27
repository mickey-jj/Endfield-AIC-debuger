import { useCallback, useEffect, useRef, useState } from 'react'
import type { Blueprint, Catalog, Frame } from '../../api/model'
import { ReplayIndustrialMessage, type WorkerBreakpointHit } from '../../apis/simulation/messages'
import type { DialogContextValue } from '../../components/DialogHost'
import type { HighlightChain } from './advisor'
import type { HighlightSegment } from './Board'
import {
  evaluateBreakpoints,
  type BreakpointHit,
  type BreakpointRule,
} from './Breakpoints'
import {
  exportDebugSession,
  importDebugSession,
  inspectSelection,
  type DebugSession,
  type PortIsolationOverrides,
} from './debug'
import { compose, type EntityDiff, type Trial } from './experiment'
import type { WatchPinTarget } from './Inspector'
import { downloadJsonFile, type Run } from './useDebugStack'
import { useFrames } from './useFrames'
import type { WatchTarget } from './WatchPanel'

export type OutsideState = {
  run: Run
  index: number
  controller: AbortController | null
}

export function useSimulation({
  c,
  doc,
  base,
  trial,
  issues,
  selected,
  dialog,
  tell,
  onMarkSimulated,
  onShowChecksFailure,
  onOpenReport,
  onCloseCatalog,
  onLocateEntity,
}: {
  c: Catalog
  doc: Blueprint
  base: boolean
  trial?: Trial
  issues: { id?: string; message: string }[]
  selected: string[]
  dialog: DialogContextValue
  tell: (msg: string) => void
  onMarkSimulated: () => void
  onShowChecksFailure: () => void
  onOpenReport: () => void
  onCloseCatalog: () => void
  onLocateEntity: (id: string, tick?: number) => void
}) {
  const [seconds, setSeconds] = useState(30)
  const [run, setRun] = useState<Run>({ kind: 'idle' })
  const [index, seek] = useState(0)
  const [playing, setPlaying] = useState(false)
  const play = useCallback((v: boolean) => {
    setPlaying(v)
  }, [])
  const [speed, setSpeed] = useState(5)
  const [watch, setWatch] = useState(false)
  const [rate, setRate] = useState(120)
  const [portOverrides, setPortOverrides] = useState<PortIsolationOverrides>({})
  const [outside, setOutside] = useState<OutsideState | undefined>()

  const [breakpoints, setBreakpoints] = useState<BreakpointRule[]>([])
  const [breakpointHit, setBreakpointHit] = useState<BreakpointHit | null>(null)
  const [breakpointsOpen, setBreakpointsOpen] = useState(false)
  const [watchTargets, setWatchTargets] = useState<WatchTarget[]>([])
  const [tracedEntityIds, setTracedEntityIds] = useState<string[]>([])

  const [highlightChain, setHighlightChain] = useState<HighlightChain | null>(null)
  const [highlightSegment, setHighlightSegment] = useState<HighlightSegment | null>(null)
  const [ghostDiffEnabled, setGhostDiffEnabled] = useState(false)
  const [ghostDiff, setGhostDiff] = useState<EntityDiff | null>(null)

  const revision = useRef(0)
  const active = useRef<AbortController | null>(null)
  const workers = useRef(new Set<AbortController>())
  const follow = useRef(false)
  const prevStreamFrameRef = useRef<Frame | undefined>(undefined)
  const ignoredHitTickRef = useRef<number>(-1)
  const frameCacheRef = useRef<Map<number, Frame>>(new Map())

  useEffect(() => () => workers.current.forEach((w) => w.abort()), [])

  const result = run.kind === 'ready' || run.kind === 'busy' ? run.result : undefined
  const latest = result?.latest
  const { frame, frames } = useFrames(result, index)
  const busy = run.kind === 'busy'

  useEffect(() => {
    if (!frames?.length) return
    for (const f of frames) {
      frameCacheRef.current.set(f.tickNumber, f)
    }
    if (frameCacheRef.current.size > 1024) {
      const keys = [...frameCacheRef.current.keys()]
      for (let i = 0; i < keys.length - 512; i++) frameCacheRef.current.delete(keys[i])
    }
  }, [frames])

  useEffect(() => {
    if (!trial) {
      setGhostDiffEnabled(false)
      setGhostDiff(null)
    }
  }, [trial])

  const triggerHit = useCallback(
    (hit: BreakpointHit) => {
      if (ignoredHitTickRef.current === hit.tick) return
      follow.current = false
      play(false)
      setWatch(true)
      seek(hit.tick)
      setBreakpointHit(hit)
      setBreakpointsOpen(true)
      if (hit.entityId && doc.entities[hit.entityId]) {
        onLocateEntity(hit.entityId, hit.tick)
      }
      dialog.toast(`命中断点（第 ${hit.tick} 拍）：${hit.message}`, 'warn')
    },
    [dialog, doc.entities, onLocateEntity],
  )

  const checkPlaybackAdvance = useCallback(
    (fromTick: number, toTick: number): number | null => {
      const enabled = breakpoints.filter((b) => b.enabled)
      if (!enabled.length || toTick <= fromTick) return null
      for (let t = fromTick + 1; t <= toTick; t++) {
        if (ignoredHitTickRef.current === t) continue
        const curr = frameCacheRef.current.get(t) ?? (latest?.tickNumber === t ? latest : undefined)
        if (!curr) continue
        const prev = frameCacheRef.current.get(t - 1)
        const hit = evaluateBreakpoints(enabled, curr, prev, c, doc)
        if (hit) {
          triggerHit(hit)
          return hit.tick
        }
      }
      return null
    },
    [breakpoints, c, doc, latest, triggerHit],
  )

  function clearReplay(keepOutside = false) {
    if (!keepOutside) outside?.controller?.abort()
    active.current?.abort()
    active.current = null
    revision.current++
    play(false)
    seek(0)
    setRun({ kind: 'idle' })
    if (!keepOutside) setOutside(undefined)
    setBreakpointHit(null)
    setHighlightChain(null)
    setHighlightSegment(null)
    prevStreamFrameRef.current = undefined
    ignoredHitTickRef.current = -1
    frameCacheRef.current.clear()
  }

  function stopSimulation() {
    active.current?.abort()
    active.current = null
    revision.current++
    play(false)
    follow.current = false
    if (run.kind === 'busy' && run.result?.latest) {
      const keptCount = run.result.latest.tickNumber + 1
      setRun({ kind: 'ready', result: run.result, isolated: run.isolated })
      tell(`已停止仿真，保留已接收的 ${keptCount} 帧与统计数据`)
    } else {
      setRun({ kind: 'idle' })
      seek(0)
    }
  }

  function restoreIsolation() {
    if (!outside) return
    clearReplay(true)
    active.current = outside.controller
    setRun(outside.run)
    seek(outside.index)
    setWatch(outside.run.kind === 'ready')
    setOutside(undefined)
  }

  async function simulate(isolated = false) {
    const isolationParam = Object.keys(portOverrides).length > 0 ? portOverrides : rate
    const scope = isolated ? inspectSelection(c, doc, selected, isolationParam) : undefined
    let blueprint = scope?.isolated ?? doc
    if (trial && !isolated) {
      try {
        blueprint = compose(c, trial, doc)
      } catch (e) {
        tell((e as Error).message)
        return
      }
    }
    if (!isolated && (base || trial?.strict) && issues.length) {
      onShowChecksFailure()
      tell('合规检查未通过，请定位问题')
      return
    }
    if (!isolated && outside) setOutside(undefined)
    if (!blueprint.entityOrder.length) {
      tell('请先放置设备')
      return
    }
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 536870911) {
      tell('时长应为 1 至 536870911 的整数秒')
      return
    }

    const parent = outside ?? { run, index, controller: active.current }
    if (isolated && !outside) active.current = null
    clearReplay(isolated)

    const controller = new AbortController()
    active.current = controller
    workers.current.add(controller)
    controller.signal.addEventListener('abort', () => workers.current.delete(controller), { once: true })
    if (isolated) setOutside(parent)

    follow.current = false
    setWatch(true)
    onCloseCatalog()
    onMarkSimulated()
    if (scope?.warnings.length) tell(scope.warnings.join(' · '))
    setRun({ kind: 'busy', isolated, seconds, simulatedDoc: blueprint })

    const enabledBps = breakpoints.filter((b) => b.enabled)
    let streamPausedOnBp = false
    let autoPlayStarted = false

    const handleWorkerBp = (workerHit: WorkerBreakpointHit) => {
      if (streamPausedOnBp || controller.signal.aborted) return
      const matchedRule = breakpoints.find((r) => r.id === workerHit.rule.id) ?? (workerHit.rule as BreakpointRule)
      streamPausedOnBp = true
      triggerHit({
        rule: matchedRule,
        tick: workerHit.tick,
        entityId: workerHit.entityId,
        message: workerHit.message,
      })
    }

    try {
      const res = await new ReplayIndustrialMessage(
        blueprint,
        seconds,
        revision.current,
        (trial?.strict ?? base) && !isolated,
        c,
        {
          traceEntityIds: tracedEntityIds.length ? tracedEntityIds : undefined,
          breakpoints: enabledBps.length ? enabledBps : undefined,
          onBreakpoint: enabledBps.length ? handleWorkerBp : undefined,
        },
      ).send(controller.signal, (partial) => {
        if (controller.signal.aborted) return
        setRun({ kind: 'busy', result: partial, isolated, seconds, simulatedDoc: blueprint })
        if (partial.latest) {
          frameCacheRef.current.set(partial.latest.tickNumber, partial.latest)
          if (enabledBps.length && !streamPausedOnBp) {
            const prev = prevStreamFrameRef.current
            if (!prev || partial.latest.tickNumber > prev.tickNumber) {
              const hit = evaluateBreakpoints(enabledBps, partial.latest, prev, c, blueprint)
              if (hit) {
                streamPausedOnBp = true
                triggerHit(hit)
              }
            }
          }
          prevStreamFrameRef.current = partial.latest
        }
        if (partial.latest && !autoPlayStarted && !streamPausedOnBp && !follow.current) {
          autoPlayStarted = true
          play(true)
        }
        if (follow.current && !streamPausedOnBp && partial.latest) {
          seek(partial.latest.tickNumber)
        }
      })
      if (controller.signal.aborted) return
      if (res.verdict === 'Rejected') {
        play(false)
        seek(0)
        setRun({ kind: 'error', issues: res.issues })
        return
      }
      setRun({ kind: 'ready', result: res, isolated, simulatedDoc: blueprint })
      if (trial && !isolated) onOpenReport()
      if (follow.current && !streamPausedOnBp && res.latest) seek(res.latest.tickNumber)
      if (res.issues.length) tell('存在告警项，请查看产线概览')
    } catch (err) {
      if (!controller.signal.aborted) {
        play(false)
        seek(0)
        setRun({ kind: 'error', issues: [(err as Error).message] })
      }
    }
  }

  function continueToNextBreakpoint() {
    ignoredHitTickRef.current = index
    setBreakpointHit(null)
    if (result?.latest) {
      setWatch(true)
      if (index >= result.latest.tickNumber && !busy) {
        ignoredHitTickRef.current = -1
        seek(0)
      }
      play(true)
    } else if (!busy) {
      void simulate(false)
    }
  }

  function pinWatch(target: WatchPinTarget) {
    setWatchTargets((prev) => {
      const exists = prev.some(
        (t) =>
          t.entityId === target.entityId &&
          (t.storageGroupId ?? '') === (target.storageGroupId ?? '') &&
          (t.slotId ?? '') === (target.slotId ?? ''),
      )
      if (exists) {
        tell('该目标已在设备监视面板中')
        return prev
      }
      tell('已钉入设备监视面板')
      return [
        ...prev,
        {
          id: `watch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          ...target,
        },
      ]
    })
  }

  function unpinWatch(id: string) {
    setWatchTargets((prev) => prev.filter((t) => t.id !== id))
  }

  function clearWatch() {
    setWatchTargets([])
  }

  function toggleTraceEntity(entityId: string) {
    setTracedEntityIds((prev) => {
      const exists = prev.includes(entityId)
      const next = exists ? prev.filter((id) => id !== entityId) : [...prev, entityId]
      tell(exists ? '已关闭该设备的单拍仲裁追踪' : '已开启单拍仲裁追踪（下次运行仿真生效）')
      return next
    })
  }

  function exportCurrentDebugSession() {
    const json = exportDebugSession({
      blueprint: doc,
      warehouse: doc.aicWarehouse,
      breakpoints,
      watchList: watchTargets,
      tick: frame?.tickNumber ?? index,
    })
    downloadJsonFile(`${doc.name || 'session'}.aic-debug.json`, json)
    tell('已导出调试现场 (.aic-debug.json)')
  }

  function parseImportedDebugSession(raw: unknown): DebugSession | null {
    if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== 'aic-debug-session') {
      return null
    }
    return importDebugSession(raw)
  }

  function applyImportedDebugSessionMeta(session: DebugSession) {
    setBreakpoints(session.breakpoints)
    setWatchTargets(session.watchList)
    if (session.breakpoints.length > 0) setBreakpointsOpen(true)
  }

  function handleToggleGhostDiff(enabled: boolean, diff: EntityDiff | null) {
    setGhostDiffEnabled(enabled)
    setGhostDiff(enabled ? diff : null)
  }

  return {
    seconds,
    setSeconds,
    run,
    setRun,
    index,
    seek,
    playing,
    play,
    speed,
    setSpeed,
    watch,
    setWatch,
    rate,
    setRate,
    portOverrides,
    setPortOverrides,
    outside,
    setOutside,
    revision,
    active,
    follow,
    result,
    latest,
    frame,
    frames,
    busy,
    breakpoints,
    setBreakpoints,
    breakpointHit,
    setBreakpointHit,
    breakpointsOpen,
    setBreakpointsOpen,
    watchTargets,
    setWatchTargets,
    tracedEntityIds,
    toggleTraceEntity,
    highlightChain,
    setHighlightChain,
    highlightSegment,
    setHighlightSegment,
    ghostDiffEnabled,
    ghostDiff,
    handleToggleGhostDiff,
    clearReplay,
    stopSimulation,
    restoreIsolation,
    simulate,
    continueToNextBreakpoint,
    checkPlaybackAdvance,
    pinWatch,
    unpinWatch,
    clearWatch,
    exportCurrentDebugSession,
    parseImportedDebugSession,
    applyImportedDebugSessionMeta,
  }
}
