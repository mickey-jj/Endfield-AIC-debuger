import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Eye,
  GitCompareArrows,
  Layers,
  Play,
  Square,
  Trash2,
} from 'lucide-react'
import type { Blueprint, Catalog, Frame, Replay } from '../../api/model'
import {
  deleteSnapshot,
  loadSnapshots,
  saveSnapshot,
  type ComparisonSnapshot,
} from '../../api/storage'
import {
  compareBlueprintsInWorker,
  NormalizeIndustrialBlueprintMessage,
  type WorkerCompareResult,
} from '../../apis/simulation/messages'
import { owner, type RunSummary } from '../../apis/simulation/analysis'
import { TimeSeriesChart, type ChartSeries } from '../../components/TimeSeriesChart'
import {
  boundary,
  compare,
  compose,
  computeEntityDiff,
  diffControlVariables,
  formatBoundaryEntity,
  totals,
  type EntityDiff,
  type ExperimentMode,
  type Sample,
  type Trial,
} from './experiment'
import { useFrames } from './useFrames'
import { label } from './catalog'

type Diff = Awaited<ReturnType<typeof compare>>
type CurveKind = 'output' | 'rate' | 'blocked' | 'warehouse'

const format = (n?: number) => (n === undefined || !Number.isFinite(n) ? '—' : String(+n.toFixed(2)))
const formatDelta = (delta: number, pct?: number) => {
  const sign = delta > 0 ? '+' : ''
  const base = `${sign}${+delta.toFixed(2)}`
  if (pct === undefined || !Number.isFinite(pct)) return base
  return `${base} (${sign}${pct.toFixed(1)}%)`
}

function Observation({
  v,
  c,
  doc,
}: {
  v: Sample
  c: Catalog
  doc: Blueprint
}) {
  const show = (raw: string) => formatBoundaryEntity(c, doc, raw)
  return (
    <div className="grid gap-1 break-words text-xs">
      {v.moves.map((m, i) => (
        <div
          key={i}
          className="rounded bg-slate-900/70 px-2 py-1"
          title={`${show(m.from)} → ${show(m.to)}`}
        >
          <span>
            {m.input ? '输入' : '输出'} {label(c, m.item)} × {m.n} · {show(m.from)} → {show(m.to)}
          </span>{' '}
          <span className="font-mono text-[11px] text-slate-400">
            {owner(m.from)} → {owner(m.to)}
          </span>
        </div>
      ))}
      {!v.moves.length && <p className="text-slate-400">无跨界运输</p>}
      {v.power.length > 0 && <div>供电：{v.power.map(show).join('、')}</div>}
      {v.off.length > 0 && <div className="warn">断电：{v.off.map(show).join('、')}</div>}
      {v.unknown.length > 0 && <div>状态未知：{v.unknown.map(show).join('、')}</div>}
      {v.waiting.length > 0 && <div>外部等待输出：{v.waiting.map(show).join('、')}</div>}
      {v.full.map((k) => (
        <div key={k}>外部满格：{show(k)}</div>
      ))}
    </div>
  )
}

