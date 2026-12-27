import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Download,
  FileJson,
  Filter,
  GitBranch,
  RotateCcw,
  Zap,
} from 'lucide-react'
import {
  computeWindowSummary,
  forecast,
  theoreticalTotals,
  type FaultKind,
  type LogisticsSegment,
  type RunSummary,
} from '../../apis/simulation/analysis'
import type { Blueprint, Catalog, Entity } from '../../api/model'
import { TimeSeriesChart, type ChartSeries } from '../../components/TimeSeriesChart'
import { icon, label } from './catalog'
import { diagnoseAdvice, formatMajorEvents, type HighlightChain } from './advisor'
import { inferTopologicalRecipes } from './blueprints'

const titles: Record<FaultKind, string> = { blocked: '堵塞', starved: '缺料', power: '断电' }
const fmt = (n: number, digits = 2) => Number(n.toFixed(digits))
const fmtRate = (n: number) => {
  if (!Number.isFinite(n)) return '—'
  if (Math.abs(n) >= 100) return String(Math.round(n))
  return String(fmt(n, 1))
}
const SERIES_COLORS = ['#ffe43b', '#38bdf8', '#4ade80', '#f97316', '#c084fc', '#fb7185']

const list = (d: Record<string, number>, c: Catalog) =>
  Object.entries(d)
    .map(([id, n]) => label(c, id) + ' × ' + fmt(n))
    .join('、') || '无'

