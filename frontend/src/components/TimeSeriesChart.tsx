import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { RotateCcw, Target, X } from 'lucide-react'

export type ChartPoint = {
  x: number
  y: number
}

export type ChartSeries = {
  id: string
  label: string
  color: string
  dashed?: boolean
  points: ChartPoint[]
}

export type TimeSeriesChartProps = {
  series: ChartSeries[]
  xLabel?: string
  yLabel?: string
  unit?: string
  height?: number
  windowRange?: [number, number] | null
  onSelectWindow?: (range: [number, number] | null) => void
  ariaLabel?: string
  formatX?: (x: number) => string
  formatY?: (y: number) => string
}

const MAX_VISIBLE_SERIES = 6
const MARGIN = { top: 18, right: 20, bottom: 38, left: 58 }

function niceStep(range: number, targetTicks: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1
  const rough = range / Math.max(1, targetTicks)
  const mag = Math.pow(10, Math.floor(Math.log10(rough)))
  const norm = rough / mag
  if (norm <= 1) return mag
  if (norm <= 2) return 2 * mag
  if (norm <= 2.5) return 2.5 * mag
  if (norm <= 5) return 5 * mag
  return 10 * mag
}

function buildTicks(min: number, max: number, targetTicks: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0]
  if (max <= min) return [min]
  const step = niceStep(max - min, targetTicks)
  const start = Math.floor(min / step) * step
  const ticks: number[] = []
  for (let v = start; v <= max + step * 0.001 && ticks.length < 16; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(10)))
  }
  return ticks.length ? ticks : [min, max]
}

function defaultFormatX(x: number): string {
  return Number.isInteger(x) ? `${x} s` : `${x.toFixed(1)} s`
}

function defaultFormatY(y: number): string {
  if (Math.abs(y) >= 1000) return Number(y.toFixed(0)).toLocaleString('zh-CN')
  if (Math.abs(y) >= 100 || Number.isInteger(y)) return String(Math.round(y))
  if (Math.abs(y) >= 10) return y.toFixed(1)
  return y.toFixed(2)
}

function sampleSeriesAt(points: ChartPoint[], targetX: number): ChartPoint | null {
  if (!points.length) return null
  let best = points[0]
  let bestDist = Math.abs(points[0].x - targetX)
  for (let i = 1; i < points.length; i++) {
    const dist = Math.abs(points[i].x - targetX)
    if (dist < bestDist) {
      bestDist = dist
      best = points[i]
    }
  }
  return best
}

function normalizePoints(points: ChartPoint[]): ChartPoint[] {
  return points
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .slice()
    .sort((a, b) => a.x - b.x)
}