function buildOverlaySeries(
  c: Catalog,
  kind: CurveKind,
  sumA?: RunSummary,
  sumB?: RunSummary,
): ChartSeries[] {
  if (!sumA?.buckets?.length && !sumB?.buckets?.length) return []
  const rateA = sumA?.rate || 4
  const rateB = sumB?.rate || 4

  if (kind === 'blocked') {
    const mk = (id: string, lbl: string, color: string, dashed: boolean, s?: RunSummary, r = 4) => ({
      id,
      label: lbl,
      color,
      dashed,
      points: (s?.buckets ?? []).map((b) => ({
        x: Number((b.endTick / r).toFixed(2)),
        y: Number(b.blockedMachines.toFixed(2)),
      })),
    })
    return [mk('blockedA', '方案 A 堵塞台数', '#94a3b8', true, sumA, rateA), mk('blockedB', '方案 B 堵塞台数', '#fb7185', false, sumB, rateB)].filter((x) => x.points.length > 0)
  }

  if (kind === 'warehouse') {
    const keys = Object.entries(sumB?.warehouse ?? sumA?.warehouse ?? {})
      .filter(([, w]) => !w.infinite)
      .sort((a, b) => Math.abs(b[1].count - b[1].start) - Math.abs(a[1].count - a[1].start))
      .slice(0, 1)
      .map(([id]) => id)
    const itemId = keys[0]
    if (!itemId) return []
    const itemName = label(c, itemId)
    return [
      {
        id: 'whA',
        label: `方案 A · ${itemName}`,
        color: '#94a3b8',
        dashed: true,
        points: (sumA?.buckets ?? [])
          .filter((b) => Object.hasOwn(b.warehouseStock, itemId))
          .map((b) => ({ x: Number((b.endTick / rateA).toFixed(2)), y: b.warehouseStock[itemId] })),
      },
      {
        id: 'whB',
        label: `方案 B · ${itemName}`,
        color: '#38bdf8',
        dashed: false,
        points: (sumB?.buckets ?? [])
          .filter((b) => Object.hasOwn(b.warehouseStock, itemId))
          .map((b) => ({ x: Number((b.endTick / rateB).toFixed(2)), y: b.warehouseStock[itemId] })),
      },
    ].filter((x) => x.points.length > 0)
  }

  const mkProdPoints = (s?: RunSummary, r = 4, cumulative = false) => {
    let acc = 0
    return (s?.buckets ?? []).map((b) => {
      const bucketSum = Object.values(b.produced).reduce((sum, n) => sum + n, 0)
      acc += bucketSum
      const dtSec = Math.max(0.25, (b.endTick - b.startTick + 1) / r)
      return {
        x: Number((b.endTick / r).toFixed(2)),
        y: cumulative ? Number(acc.toFixed(1)) : Number(((bucketSum * 60) / dtSec).toFixed(1)),
      }
    })
  }
  const isCum = kind === 'output'
  return [
    {
      id: 'prodA',
      label: isCum ? '方案 A 累计产出' : '方案 A 产速(/分)',
      color: '#cbd5e1',
      dashed: true,
      points: mkProdPoints(sumA, rateA, isCum),
    },
    {
      id: 'prodB',
      label: isCum ? '方案 B 累计产出' : '方案 B 产速(/分)',
      color: '#ffe43b',
      dashed: false,
      points: mkProdPoints(sumB, rateB, isCum),
    },
  ].filter((x) => x.points.length > 0)
}