type TabId = '物料平衡总表' | '产能' | '大事' | '故障' | '物流' | '仓库预测'
type SortDir = 'asc' | 'desc'
type BalanceSortKey = 'item' | 'produced' | 'consumed' | 'netPerMin' | 'theoretical' | 'achievement'
type BalanceFilter = 'all' | 'netPos' | 'netNeg' | 'balanced' | 'low'

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function csvCell(v: string | number | undefined): string {
  const str = v === undefined ? '' : String(v)
  if (/[",\r\n]/.test(str)) return '"' + str.replace(/"/g, '""') + '"'
  return str
}

function buildBlueprintStub(doc: Record<string, Entity>): Blueprint {
  const entityOrder = Object.keys(doc)
  return {
    schemaVersion: 7,
    name: 'analysis-temp',
    baseId: '',
    entities: doc,
    entityOrder,
    slotLinks: [],
    priorityGroups: [],
  } as Blueprint
}

export function Analysis({
  summary: s,
  c,
  doc,
  locate,
  links,
  onHighlightChain,
  onHighlightSegment,
}: {
  summary: RunSummary
  c: Catalog
  doc: Record<string, Entity>
  locate: (id: string, tick?: number) => void
  links?: ReadonlyArray<readonly [string, string, boolean]>
  onHighlightChain?: (chain: HighlightChain | null) => void
  onHighlightSegment?: (seg: { id: string; cells: string[]; bottleneckCellId?: string } | null) => void
}) {
  const [tab, setTab] = useState<TabId>('物料平衡总表')
  const [filter, setFilter] = useState('')
  const [balanceFilter, setBalanceFilter] = useState<BalanceFilter>('all')
  const [sortKey, setSortKey] = useState<BalanceSortKey>('produced')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [limit, setLimit] = useState(24)
  const [windowRange, setWindowRange] = useState<[number, number] | null>(null)
  const [chartMode, setChartMode] = useState<'produced' | 'warehouse'>('produced')
  const [selectedSegId, setSelectedSegId] = useState<string | null>(null)
  const [eventQuery, setEventQuery] = useState('')
  const [eventBadgeFilter, setEventBadgeFilter] = useState('')

  const rate = s.rate || 4
  const fullDuration = s.ticks / rate
  const activeStart = windowRange ? Math.max(0, Math.min(windowRange[0], fullDuration)) : 0
  const activeEnd = windowRange ? Math.max(activeStart, Math.min(windowRange[1], fullDuration)) : fullDuration
  const isWindowed =
    windowRange !== null && (activeStart > 0.25 || activeEnd < Math.max(0, fullDuration - 0.25))

  const winSummary = useMemo(
    () => computeWindowSummary(s, activeStart, activeEnd),
    [s, activeStart, activeEnd],
  )
  const duration = isWindowed ? winSummary.durationSeconds : fullDuration

  const name = (id: string) => label(c, doc[id]?.definitionId) + ' · ' + id

  const docStub = useMemo(() => buildBlueprintStub(doc), [doc])
  const theoretical = useMemo(() => {
    const base = theoreticalTotals(c, docStub)
    const inferred = inferTopologicalRecipes(c, docStub)
    const producedPerMin: Record<string, number> = { ...base.producedPerMin }
    const inferredKeys = new Set<string>()
    for (const out of inferred.outputs) {
      if (out.inferred && (producedPerMin[out.itemId] ?? 0) === 0 && out.perMin > 0) {
        producedPerMin[out.itemId] = out.perMin
        inferredKeys.add(out.itemId)
      }
    }
    return {
      producedPerMin,
      consumedPerMin: base.consumedPerMin,
      inferredKeys,
    }
  }, [c, doc, docStub])

  const advice = useMemo(() => diagnoseAdvice(c, doc, s, links), [c, doc, s, links])
  const events = useMemo(() => formatMajorEvents(c, doc, s), [c, doc, s])

  const adviceByEntity = useMemo(() => {
    const map = new Map<string, (typeof advice)[number]>()
    for (const a of advice) {
      if (a.entityId && !map.has(a.entityId)) map.set(a.entityId, a)
    }
    return map
  }, [advice])

  // Exact 0-error sums from summary.produced / summary.consumed in full mode
  const balanceRows = useMemo(() => {
    const prod = isWindowed ? winSummary.produced : s.produced
    const cons = isWindowed ? winSummary.consumed : s.consumed
    const itemIds = new Set([
      ...Object.keys(prod),
      ...Object.keys(cons),
      ...Object.keys(theoretical.producedPerMin),
    ])
    const q = filter.trim().toLowerCase()
    const rows = Array.from(itemIds, (itemId) => {
      const totalProduced = prod[itemId] ?? 0
      const totalConsumed = cons[itemId] ?? 0
      const netPerMin = duration > 0 ? ((totalProduced - totalConsumed) * 60) / duration : 0
      const actualPerMin = duration > 0 ? (totalProduced * 60) / duration : 0
      const theoPerMin = theoretical.producedPerMin[itemId] ?? 0
      const achievement = theoPerMin > 0 ? (actualPerMin * 100) / theoPerMin : undefined
      const isInferred = theoretical.inferredKeys.has(itemId)
      return {
        itemId,
        label: label(c, itemId),
        produced: totalProduced,
        consumed: totalConsumed,
        netPerMin,
        actualPerMin,
        theoPerMin,
        achievement,
        isInferred,
      }
    }).filter((r) => {
      if (q && !(r.label + ' ' + r.itemId).toLowerCase().includes(q)) return false
      if (balanceFilter === 'netPos') return r.netPerMin > 0.01
      if (balanceFilter === 'netNeg') return r.netPerMin < -0.01
      if (balanceFilter === 'balanced') return Math.abs(r.netPerMin) <= 0.01
      if (balanceFilter === 'low') return r.achievement !== undefined && r.achievement < 80
      return true
    })

    const dir = sortDir === 'asc' ? 1 : -1
    rows.sort((a, b) => {
      if (sortKey === 'item') return a.label.localeCompare(b.label, 'zh-CN') * dir
      const getVal = (r: (typeof rows)[number]) =>
        sortKey === 'theoretical' ? r.theoPerMin : r[sortKey]
      const va = getVal(a) ?? -1
      const vb = getVal(b) ?? -1
      return (va - vb) * dir || a.label.localeCompare(b.label, 'zh-CN')
    })
    return rows
  }, [s, winSummary, isWindowed, duration, theoretical, filter, balanceFilter, sortKey, sortDir, c])

  const records = useMemo(
    () =>
      Object.entries(s.machines).filter(
        ([id]) => doc[id] && name(id).toLowerCase().includes(filter.trim().toLowerCase()),
      ),
    [s, filter, doc],
  )
  const producers = useMemo(
    () => records.filter(([, m]) => m.producer).sort((a, b) => b[1].blocked - a[1].blocked || b[1].active - a[1].active),
    [records],
  )

  // Longest blocked producer for quick bottleneck summary (keeps /堵塞 Xs/ immediately visible on default tab)
  const topBlocked = useMemo(() => {
    let bestId = ''
    let bestTicks = 0
    for (const [id, m] of Object.entries(s.machines)) {
      if (m.blocked > bestTicks) {
        bestTicks = m.blocked
        bestId = id
      }
    }
    return bestId ? { id: bestId, seconds: bestTicks / rate } : null
  }, [s.machines, rate])

  // Faults sorted by impactScore descending, paired with event duration/occurrences
  const faultEpisodes = useMemo(() => {
    const map = new Map<string, { endTick?: number; occurrences: number }>()
    for (const ev of s.events ?? []) {
      if (!ev.entityId) continue
      const kind: FaultKind | null =
        ev.kind === 'block-start' ? 'blocked' : ev.kind === 'power-loss' ? 'power' : null
      if (!kind) continue
      const k = ev.entityId + '\0' + kind
      const prev = map.get(k)
      const occ = Math.max(ev.occurrences ?? 1, (prev?.occurrences ?? 0) + (prev ? 0 : 1))
      map.set(k, {
        endTick: ev.endTick ?? prev?.endTick,
        occurrences: occ,
      })
    }
    return map
  }, [s.events])

  const faults = useMemo(() => {
    return records
      .flatMap(([id, m]) =>
        (Object.keys(m.faults) as FaultKind[]).map((kind) => {
          const f = m.faults[kind]!
          const adv = adviceByEntity.get(id)
          const ep = faultEpisodes.get(id + '\0' + kind)
          const sec = m[kind] / rate
          const weight = kind === 'power' ? 1.5 : kind === 'blocked' ? 1.2 : 1
          const impactScore = adv?.impactScore ?? Number((sec * weight * Math.max(1, f.path.length)).toFixed(2))
          return {
            id,
            kind,
            amount: m[kind],
            seconds: sec,
            tick: f.tick,
            endTick: ep?.endTick,
            occurrences: ep?.occurrences ?? 1,
            path: f.path,
            impactScore,
            lostItemId: adv?.lostItemId,
            lostAmount: adv?.lostAmount,
            lostPct: adv?.lostPct,
            fix: adv?.fix,
            chain: adv?.highlightChain ?? { rootId: id, nodeIds: f.path, tick: f.tick },
          }
        }),
      )
      .sort((a, b) => b.impactScore - a.impactScore || a.tick - b.tick)
  }, [records, adviceByEntity, faultEpisodes, rate])

  // Aggregated LogisticsSegment rows (50-cell belt = 1 segment row)
  const segments = useMemo<LogisticsSegment[]>(() => {
    const q = filter.trim().toLowerCase()
    const base = isWindowed ? winSummary.segments : (s.segments ?? [])
    return base
      .filter((seg) => {
        if (!q) return true
        return (
          seg.id.toLowerCase().includes(q) ||
          seg.bottleneckCellId.toLowerCase().includes(q) ||
          seg.cells.some((cid) => cid.toLowerCase().includes(q) || name(cid).toLowerCase().includes(q))
        )
      })
      .slice()
      .sort((a, b) => b.peakLoadPct - a.peakLoadPct || b.avgLoadPct - a.avgLoadPct)
  }, [s.segments, winSummary.segments, isWindowed, filter, doc])

  const fallbackWires = useMemo(
    () =>
      records
        .filter(([, m]) => m.capacity)
        .sort((a, b) => b[1].transport / b[1].capacity! - a[1].transport / a[1].capacity!),
    [records],
  )

  const warehouseItems = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return Object.entries(s.warehouse)
      .filter(([id]) => !q || (label(c, id) + id).toLowerCase().includes(q))
      .sort((a, b) => {
        const fa = winSummary.warehouseForecast[a[0]]
        const fb = winSummary.warehouseForecast[b[0]]
        return (fa?.etaSeconds ?? Infinity) - (fb?.etaSeconds ?? Infinity) || b[1].count - a[1].count
      })
  }, [s.warehouse, winSummary.warehouseForecast, filter, c])

  // Energy breakdown per device type (includes gas_pump_1!)
  const energyStats = useMemo(() => {
    const byType = new Map<string, { defId: string; count: number; energy: number }>()
    let totalEnergy = 0
    for (const [id, m] of Object.entries(s.machines)) {
      const defId = doc[id]?.definitionId
      if (!defId || m.energy <= 0) continue
      totalEnergy += m.energy
      const cur = byType.get(defId) ?? { defId, count: 0, energy: 0 }
      cur.count++
      cur.energy += m.energy
      byType.set(defId, cur)
    }
    const rows = Array.from(byType.values())
      .map((r) => ({ ...r, sharePct: totalEnergy > 0 ? (r.energy * 100) / totalEnergy : 0 }))
      .sort((a, b) => b.energy - a.energy)
    const totalProducedUnits = Object.values(s.produced).reduce((sum, n) => sum + n, 0)
    const unitEnergy = totalProducedUnits > 0 ? (s.energy * 1000) / totalProducedUnits : 0
    return { rows, totalEnergy, totalProducedUnits, unitEnergy }
  }, [s.machines, s.produced, s.energy, doc])

  // TimeSeriesChart series (up to 6 items)
  const chartSeries = useMemo<ChartSeries[]>(() => {
    const buckets = s.buckets ?? []
    if (!buckets.length) return []
    if (chartMode === 'produced') {
      const topItems = Object.entries(s.produced)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([id]) => id)
      return topItems.map((itemId, idx) => ({
        id: itemId,
        label: label(c, itemId),
        color: SERIES_COLORS[idx % SERIES_COLORS.length],
        points: buckets.map((b) => {
          const dtSec = Math.max(0.25, (b.endTick - b.startTick + 1) / rate)
          return {
            x: Number((b.endTick / rate).toFixed(2)),
            y: Number((((b.produced[itemId] ?? 0) * 60) / dtSec).toFixed(2)),
          }
        }),
      }))
    }
    const whKeys = Object.entries(s.warehouse)
      .filter(([, w]) => !w.infinite)
      .sort((a, b) => Math.abs(b[1].count - b[1].start) - Math.abs(a[1].count - a[1].start))
      .slice(0, 6)
      .map(([id]) => id)
    return whKeys.map((itemId, idx) => ({
      id: itemId,
      label: label(c, itemId),
      color: SERIES_COLORS[idx % SERIES_COLORS.length],
      points: buckets
        .filter((b) => Object.hasOwn(b.warehouseStock, itemId))
        .map((b) => ({
          x: Number((b.endTick / rate).toFixed(2)),
          y: b.warehouseStock[itemId],
        })),
    }))
  }, [s.buckets, s.produced, s.warehouse, chartMode, rate, c])

  function toggleSort(key: BalanceSortKey) {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir(key === 'item' ? 'asc' : 'desc')
    }
  }

  function exportCsv() {
    const header = ['物品ID', '物品名称', '总产出', '总消耗', '净速率(件/分)', '理论上限(件/分)', '达成率(%)', '推导标记']
    const lines = [header.map(csvCell).join(',')]
    for (const r of balanceRows) {
      lines.push(
        [
          r.itemId,
          r.label,
          r.produced,
          r.consumed,
          fmt(r.netPerMin, 2),
          r.theoPerMin > 0 ? fmt(r.theoPerMin, 2) : '',
          r.achievement !== undefined ? fmt(r.achievement, 1) : '',
          r.isInferred ? '拓扑推导理论值' : '显式配置',
        ]
          .map(csvCell)
          .join(','),
      )
    }
    const stamp = Math.round(fullDuration)
    downloadTextFile(
      `aic-material-balance-${stamp}s.csv`,
      '\uFEFF' + lines.join('\r\n'),
      'text/csv;charset=utf-8',
    )
  }

  function exportJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      window: isWindowed ? { startSec: activeStart, endSec: activeEnd } : null,
      durationSeconds: duration,
      energyKwh: s.energy,
      droppedEventsCount: s.droppedEventsCount ?? 0,
      materialBalance: balanceRows,
      segments,
      energyByDeviceType: energyStats.rows,
      advice,
      events,
      warehouseForecast: winSummary.warehouseForecast,
    }
    downloadTextFile(
      `aic-analysis-${Math.round(fullDuration)}s.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
    )
  }

  function renderSortIcon(key: BalanceSortKey) {
    if (sortKey !== key) return null
    return sortDir === 'asc' ? <ArrowUp className="inline h-3 w-3" /> : <ArrowDown className="inline h-3 w-3" />
  }

  const tabs: TabId[] = ['物料平衡总表', '产能', '大事', '故障', '物流', '仓库预测']
  const listCount =
    tab === '物料平衡总表'
      ? balanceRows.length
      : tab === '产能'
        ? producers.length
        : tab === '大事'
          ? events.length
          : tab === '故障'
            ? faults.length
            : tab === '物流'
              ? segments.length || fallbackWires.length
              : warehouseItems.length

  return (
    <section className="grid gap-3 py-3 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold tracking-tight text-slate-100">
            全程分析 · {fmt(fullDuration, 1)} s
          </h3>
          <p className="text-xs text-slate-400">
            累计供电需求 {Number(s.energy.toFixed(5))} kWh
            {topBlocked && topBlocked.seconds > 0 && (
              <span className="ml-2 text-amber-300">
                · 峰值堵塞 {fmt(topBlocked.seconds, 1)}s（堵塞 {Math.round(topBlocked.seconds)}s）
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1 rounded border border-slate-600/80 bg-slate-800/80 px-2 py-1 text-xs font-medium text-slate-100 hover:border-amber-400/70 hover:text-amber-300"
            title="导出 UTF-8 BOM CSV，Excel 打开中文无乱码"
          >
            <Download className="h-3.5 w-3.5" />
            导出 CSV
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="inline-flex items-center gap-1 rounded border border-slate-600/80 bg-slate-800/80 px-2 py-1 text-xs font-medium text-slate-100 hover:border-sky-400/70 hover:text-sky-300"
          >
            <FileJson className="h-3.5 w-3.5" />
            导出 JSON 报告
          </button>
        </div>
      </div>

      {(s.droppedEventsCount ?? 0) > 0 && (
        <div
          role="status"
          className="flex items-center gap-2 rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>已省略 {s.droppedEventsCount} 条低优先级事件</span>
        </div>
      )}

      {advice.slice(0, 2).map((a) => (
        <button
          type="button"
          key={a.id}
          onClick={() => {
            if (a.highlightChain) onHighlightChain?.(a.highlightChain)
            if (a.entityId) locate(a.entityId, a.tick)
          }}
          className={'adviceCard w-full text-left ' + a.level}
        >
          <div className="row justify-between">
            <b>{a.title}</b>
            <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
              {a.highlightChain && <GitBranch className="h-3 w-3" />}
              {a.entityId ? '定位链路' : ''}
            </span>
          </div>
          <p>{a.cause}</p>
          {a.lostAmount !== undefined && a.lostAmount > 0 && (
            <small className="block text-rose-300">
              量化损失：{a.lostItemId ? label(c, a.lostItemId) + ' ' : ''}少产约 {fmt(a.lostAmount, 1)} 件
              {a.lostPct !== undefined ? `（${fmt(a.lostPct, 1)}%）` : ''}
            </small>
          )}
          <small className="adviceFix">建议：{a.fix}</small>
        </button>
      ))}

      {chartSeries.length > 0 && (
        <div className="rounded-md border border-slate-700/80 bg-slate-900/70 p-2.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className={
                  chartMode === 'produced'
                    ? 'rounded bg-amber-400/20 px-2 py-0.5 font-medium text-amber-300 ring-1 ring-amber-400/50'
                    : 'rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:text-white'
                }
                onClick={() => setChartMode('produced')}
              >
                产速曲线（件/分）
              </button>
              <button
                type="button"
                className={
                  chartMode === 'warehouse'
                    ? 'rounded bg-sky-400/20 px-2 py-0.5 font-medium text-sky-300 ring-1 ring-sky-400/50'
                    : 'rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:text-white'
                }
                onClick={() => setChartMode('warehouse')}
              >
                仓库曲线（件）
              </button>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <span>稳态区间</span>
              <input
                type="number"
                aria-label="稳态起始秒"
                min={0}
                max={Math.floor(fullDuration)}
                value={Math.round(activeStart)}
                onChange={(e) => setWindowRange([Math.max(0, Number(e.target.value) || 0), activeEnd])}
                className="w-14 rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-right text-slate-100"
              />
              <span>–</span>
              <input
                type="number"
                aria-label="稳态结束秒"
                min={0}
                max={Math.ceil(fullDuration)}
                value={Math.round(activeEnd)}
                onChange={(e) =>
                  setWindowRange([activeStart, Math.min(fullDuration, Number(e.target.value) || fullDuration)])
                }
                className="w-14 rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-right text-slate-100"
              />
              <span>s</span>
              {isWindowed && (
                <button
                  type="button"
                  onClick={() => setWindowRange(null)}
                  className="inline-flex items-center gap-0.5 rounded border border-slate-600 px-1.5 py-0.5 text-slate-300 hover:text-white"
                  title="恢复全程统计"
                >
                  <RotateCcw className="h-3 w-3" />
                  全程
                </button>
              )}
            </div>
          </div>
          <TimeSeriesChart
            series={chartSeries}
            height={190}
            unit={chartMode === 'produced' ? '/分' : '件'}
            windowRange={isWindowed ? [activeStart, activeEnd] : null}
            onSelectWindow={(range) => setWindowRange(range)}
            ariaLabel="稳态区间分析曲线"
          />
          {isWindowed && (
            <p className="mt-1 text-[11px] text-amber-300">
              当前为稳态区间 [{fmt(activeStart, 1)}s – {fmt(activeEnd, 1)}s]（时长 {fmt(duration, 1)}s）重算结果；
              平均功耗 {fmt(winSummary.avgPowerKw, 1)} kW，平均堵塞台数 {fmt(winSummary.avgBlockedMachines, 2)}。
            </p>
          )}
        </div>
      )}

      <div className="analysisTabs">
        {tabs.map((t) => (
          <button
            type="button"
            key={t}
            className={tab === t ? 'activeTab' : ''}
            onClick={() => {
              setTab(t)
              setFilter('')
              setLimit(24)
            }}
          >
            {t}
            {t === '大事' && events.length > 0 ? `·${events.length}` : ''}
          </button>
        ))}
      </div>

      {tab !== '大事' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            placeholder={
              tab === '仓库预测' || tab === '物料平衡总表'
                ? '按物品名称或 ID 筛选'
                : tab === '物流'
                  ? '按干线或单元 ID 筛选'
                  : '设备名称或 ID'
            }
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="min-w-[160px] flex-1"
          />
          {tab === '物料平衡总表' && (
            <div className="flex items-center gap-1 text-[11px]">
              <Filter className="h-3 w-3 text-slate-400" />
              {(
                [
                  ['all', '全部'],
                  ['netPos', '净产'],
                  ['netNeg', '净耗'],
                  ['balanced', '平衡'],
                  ['low', '达成<80%'],
                ] as const
              ).map(([k, txt]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setBalanceFilter(k)}
                  className={
                    balanceFilter === k
                      ? 'rounded bg-amber-400/20 px-1.5 py-0.5 text-amber-300 ring-1 ring-amber-400/50'
                      : 'rounded bg-slate-800 px-1.5 py-0.5 text-slate-300 hover:text-white'
                  }
                >
                  {txt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!listCount && <p className="text-xs text-slate-400">暂无记录</p>}

      {tab === '物料平衡总表' && (
        <div className="grid gap-2">
          <div className="overflow-x-auto rounded border border-slate-700/80 bg-slate-900/60">
            <div className="grid min-w-[440px] grid-cols-[1.5fr_0.8fr_0.8fr_0.9fr_0.9fr_0.8fr] items-center gap-1 border-b border-slate-700 bg-slate-800/80 px-2 py-1.5 text-[11px] font-semibold text-slate-300">
              <button type="button" className="text-left hover:text-amber-300" onClick={() => toggleSort('item')}>
                物品 {renderSortIcon('item')}
              </button>
              <button type="button" className="text-right hover:text-amber-300" onClick={() => toggleSort('produced')}>
                总产出 {renderSortIcon('produced')}
              </button>
              <button type="button" className="text-right hover:text-amber-300" onClick={() => toggleSort('consumed')}>
                总消耗 {renderSortIcon('consumed')}
              </button>
              <button type="button" className="text-right hover:text-amber-300" onClick={() => toggleSort('netPerMin')}>
                净速率/分 {renderSortIcon('netPerMin')}
              </button>
              <button type="button" className="text-right hover:text-amber-300" onClick={() => toggleSort('theoretical')}>
                理论上限 {renderSortIcon('theoretical')}
              </button>
              <button type="button" className="text-right hover:text-amber-300" onClick={() => toggleSort('achievement')}>
                达成率% {renderSortIcon('achievement')}
              </button>
            </div>
            {balanceRows.slice(0, limit).map((r) => (
              <div
                key={r.itemId}
                className="blockrow grid min-w-[440px] grid-cols-[1.5fr_0.8fr_0.8fr_0.9fr_0.9fr_0.8fr] items-center gap-1 border-b border-slate-800/80 px-2 py-1.5 text-xs last:border-b-0"
              >
                <span className="flex items-center gap-1.5 truncate" title={r.itemId}>
                  <img width="18" height="18" alt="" src={icon(c, r.itemId)} className="shrink-0" />
                  <span className="truncate">{r.label}</span>
                  {r.isInferred && (
                    <span
                      className="shrink-0 rounded bg-sky-500/20 px-1 text-[10px] text-sky-300"
                      title="拓扑推导理论值"
                    >
                      推导
                    </span>
                  )}
                </span>
                <span className="text-right tabular-nums text-emerald-300">{fmt(r.produced, 2)}</span>
                <span className="text-right tabular-nums text-slate-300">{fmt(r.consumed, 2)}</span>
                <span
                  className={
                    'text-right tabular-nums font-medium ' +
                    (r.netPerMin > 0.01 ? 'text-emerald-400' : r.netPerMin < -0.01 ? 'text-rose-400' : 'text-slate-400')
                  }
                >
                  {r.netPerMin > 0 ? '+' : ''}
                  {fmtRate(r.netPerMin)}
                </span>
                <span
                  className="text-right tabular-nums text-slate-300"
                  title={r.isInferred ? '拓扑推导理论值' : '显式配置理论上限'}
                >
                  {r.theoPerMin > 0 ? fmtRate(r.theoPerMin) : '—'}
                </span>
                <span
                  className={
                    'text-right tabular-nums font-medium ' +
                    (r.achievement === undefined
                      ? 'text-slate-500'
                      : r.achievement >= 95
                        ? 'text-emerald-400'
                        : r.achievement >= 70
                          ? 'text-amber-300'
                          : 'text-rose-400')
                  }
                >
                  {r.achievement !== undefined ? `${fmt(r.achievement, 1)}%` : '—'}
                </span>
              </div>
            ))}
          </div>

          {energyStats.rows.length > 0 && (
            <div className="rounded border border-slate-700/80 bg-slate-900/60 p-2.5">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-200">
                  <Zap className="h-3.5 w-3.5 text-amber-400" />
                  能耗分布（按设备类型）
                </span>
                <span className="text-slate-400">
                  单位产出能耗 {energyStats.unitEnergy > 0 ? `${fmt(energyStats.unitEnergy, 2)} Wh/件` : '—'}
                </span>
              </div>
              <div className="grid gap-1.5">
                {energyStats.rows.slice(0, 8).map((row) => (
                  <div key={row.defId} className="grid grid-cols-[120px_1fr_74px] items-center gap-2 text-[11px]">
                    <span className="truncate text-slate-300" title={row.defId}>
                      {label(c, row.defId)} ×{row.count}
                    </span>
                    <div className="h-2 overflow-hidden rounded bg-slate-800">
                      <div
                        className="h-full rounded bg-amber-400/80"
                        style={{ width: `${Math.min(100, Math.max(1, row.sharePct))}%` }}
                      />
                    </div>
                    <span className="text-right tabular-nums text-slate-300">{fmt(row.sharePct, 1)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {theoretical.inferredKeys.size > 0 && (
            <p className="text-[11px] text-sky-300">
              注：标注「推导」的理论上限来自静态前向拓扑推导（拓扑推导理论值）。
            </p>
          )}
        </div>
      )}

      {tab === '大事' && (() => {
        const q = (eventQuery || filter).trim().toLowerCase()
        const badges = Array.from(new Set(events.map((e) => e.badge)))
        const visibleEvents = events.filter((ev) => {
          if (eventBadgeFilter && ev.badge !== eventBadgeFilter) return false
          if (!q) return true
          return [ev.badge, ev.title, ev.detail, ev.entityId].join(' ').toLowerCase().includes(q)
        })
        return (
        <>
          <p className="text-xs text-slate-400">记录地区停电、备用供电、爆仓、断供、满箱、首堵与首产等重大事件。</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="搜索重大事件"
              placeholder="搜索事件、设备、物料或坐标"
              value={eventQuery}
              onChange={(e) => setEventQuery(e.target.value)}
              className="min-w-[180px] flex-1 rounded border border-slate-600/80 bg-slate-900/80 px-2.5 py-1 text-xs text-slate-100 placeholder:text-slate-500"
            />
            <select
              aria-label="筛选事件类型"
              value={eventBadgeFilter}
              onChange={(e) => setEventBadgeFilter(e.target.value)}
              className="rounded border border-slate-600/80 bg-slate-900/80 px-2 py-1 text-xs text-slate-100"
            >
              <option value="">全部类型（{events.length}）</option>
              {badges.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </div>
          {!visibleEvents.length && (
            <p className="rounded border border-slate-700/60 bg-slate-900/50 px-3 py-2 text-xs text-slate-400">
              没有匹配的事件记录
            </p>
          )}
          {visibleEvents.slice(0, limit).map((ev, i) => (
            <div className={'blockrow eventRow ' + ev.level} key={ev.tick + '-' + ev.badge + '-' + i}>
              <div className="row justify-between">
                <span className={'eventBadge ' + ev.level}>{ev.badge}</span>
                <b>{ev.seconds} s</b>
                {ev.occurrences && ev.occurrences > 1 && (
                  <span className="rounded bg-slate-800 px-1.5 text-[10px] text-slate-300">
                    共 {ev.occurrences} 次
                  </span>
                )}
                {ev.entityId && (
                  <button
                    type="button"
                    className="adviceJump ml-auto"
                    onClick={() => locate(ev.entityId!, ev.tick)}
                  >
                    跳至现场
                  </button>
                )}
              </div>
              <strong>{ev.title}</strong>
              <p>{ev.detail}</p>
            </div>
          ))}
          {advice.length > 2 && (
            <>
              <h3 className="text-sm font-semibold text-slate-200">更多优化建议</h3>
              {advice.slice(2).map((a) => (
                <button
                  type="button"
                  key={a.id}
                  onClick={() => {
                    if (a.highlightChain) onHighlightChain?.(a.highlightChain)
                    if (a.entityId) locate(a.entityId, a.tick)
                  }}
                  className={'adviceCard w-full text-left ' + a.level}
                >
                  <div className="row justify-between">
                    <b>{a.title}</b>
                    {a.entityId && <span className="adviceJump">定位</span>}
                  </div>
                  <p>{a.cause}</p>
                  <small className="adviceFix">建议：{a.fix}</small>
                </button>
              ))}
            </>
          )}
        </>
        )
      })()}

      {tab === '产能' &&
        producers.slice(0, limit).map(([id, m]) => {
          const e = doc[id]
          const configured = Object.values((e.config.channelRecipes ?? {}) as Record<string, string>)
          const recipeIds = new Set([...configured, ...Object.keys(m.recipes)])
          const recipes = c.recipeDefinitions.filter(
            (r) =>
              recipeIds.has(r.id) &&
              (r.ownerDeviceId ?? r.machineId) === e.definitionId &&
              r.outputs.length > 0,
          )
          const isGasPump = e.definitionId === 'gas_pump_1'
          return (
            <div className="blockrow" key={id}>
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => locate(id)}>
                  {name(id)}
                </button>
                {isGasPump && (
                  <span className="rounded bg-cyan-500/20 px-1.5 text-[10px] text-cyan-300">气矿采集</span>
                )}
              </div>
              <p>
                实际产出 / 分　
                {list(
                  Object.fromEntries(
                    Object.entries(m.produced).map(([i, n]) => [i, (60 * n) / (fullDuration || 1)]),
                  ),
                  c,
                )}
              </p>
              {recipes.length ? (
                recipes.map((r) => (
                  <p key={r.id}>
                    配方理论 / 分　
                    {r.outputs
                      .map((o) => label(c, o.itemId) + ' × ' + fmt((60 * o.amount) / r.durationSeconds))
                      .join('、')}
                  </p>
                ))
              ) : (
                <p>{isGasPump ? '按气矿点速率采集' : '尚无可核对配方'}</p>
              )}
              <p>
                利用率 {fmt((100 * m.active) / (s.ticks || 1))}% · 耗料 {list(m.consumed, c)} · 能耗{' '}
                {fmt(m.energy, 4)} kWh
              </p>
              <p>
                缺料 {m.starved / rate}s　堵塞 {m.blocked / rate}s　断电 {m.power / rate}s
              </p>
            </div>
          )
        })}

      {tab === '故障' && (
        <>
          <p className="text-xs text-slate-400">按影响权重排序，点击诊断卡片高亮关联路径并跳至首发拍。</p>
          {faults.slice(0, limit).map((f) => (
            <div className="blockrow" key={f.id + f.kind}>
              <button
                type="button"
                onClick={() => {
                  onHighlightChain?.(f.chain)
                  locate(f.id, f.tick)
                }}
                className="w-full text-left font-medium hover:text-amber-300"
              >
                {titles[f.kind]} · 第 {f.tick} 拍 · {name(f.id)}
              </button>
              <p className="text-xs text-slate-300">
                累计 {f.seconds} 秒 · 权重 {f.impactScore}
                {f.endTick !== undefined && f.endTick > f.tick
                  ? ` · 区间 ${(f.tick / rate).toFixed(1)}s–${(f.endTick / rate).toFixed(1)}s`
                  : ''}
                {f.occurrences > 1 ? ` · 共发生 ${f.occurrences} 次` : ''}
              </p>
              {f.lostAmount !== undefined && f.lostAmount > 0 && (
                <p className="text-xs text-rose-300">
                  预计损失：{f.lostItemId ? label(c, f.lostItemId) + ' ' : ''}约 {fmt(f.lostAmount, 1)} 件
                  {f.lostPct !== undefined ? `（${fmt(f.lostPct, 1)}%）` : ''}
                </p>
              )}
              {f.fix && <p className="text-[11px] text-amber-200/90">建议：{f.fix}</p>}
              {f.path.length > 1 && (
                <details>
                  <summary>
                    {f.kind === 'blocked' ? '下游' : '上游'} · {f.path.length - 1} 个节点
                  </summary>
                  {f.path.slice(1).map((k) => (
                    <button
                      type="button"
                      key={k}
                      disabled={!doc[k]}
                      onClick={() => {
                        onHighlightChain?.(f.chain)
                        locate(k, f.tick)
                      }}
                    >
                      {name(k)}
                    </button>
                  ))}
                </details>
              )}
            </div>
          ))}
        </>
      )}

      {tab === '物流' && (
        <>
          <p className="text-xs text-slate-400">
            连续同介质干线已聚合（显示均值与 15 秒滑动窗口峰值负载率），点击高亮整段并定位最堵格。
          </p>
          {segments.length > 0
            ? segments.slice(0, limit).map((seg) => {
                const avgRate = duration > 0 ? (seg.totalMoved * 60) / duration : 0
                const isSelected = selectedSegId === seg.id
                return (
                  <div
                    className={
                      'blockrow cursor-pointer transition-colors ' +
                      (isSelected ? 'ring-1 ring-amber-400/80' : '')
                    }
                    key={seg.id}
                  >
                    <button
                      type="button"
                      className="w-full text-left"
                      onClick={() => {
                        setSelectedSegId(seg.id)
                        onHighlightSegment?.({
                          id: seg.id,
                          cells: seg.cells,
                          bottleneckCellId: seg.stallTicks ? seg.bottleneckCellId : undefined,
                        })
                        locate(seg.bottleneckCellId || seg.cells[0])
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-100">
                          {seg.pipe ? '管道干线' : '传送带干线'} · {seg.cells.length} 格
                        </span>
                        <span className="text-[11px] text-slate-400">{seg.stallTicks ? '疑似受阻 ' + seg.bottleneckCellId : '入口 ' + seg.cells[0]}</span>
                      </div>
                      <p className={seg.peakLoadPct >= 95 ? 'warn' : 'text-xs text-slate-300'}>
                        {fmt(avgRate)} / {fmt(seg.capacityPerMin)} 每分 · 均值 {fmt(seg.avgLoadPct, 1)}% · 峰值{' '}
                        {fmt(seg.peakLoadPct, 1)}% {seg.peakLoadPct >= 95 ? '瓶颈候选' : ''}
                      </p>
                    </button>
                  </div>
                )
              })
            : fallbackWires.slice(0, limit).map(([id, m]) => {
                const r = (m.transport * 60) / (duration || 1)
                const load = (100 * r) / m.capacity!
                return (
                  <div className="blockrow" key={id}>
                    <button type="button" onClick={() => locate(id)}>
                      {name(id)}
                    </button>
                    <p className={load >= 95 ? 'warn' : ''}>
                      {fmt(r)} / {fmt(m.capacity!)} 每分 · {fmt(load)}% {load >= 95 ? '瓶颈候选' : ''}
                    </p>
                  </div>
                )
              })}
        </>
      )}

      {tab === '仓库预测' && (
        <>
          <p className="text-xs text-slate-400">
            {isWindowed
              ? `基于稳态区间 [${fmt(activeStart, 1)}s–${fmt(activeEnd, 1)}s] 最小二乘线性回归外推。`
              : '按全程最小二乘线性回归外推，至少观察 60 秒。'}
          </p>
          {warehouseItems.slice(0, limit).map(([id, w]) => {
            const wf = winSummary.warehouseForecast[id]
            const fallbackPr = forecast(w, fullDuration)
            const text = wf ? wf.text : fallbackPr.text
            const net = wf ? wf.netPerMin : fallbackPr.net
            return (
              <div className="blockrow" key={id}>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium">
                    <img width="18" height="18" alt="" src={icon(c, id)} />
                    {label(c, id)} × {fmt(wf?.endCount ?? w.count)}
                    {w.cap !== undefined && !w.infinite && (
                      <span className="text-[11px] text-slate-400">/ {w.cap}</span>
                    )}
                  </span>
                  {wf?.r2 !== undefined && !w.infinite && (
                    <span className="rounded bg-slate-800 px-1.5 text-[10px] text-sky-300">
                      R² = {fmt(wf.r2, 3)}
                    </span>
                  )}
                </div>
                <p>
                  {!w.infinite && net !== undefined ? `净 ${net > 0 ? '+' : ''}${fmt(net, 1)} / 分 · ` : ''}
                  {text}
                </p>
              </div>
            )
          })}
        </>
      )}

      {listCount > limit && (
        <button type="button" onClick={() => setLimit(limit + 24)}>
          显示更多 · 共 {listCount}
        </button>
      )}
      <h3 className="text-sm font-semibold text-slate-300">当前区间</h3>
    </section>
  )
}