export function TimeSeriesChart({
  series,
  xLabel,
  yLabel,
  unit = '',
  height = 260,
  windowRange = null,
  onSelectWindow,
  ariaLabel = '时序折线图',
  formatX = defaultFormatX,
  formatY = defaultFormatY,
}: TimeSeriesChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [width, setWidth] = useState(640)
  const [hiddenIds, setHiddenIds] = useState<string[]>([])
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null)
  const [hoverX, setHoverX] = useState<number | null>(null)
  const [dragStartX, setDragStartX] = useState<number | null>(null)
  const [dragCurrX, setDragCurrX] = useState<number | null>(null)
  const dragRef = useRef<{ start: number; curr: number } | null>(null)
  const scaleRef = useRef({ xMin: 0, xMax: 1, innerW: 1 })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => {
      const nextWidth = Math.max(240, Math.floor(el.getBoundingClientRect().width))
      setWidth((prev) => (prev === nextWidth ? prev : nextWidth))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const normalizedSeries = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        points: normalizePoints(s.points),
      })),
    [series],
  )

  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds])

  const visibleSeries = useMemo(() => {
    const active = normalizedSeries.filter((s) => !hiddenSet.has(s.id))
    return active.slice(0, MAX_VISIBLE_SERIES)
  }, [hiddenSet, normalizedSeries])

  const fullXDomain = useMemo<[number, number]>(() => {
    let min = Infinity
    let max = -Infinity
    for (const s of normalizedSeries) {
      for (const p of s.points) {
        if (p.x < min) min = p.x
        if (p.x > max) max = p.x
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1]
    if (min === max) return [min, min + 1]
    return [min, max]
  }, [normalizedSeries])

  const xDomain = useMemo<[number, number]>(() => {
    if (!zoomRange) return fullXDomain
    const lo = Math.max(fullXDomain[0], Math.min(zoomRange[0], zoomRange[1]))
    const hi = Math.min(fullXDomain[1], Math.max(zoomRange[0], zoomRange[1]))
    return hi > lo ? [lo, hi] : fullXDomain
  }, [fullXDomain, zoomRange])

  const yDomain = useMemo<[number, number]>(() => {
    let min = Infinity
    let max = -Infinity
    for (const s of visibleSeries) {
      for (const p of s.points) {
        if (p.x < xDomain[0] || p.x > xDomain[1]) continue
        if (p.y < min) min = p.y
        if (p.y > max) max = p.y
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 10]
    if (min >= 0) min = 0
    if (max === min) max = min === 0 ? 10 : min * 1.2
    const pad = (max - min) * 0.08
    const step = niceStep(max + pad - min, 5)
    const niceMax = Math.ceil((max + pad * 0.3) / step) * step
    const niceMin = min < 0 ? Math.floor((min - pad * 0.3) / step) * step : 0
    return [niceMin, niceMax > niceMin ? niceMax : niceMin + 1]
  }, [visibleSeries, xDomain])

  const innerW = Math.max(80, width - MARGIN.left - MARGIN.right)
  const innerH = Math.max(60, height - MARGIN.top - MARGIN.bottom)
  scaleRef.current = { xMin: xDomain[0], xMax: xDomain[1], innerW }

  const xToPx = (x: number) =>
    MARGIN.left + ((x - xDomain[0]) / Math.max(1e-9, xDomain[1] - xDomain[0])) * innerW
  const yToPx = (y: number) =>
    MARGIN.top + (1 - (y - yDomain[0]) / Math.max(1e-9, yDomain[1] - yDomain[0])) * innerH
  const pxToX = (px: number) => {
    const ratio = Math.max(0, Math.min(1, (px - MARGIN.left) / Math.max(1, innerW)))
    return xDomain[0] + ratio * (xDomain[1] - xDomain[0])
  }

  const yTicks = useMemo(() => buildTicks(yDomain[0], yDomain[1], 5), [yDomain])
  const xTicks = useMemo(
    () => buildTicks(xDomain[0], xDomain[1], Math.max(3, Math.floor(innerW / 92))),
    [innerW, xDomain],
  )

  const hasPoints = visibleSeries.some((s) => s.points.length > 0)
  const overLimitCount = Math.max(
    0,
    normalizedSeries.filter((s) => !hiddenSet.has(s.id)).length - MAX_VISIBLE_SERIES,
  )

  const toggleSeries = (id: string) => {
    setHiddenIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const getLocalX = (event: ReactMouseEvent<SVGSVGElement>): number => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return MARGIN.left
    return event.clientX - rect.left
  }

  const handleMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const localX = getLocalX(event)
    if (localX < MARGIN.left - 8 || localX > MARGIN.left + innerW + 8) {
      if (dragStartX === null) setHoverX(null)
      return
    }
    const clampedPx = Math.max(MARGIN.left, Math.min(MARGIN.left + innerW, localX))
    const dataX = pxToX(clampedPx)
    setHoverX(dataX)
    if (dragRef.current) {
      dragRef.current.curr = dataX
      setDragCurrX(dataX)
    }
  }

  const handleMouseDown = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (event.button !== 0 || !hasPoints) return
    const localX = getLocalX(event)
    if (localX < MARGIN.left || localX > MARGIN.left + innerW) return
    const dataX = pxToX(localX)
    dragRef.current = { start: dataX, curr: dataX }
    setDragStartX(dataX)
    setDragCurrX(dataX)
  }

  useEffect(() => {
    if (dragStartX === null) return
    const onWindowMouseUp = () => {
      const drag = dragRef.current
      dragRef.current = null
      if (drag) {
        const { xMin, xMax, innerW: plotW } = scaleRef.current
        const span = Math.max(1e-9, xMax - xMin)
        const pxSpan = (Math.abs(drag.curr - drag.start) / span) * plotW
        if (pxSpan >= 8) {
          setZoomRange([Math.min(drag.start, drag.curr), Math.max(drag.start, drag.curr)])
        }
      }
      setDragStartX(null)
      setDragCurrX(null)
    }
    window.addEventListener('mouseup', onWindowMouseUp)
    return () => window.removeEventListener('mouseup', onWindowMouseUp)
  }, [dragStartX])

  const hoverSamples = useMemo(() => {
    if (hoverX === null) return []
    return visibleSeries
      .map((s) => {
        const inView = s.points.filter((p) => p.x >= xDomain[0] && p.x <= xDomain[1])
        const pt = sampleSeriesAt(inView, hoverX)
        return pt ? { series: s, point: pt } : null
      })
      .filter((item): item is { series: ChartSeries; point: ChartPoint } => item !== null)
  }, [hoverX, visibleSeries, xDomain])

  const hoverPx = hoverX !== null ? xToPx(hoverX) : null
  const tooltipOnLeft = hoverPx !== null && hoverPx > width * 0.6

  const dragBand =
    dragStartX !== null && dragCurrX !== null
      ? {
          x: Math.min(xToPx(dragStartX), xToPx(dragCurrX)),
          w: Math.max(2, Math.abs(xToPx(dragCurrX) - xToPx(dragStartX))),
        }
      : null

  const steadyBand = useMemo(() => {
    if (!windowRange) return null
    const lo = Math.max(xDomain[0], Math.min(windowRange[0], windowRange[1]))
    const hi = Math.min(xDomain[1], Math.max(windowRange[0], windowRange[1]))
    if (hi <= lo) return null
    return {
      x: xToPx(lo),
      w: Math.max(2, xToPx(hi) - xToPx(lo)),
    }
  }, [windowRange, xDomain, innerW])

  const activeRange: [number, number] | null = zoomRange
    ? [Math.min(zoomRange[0], zoomRange[1]), Math.max(zoomRange[0], zoomRange[1])]
    : null

  return (
    <div
      ref={containerRef}
      className="flex w-full flex-col gap-2 rounded-sm border border-[#2a3744] bg-[#0d1319] p-3 text-[#edf3f7]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {normalizedSeries.map((s) => {
            const hidden = hiddenSet.has(s.id)
            const truncated = !hidden && !visibleSeries.some((vs) => vs.id === s.id)
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => toggleSeries(s.id)}
                aria-pressed={!hidden && !truncated}
                title={truncated ? '同时最多显示 6 条曲线，请先隐藏其他曲线' : `切换显示 ${s.label}`}
                className={`inline-flex items-center gap-1.5 rounded-sm border !px-2 !py-0.5 text-[12.5px] font-medium transition-colors motion-reduce:transition-none ${
                  hidden || truncated
                    ? 'border-[#2a3744] bg-[#111821] text-[#6d8090] line-through'
                    : 'border-[#3a4b5c] bg-[#17212b] text-[#edf3f7] hover:border-[#51dcf1]'
                }`}
              >
                <span
                  className="inline-block w-3.5 shrink-0"
                  style={{
                    borderTop: `2px ${s.dashed ? 'dashed' : 'solid'} ${hidden || truncated ? '#526271' : s.color}`,
                  }}
                  aria-hidden="true"
                />
                <span>{s.label}</span>
              </button>
            )
          })}
          {overLimitCount > 0 && (
            <span className="text-[12px] text-[#ffa847]">
              已达 6 条上限（隐藏 {overLimitCount} 条）
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {activeRange && onSelectWindow && (
            <button
              type="button"
              onClick={() => onSelectWindow([activeRange[0], activeRange[1]])}
              className="inline-flex items-center gap-1 rounded-sm border border-[#ffe43b]/65 bg-[#ffe43b]/12 !px-2 !py-0.5 text-[12.5px] font-medium text-[#ffe43b] hover:bg-[#ffe43b]/22 motion-reduce:transition-none"
            >
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              设为稳态区间
            </button>
          )}
          {activeRange && (
            <button
              type="button"
              onClick={() => setZoomRange(null)}
              className="inline-flex items-center gap-1 rounded-sm border border-[#2a3744] bg-[#17212b] !px-2 !py-0.5 text-[12.5px] text-[#c0ced8] hover:border-[#3e5060] hover:text-[#edf3f7] motion-reduce:transition-none"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              重置缩放
            </button>
          )}
          {windowRange && onSelectWindow && (
            <button
              type="button"
              onClick={() => onSelectWindow(null)}
              className="inline-flex items-center gap-1 rounded-sm border border-[#51dcf1]/45 bg-[#51dcf1]/10 !px-2 !py-0.5 text-[12.5px] text-[#51dcf1] hover:bg-[#51dcf1]/20 motion-reduce:transition-none"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              清除区间
            </button>
          )}
        </div>
      </div>

      <div className="relative w-full select-none">
        <svg
          ref={svgRef}
          role="img"
          aria-label={ariaLabel}
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', height: `${height}px`, display: 'block' }}
          className="cursor-crosshair overflow-visible"
          onMouseMove={handleMouseMove}
          onMouseDown={handleMouseDown}
          onMouseLeave={() => {
            if (dragStartX === null) setHoverX(null)
          }}
        >
          <rect
            x={MARGIN.left}
            y={MARGIN.top}
            width={innerW}
            height={innerH}
            fill="#111821"
            stroke="#2a3744"
            strokeWidth="1"
          />

          {steadyBand && (
            <g aria-hidden="true">
              <rect
                x={steadyBand.x}
                y={MARGIN.top}
                width={steadyBand.w}
                height={innerH}
                fill="#ffe43b"
                fillOpacity="0.1"
              />
              <line
                x1={steadyBand.x}
                x2={steadyBand.x}
                y1={MARGIN.top}
                y2={MARGIN.top + innerH}
                stroke="#ffe43b"
                strokeWidth="1"
                strokeDasharray="4 3"
              />
              <line
                x1={steadyBand.x + steadyBand.w}
                x2={steadyBand.x + steadyBand.w}
                y1={MARGIN.top}
                y2={MARGIN.top + innerH}
                stroke="#ffe43b"
                strokeWidth="1"
                strokeDasharray="4 3"
              />
            </g>
          )}

          {yTicks.map((tick) => {
            const py = yToPx(tick)
            if (py < MARGIN.top - 1 || py > MARGIN.top + innerH + 1) return null
            return (
              <g key={`y-${tick}`}>
                <line
                  x1={MARGIN.left}
                  x2={MARGIN.left + innerW}
                  y1={py}
                  y2={py}
                  stroke="#2a3744"
                  strokeWidth="1"
                  strokeDasharray="3 4"
                />
                <text
                  x={MARGIN.left - 8}
                  y={py + 4}
                  textAnchor="end"
                  fill="#889cab"
                  fontSize="11.5"
                >
                  {formatY(tick)}
                </text>
              </g>
            )
          })}

          {xTicks.map((tick) => {
            const px = xToPx(tick)
            if (px < MARGIN.left - 1 || px > MARGIN.left + innerW + 1) return null
            return (
              <g key={`x-${tick}`}>
                <line
                  x1={px}
                  x2={px}
                  y1={MARGIN.top + innerH}
                  y2={MARGIN.top + innerH + 5}
                  stroke="#3e5060"
                  strokeWidth="1"
                />
                <text
                  x={px}
                  y={MARGIN.top + innerH + 18}
                  textAnchor="middle"
                  fill="#889cab"
                  fontSize="11.5"
                >
                  {formatX(tick)}
                </text>
              </g>
            )
          })}

          {yLabel && (
            <text
              x={MARGIN.left}
              y={11}
              textAnchor="start"
              fill="#889cab"
              fontSize="11.5"
            >
              {yLabel}
              {unit ? ` (${unit})` : ''}
            </text>
          )}
          {xLabel && (
            <text
              x={MARGIN.left + innerW / 2}
              y={height - 4}
              textAnchor="middle"
              fill="#889cab"
              fontSize="11.5"
            >
              {xLabel}
            </text>
          )}

          {hasPoints ? (
            visibleSeries.map((s) => {
              const clipped = s.points.filter((p) => p.x >= xDomain[0] && p.x <= xDomain[1])
              if (!clipped.length) return null
              const d = clipped
                .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xToPx(p.x).toFixed(2)},${yToPx(p.y).toFixed(2)}`)
                .join(' ')
              return (
                <g key={s.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke={s.color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    strokeDasharray={s.dashed ? '6 4' : undefined}
                  />
                  {clipped.length === 1 && (
                    <circle
                      cx={xToPx(clipped[0].x)}
                      cy={yToPx(clipped[0].y)}
                      r="3.5"
                      fill={s.color}
                    />
                  )}
                </g>
              )
            })
          ) : (
            <text
              x={MARGIN.left + innerW / 2}
              y={MARGIN.top + innerH / 2 + 4}
              textAnchor="middle"
              fill="#6d8090"
              fontSize="13.5"
            >
              暂无可绘制数据
            </text>
          )}

          {dragBand && (
            <rect
              x={dragBand.x}
              y={MARGIN.top}
              width={dragBand.w}
              height={innerH}
              fill="#51dcf1"
              fillOpacity="0.16"
              stroke="#51dcf1"
              strokeWidth="1"
            />
          )}

          {hoverPx !== null && hasPoints && (
            <g aria-hidden="true">
              <line
                x1={hoverPx}
                x2={hoverPx}
                y1={MARGIN.top}
                y2={MARGIN.top + innerH}
                stroke="#51dcf1"
                strokeOpacity="0.7"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              {hoverSamples.map(({ series: s, point }) => {
                const px = xToPx(point.x)
                const py = yToPx(point.y)
                if (px < MARGIN.left - 1 || px > MARGIN.left + innerW + 1) return null
                return (
                  <circle
                    key={`dot-${s.id}`}
                    cx={px}
                    cy={py}
                    r="4"
                    fill={s.color}
                    stroke="#0d1319"
                    strokeWidth="1.5"
                  />
                )
              })}
            </g>
          )}
        </svg>

        {hoverPx !== null && hoverSamples.length > 0 && dragBand === null && (
          <div
            className="pointer-events-none absolute top-3 z-20 min-w-[168px] rounded-sm border border-[#3e5060] bg-[#111821]/95 px-3 py-2 text-[12.5px] shadow-[0_12px_28px_#00000090]"
            style={
              tooltipOnLeft
                ? { right: `${Math.max(8, width - hoverPx + 12)}px` }
                : { left: `${Math.min(width - 176, hoverPx + 12)}px` }
            }
          >
            <div className="mb-1 border-b border-[#2a3744] pb-1 font-mono text-[12px] text-[#51dcf1]">
              {formatX(hoverSamples[0].point.x)}
            </div>
            <div className="flex flex-col gap-1">
              {hoverSamples.map(({ series: s, point }) => (
                <div key={s.id} className="flex items-center justify-between gap-3">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[#c0ced8]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: s.color }}
                    />
                    <span className="truncate">{s.label}</span>
                  </span>
                  <span className="shrink-0 font-mono font-medium text-[#edf3f7]">
                    {formatY(point.y)}
                    {unit ? ` ${unit}` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#889cab]">
        <span>拖拽图表区域可放大查看并设置稳态分析区间</span>
        <span>
          当前范围：{formatX(xDomain[0])} — {formatX(xDomain[1])}
          {windowRange
            ? ` · 稳态区间：${formatX(windowRange[0])} — ${formatX(windowRange[1])}`
            : ''}
        </span>
      </div>
    </div>
  )
}