export function Comparison({
  c,
  trial,
  doc,
  result,
  frame,
  jump,
  ghostDiffEnabled = false,
  onToggleGhostDiff,
}: {
  c: Catalog
  trial: Trial
  doc: Blueprint
  result: Replay
  frame: Frame
  jump: (n: number) => void
  ghostDiffEnabled?: boolean
  onToggleGhostDiff?: (enabled: boolean, diff: EntityDiff | null) => void
}) {
  const [mode, setMode] = useState<ExperimentMode>('strict')
  const [diff, setDiff] = useState<Diff>()
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [curveKind, setCurveKind] = useState<CurveKind>('output')
  const [snapshots, setSnapshots] = useState<ComparisonSnapshot[]>([])
  const [snapLabel, setSnapLabel] = useState('')
  const [baselineSnapId, setBaselineSnapId] = useState<string>('')
  const [crossOpen, setCrossOpen] = useState(false)
  const [libA, setLibA] = useState(() => c.library.find((e) => !e.fixture)?.url ?? '')
  const [libB, setLibB] = useState(() => c.library.filter((e) => !e.fixture)[1]?.url ?? '')
  const [crossSeconds, setCrossSeconds] = useState(60)
  const [crossBusy, setCrossBusy] = useState(false)
  const [crossProgress, setCrossProgress] = useState(0)
  const [crossError, setCrossError] = useState('')
  const [crossResult, setCrossResult] = useState<WorkerCompareResult | null>(null)
  const crossAbortRef = useRef<AbortController | null>(null)

  const { original, reference, members } = trial
  const activeSnap = useMemo(
    () => snapshots.find((s) => s.id === baselineSnapId),
    [snapshots, baselineSnapId],
  )
  const baselineDoc = activeSnap?.blueprint ?? original
  const effectiveTrial = useMemo<Trial>(
    () => ({ ...trial, original: baselineDoc, mode }),
    [trial, baselineDoc, mode],
  )
  const { frame: baseline } = useFrames(reference, frame.tickNumber)

  useEffect(() => {
    void loadSnapshots('compare').then(setSnapshots).catch(() => {})
    return () => crossAbortRef.current?.abort()
  }, [])

  const composedB = useMemo(() => {
    try {
      return compose(c, effectiveTrial, doc)
    } catch {
      return doc
    }
  }, [c, effectiveTrial, doc])

  const entityDiff = useMemo(
    () => computeEntityDiff(c, baselineDoc, composedB),
    [c, baselineDoc, composedB],
  )

  useEffect(() => {
    if (ghostDiffEnabled) onToggleGhostDiff?.(true, entityDiff)
  }, [ghostDiffEnabled, entityDiff, onToggleGhostDiff])

  const controlDiffs = useMemo(() => {
    const secA = (reference.summary?.ticks ?? 0) / (reference.rate || 4)
    const secB = (result.summary?.ticks ?? 0) / (result.rate || 4)
    return diffControlVariables(c, baselineDoc, composedB, secA, secB)
  }, [c, baselineDoc, composedB, reference, result])

  const [a, b] = useMemo(
    () => [totals(reference, members), totals(result, doc.entityOrder)],
    [reference, members, result, doc],
  )
  const [left, right] = useMemo(
    () => [
      boundary(c, baselineDoc, reference, members),
      boundary(c, composedB, result, doc.entityOrder),
    ],
    [baselineDoc, composedB, c, members, reference, result, doc],
  )

  useEffect(() => {
    const abort = new AbortController()
    setDiff(undefined)
    setProgress(0)
    setError('')
    compare(c, effectiveTrial, doc, result, abort.signal, (pct) => {
      if (!abort.signal.aborted) setProgress(pct)
    }).then(
      (data) => {
        if (!abort.signal.aborted) {
          setProgress(100)
          setDiff(data)
        }
      },
      (err) => {
        if (!abort.signal.aborted) setError((err as Error).message)
      },
    )
    return () => abort.abort()
  }, [effectiveTrial, c, doc, result])

  const overlaySeries = useMemo(
    () =>
      buildOverlaySeries(
        c,
        curveKind,
        crossResult?.summaryA ?? reference.summary,
        crossResult?.summaryB ?? result.summary,
      ),
    [c, curveKind, crossResult, reference.summary, result.summary],
  )

  const scale = (60 * result.rate) / Math.max(1, result.summary?.ticks ?? 1)

  async function saveCurrentSnapshot() {
    const now = Date.now()
    const snapName = snapLabel.trim() || `${doc.name || '方案'} · ${new Date(now).toLocaleTimeString('zh-CN')}`
    const next = await saveSnapshot({
      id: 'snap-' + crypto.randomUUID(),
      groupKey: 'compare',
      name: snapName,
      createdAt: now,
      updatedAt: now,
      blueprint: composedB,
      summary: result.summary as unknown as Record<string, unknown> | undefined,
      meta: { mode, ticks: result.summary?.ticks ?? 0, rate: result.rate },
    })
    setSnapshots(next)
    setSnapLabel('')
  }

  async function removeSnapshot(id: string) {
    await deleteSnapshot(id)
    setSnapshots((prev) => prev.filter((s) => s.id !== id))
    if (baselineSnapId === id) setBaselineSnapId('')
  }

  async function runCrossCompare() {
    if (!libA || !libB) return
    crossAbortRef.current?.abort()
    const controller = new AbortController()
    crossAbortRef.current = controller
    setCrossBusy(true)
    setCrossError('')
    setCrossProgress(0)
    setCrossResult(null)
    try {
      const [rawA, rawB] = await Promise.all([
        fetch('/' + libA).then((r) => r.json()),
        fetch('/' + libB).then((r) => r.json()),
      ])
      const [normA, normB] = await Promise.all([
        new NormalizeIndustrialBlueprintMessage(rawA, 1).send(),
        new NormalizeIndustrialBlueprintMessage(rawB, 1).send(),
      ])
      const res = await compareBlueprintsInWorker({
        catalog: c,
        docA: normA.blueprint,
        docB: normB.blueprint,
        secondsA: Math.max(1, Math.min(3600, Math.round(crossSeconds || 60))),
        strictBase: false,
        signal: controller.signal,
        onProgress: (pct) => {
          if (!controller.signal.aborted) setCrossProgress(pct)
        },
      })
      if (!controller.signal.aborted) {
        setCrossResult(res)
        setCrossProgress(100)
      }
    } catch (err) {
      if (!controller.signal.aborted) setCrossError((err as Error).message)
    } finally {
      if (!controller.signal.aborted) setCrossBusy(false)
    }
  }

  function renderMetricRow(
    key: string,
    x: number | undefined,
    y: number | undefined,
    polarity: 'positive' | 'negative' = 'positive',
  ) {
    const hasBoth = x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y)
    const delta = hasBoth ? y - x : undefined
    const pct = hasBoth && Math.abs(x) > 1e-6 ? ((y - x) * 100) / Math.abs(x) : undefined
    let colorClass = 'text-slate-400'
    if (delta !== undefined && Math.abs(delta) > 1e-6) {
      const good = polarity === 'positive' ? delta > 0 : delta < 0
      colorClass = good ? 'text-emerald-400' : 'text-rose-400'
    }
    return (
      <div
        className="grid grid-cols-[1.4fr_0.85fr_0.85fr_1.15fr] items-center gap-1 border-b border-slate-800/70 py-1 text-xs last:border-b-0"
        key={key}
      >
        <span className="truncate text-slate-200" title={key}>
          {key}
        </span>
        <b className="text-right tabular-nums text-slate-300">{format(x)}</b>
        <b className="text-right tabular-nums text-slate-100">{format(y)}</b>
        <span className={'text-right tabular-nums font-medium ' + colorClass}>
          {delta !== undefined ? formatDelta(delta, pct) : '—'}
        </span>
      </div>
    )
  }

  function renderItemRows(
    prefix: string,
    x: Record<string, number>,
    y: Record<string, number>,
    factor = 1,
    polarity: 'positive' | 'negative' = 'positive',
  ) {
    return Array.from(new Set([...Object.keys(x), ...Object.keys(y)]), (id) =>
      renderMetricRow(prefix + label(c, id), (x[id] ?? 0) * factor, (y[id] ?? 0) * factor, polarity),
    )
  }

  const nonFixtures = useMemo(() => c.library.filter((e) => !e.fixture), [c.library])
  const entityDiffTotal =
    entityDiff.added.length +
    entityDiff.deleted.length +
    entityDiff.moved.length +
    entityDiff.modified.length

  return (
    <section className="analysis grid gap-3 text-slate-100" aria-label="方案对比">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">实录对比 · A 原图 / B 副本</h3>
          <p className="text-xs text-slate-400">
            {mode === 'strict'
              ? '严格拓扑模式：锁定外部初态与供电，验证纯改线收益。'
              : '自由参数模式：允许修改初态、气矿速率与供电计划并生成变更清单。'}
          </p>
        </div>
        <div className="inline-flex rounded border border-slate-700 bg-slate-900 p-0.5 text-xs">
          <button
            type="button"
            className={
              mode === 'strict'
                ? 'rounded bg-amber-400/20 px-2 py-1 font-medium text-amber-300'
                : 'rounded px-2 py-1 text-slate-400 hover:text-white'
            }
            onClick={() => setMode('strict')}
          >
            严格拓扑模式
          </button>
          <button
            type="button"
            className={
              mode === 'free'
                ? 'rounded bg-sky-400/20 px-2 py-1 font-medium text-sky-300'
                : 'rounded px-2 py-1 text-slate-400 hover:text-white'
            }
            onClick={() => setMode('free')}
          >
            自由参数模式
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => onToggleGhostDiff?.(!ghostDiffEnabled, !ghostDiffEnabled ? entityDiff : null)}
          className={
            'inline-flex items-center gap-1 rounded border px-2 py-1 font-medium ' +
            (ghostDiffEnabled
              ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-300'
              : 'border-slate-600 bg-slate-800/80 text-slate-200 hover:border-emerald-400/60')
          }
        >
          <Eye className="h-3.5 w-3.5" />
          视觉残影对比（{entityDiffTotal}）
        </button>
        <span className="text-[11px] text-slate-400">
          增 <b className="text-emerald-400">{entityDiff.added.length}</b> · 删{' '}
          <b className="text-rose-400">{entityDiff.deleted.length}</b> · 移/转{' '}
          <b className="text-sky-400">{entityDiff.moved.length}</b> · 改参{' '}
          <b className="text-amber-300">{entityDiff.modified.length}</b>
        </span>
        <button
          type="button"
          onClick={() => setCrossOpen((v) => !v)}
          className="ml-auto inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800/80 px-2 py-1 text-slate-200 hover:border-sky-400/60"
        >
          <GitCompareArrows className="h-3.5 w-3.5" />
          跨蓝图对比
        </button>
      </div>

      {controlDiffs.length > 0 && (
        <div className="rounded border border-sky-500/40 bg-sky-950/20 p-2 text-xs">
          <b className="mb-1 block text-sky-300">
            控制变量变更清单（{controlDiffs.length} 项）
          </b>
          <div className="grid max-h-36 gap-1 overflow-y-auto">
            {controlDiffs.map((d) => (
              <div
                key={d.id}
                className="grid grid-cols-[1.2fr_1fr_1fr] gap-1 border-b border-sky-500/15 pb-0.5 last:border-b-0"
              >
                <span className="truncate text-slate-200" title={d.entityLabel}>
                  {d.entityLabel} · {d.fieldLabel}
                </span>
                <span className="text-right text-slate-400">{String(d.before ?? '—')}</span>
                <span className="text-right font-medium text-sky-200">{String(d.after ?? '—')}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {crossOpen && (
        <div className="grid gap-2 rounded border border-slate-700 bg-slate-900/80 p-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-slate-200">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            蓝图库双图同条件对比（Worker 语义比对）
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <select
              aria-label="跨蓝图方案 A"
              value={libA}
              onChange={(e) => setLibA(e.target.value)}
              className="rounded border border-slate-600 bg-slate-950 px-2 py-1 text-slate-100"
            >
              {nonFixtures.map((e) => (
                <option key={e.url} value={e.url}>
                  A: {e.name}
                </option>
              ))}
            </select>
            <select
              aria-label="跨蓝图方案 B"
              value={libB}
              onChange={(e) => setLibB(e.target.value)}
              className="rounded border border-slate-600 bg-slate-950 px-2 py-1 text-slate-100"
            >
              {nonFixtures.map((e) => (
                <option key={e.url} value={e.url}>
                  B: {e.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1">
              时长
              <input
                type="number"
                min={1}
                max={3600}
                value={crossSeconds}
                onChange={(e) => setCrossSeconds(Number(e.target.value) || 60)}
                className="w-16 rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-right"
              />
              秒
            </label>
            <button
              type="button"
              onClick={() => (crossBusy ? crossAbortRef.current?.abort() : void runCrossCompare())}
              className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2.5 py-1 font-medium text-sky-200 ring-1 ring-sky-400/50 hover:bg-sky-500/30"
            >
              {crossBusy ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {crossBusy ? '停止比对' : '启动跨图对比'}
            </button>
            {crossBusy && <span className="text-sky-300">Worker 比对中 {crossProgress}%</span>}
          </div>
          {crossError && <p className="text-rose-400">{crossError}</p>}
          {crossResult && (
            <div className="rounded bg-slate-950/60 p-2 text-[11px] text-slate-200">
              已完成 {crossResult.end + 1} 帧语义比对 · 差异 {crossResult.changes} 帧（吞吐提升{' '}
              <b className="text-emerald-400">{crossResult.gainTicks}</b> / 劣化{' '}
              <b className="text-rose-400">{crossResult.lossTicks}</b> / 状态变更{' '}
              <b className="text-amber-300">{crossResult.stateChangeTicks}</b>）
            </div>
          )}
        </div>
      )}

      <div className="rounded border border-slate-700/80 bg-slate-900/60 p-2">
        <div className="grid grid-cols-[1.4fr_0.85fr_0.85fr_1.15fr] gap-1 border-b border-slate-600 pb-1 text-[11px] font-semibold text-slate-300">
          <span>指标</span>
          <span className="text-right">方案 A</span>
          <span className="text-right">方案 B</span>
          <span className="text-right">Δ 变化 (%)</span>
        </div>
        {renderMetricRow('利用率 %', a.utilisation, b.utilisation, 'positive')}
        {renderMetricRow('堵塞 台秒', a.blocked, b.blocked, 'negative')}
        {renderMetricRow('额定 kWh', a.energy, b.energy, 'negative')}
        {renderMetricRow('转出量', a.transport, b.transport, 'positive')}
        {renderItemRows('产出 ', a.produced, b.produced, 1, 'positive')}
      </div>

      {overlaySeries.length > 0 && (
        <div className="rounded border border-slate-700/80 bg-slate-900/60 p-2">
          <div className="mb-1.5 flex flex-wrap items-center gap-1 text-[11px]">
            <span className="mr-1 text-slate-400">双曲线叠加（虚线 A / 实线 B）：</span>
            {(
              [
                ['output', '累计产出'],
                ['rate', '净速率'],
                ['blocked', '堵塞台数'],
                ['warehouse', '仓库库存'],
              ] as const
            ).map(([k, txt]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCurveKind(k)}
                className={
                  curveKind === k
                    ? 'rounded bg-amber-400/20 px-1.5 py-0.5 text-amber-300 ring-1 ring-amber-400/50'
                    : 'rounded bg-slate-800 px-1.5 py-0.5 text-slate-300 hover:text-white'
                }
              >
                {txt}
              </button>
            ))}
          </div>
          <TimeSeriesChart series={overlaySeries} height={180} ariaLabel="方案对比双曲线" />
        </div>
      )}

      {!diff ? (
        <div className="grid gap-1 rounded border border-slate-700/80 bg-slate-900/60 p-2 text-xs">
          <div className="flex justify-between">
            <span>{error || '正在逐拍语义核对边界…'}</span>
            {!error && <span className="tabular-nums text-amber-300">{progress}%</span>}
          </div>
          {!error && (
            <div className="h-1.5 overflow-hidden rounded bg-slate-800">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-2 rounded border border-slate-700/80 bg-slate-900/60 p-2">
          <h3 className="text-sm font-semibold">
            {diff.end + 1} 帧 · {diff.changes ? '边界变化 ' + diff.changes + ' 帧' : '边界观测一致'}
          </h3>
          {diff.changes > 0 && (
            <p className="text-[11px] text-slate-300">
              吞吐改善 <b className="text-emerald-400">{diff.gainFrames}</b> 帧 · 吞吐劣化{' '}
              <b className="text-rose-400">{diff.lossFrames}</b> 帧 · 状态变化{' '}
              <b className="text-amber-300">{diff.stateFrames}</b> 帧
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {diff.first !== undefined && (
              <button type="button" onClick={() => jump(diff.first!)}>
                首次变化 · 第 {diff.first} 拍
              </button>
            )}
            {diff.A.first !== undefined && (
              <button type="button" onClick={() => jump(diff.A.first!)}>
                首笔跨界 · 第 {diff.A.first} 拍
              </button>
            )}
          </div>
          <div>
            {renderMetricRow('跨界次数', diff.A.events, diff.B.events, 'positive')}
            {renderItemRows('入 / 分 ', diff.A.input, diff.B.input, scale, 'positive')}
            {renderItemRows('出 / 分 ', diff.A.output, diff.B.output, scale, 'positive')}
            {renderMetricRow('外部等候 s', diff.A.waiting / result.rate, diff.B.waiting / result.rate, 'negative')}
            {renderMetricRow('外部满格 s', diff.A.full / result.rate, diff.B.full / result.rate, 'negative')}
            {renderMetricRow('断电 s', diff.A.off / result.rate, diff.B.off / result.rate, 'negative')}
            {renderMetricRow('未知 s', diff.A.unknown / result.rate, diff.B.unknown / result.rate, 'negative')}
          </div>
        </div>
      )}

      <div className="grid gap-1.5 rounded border border-slate-700/80 bg-slate-900/60 p-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <Camera className="h-3.5 w-3.5 text-amber-400" />
          <b className="text-slate-200">对比快照槽位（{snapshots.length}/5）</b>
          <input
            placeholder="快照备注名"
            value={snapLabel}
            onChange={(e) => setSnapLabel(e.target.value)}
            className="ml-auto w-32 rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-slate-100"
          />
          <button
            type="button"
            onClick={() => void saveCurrentSnapshot()}
            className="rounded border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-amber-200 hover:bg-amber-500/25"
          >
            存为快照
          </button>
        </div>
        {snapshots.length > 0 && (
          <div className="grid gap-1">
            {snapshots.map((s) => (
              <div
                key={s.id}
                className={
                  'flex items-center justify-between gap-2 rounded px-1.5 py-1 ' +
                  (baselineSnapId === s.id ? 'bg-amber-500/15 ring-1 ring-amber-400/50' : 'bg-slate-800/60')
                }
              >
                <button
                  type="button"
                  onClick={() => setBaselineSnapId(baselineSnapId === s.id ? '' : s.id)}
                  className="truncate text-left hover:text-amber-300"
                >
                  {baselineSnapId === s.id ? '● ' : ''}
                  {s.name}
                </button>
                <button
                  type="button"
                  title="删除快照"
                  onClick={() => void removeSnapshot(s.id)}
                  className="text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-400">
        时长按任一相邻外部设备或选区断电计。满格不一定受阻，无运输时无法推断外部需求。修改会改变反馈。
      </p>

      <details className="rounded border border-slate-700/80 bg-slate-900/60 p-2">
        <summary className="cursor-pointer text-xs font-medium text-slate-200">
          逐拍边界 · 第 {frame.tickNumber} 拍
        </summary>
        <div className="mt-2 grid gap-2">
          <div>
            <h4 className="mb-1 text-xs font-semibold text-slate-300">A 原图</h4>
            {baseline?.tickNumber === frame.tickNumber ? (
              <Observation c={c} doc={baselineDoc} v={left(baseline)} />
            ) : (
              <p className="text-xs text-slate-400">读取中…</p>
            )}
          </div>
          <div>
            <h4 className="mb-1 text-xs font-semibold text-slate-300">B 副本</h4>
            <Observation c={c} doc={composedB} v={right(frame)} />
          </div>
        </div>
      </details>
    </section>
  )
}
