import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { MouseEvent } from 'react'
import type { WindowSummary } from '../../../apis/simulation/analysis'
import type { PageProps } from './types'
import './devices.css'

export const faultNames = { blocked: '堵塞', starved: '缺料', power: '断电' }
export const faultKinds = ['blocked', 'starved', 'power'] as const
export const stateColors = {
  active: '#59dbba',
  blocked: '#ff866e',
  starved: '#ffbf61',
  power: '#c4a3ff',
  idle: '#465867',
}

export const fmt = (n: number, digits = 2) => Number(n.toFixed(digits)).toLocaleString('zh-CN', { maximumFractionDigits: digits })
export const at = (seconds: number) => {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)]
  return (h ? h + ':' : '') + [m, s].map((n) => String(n).padStart(2, '0')).join(':') +
    (Number.isInteger(seconds) ? '' : String(Number((seconds % 1).toFixed(2))).slice(1))
}

export const spanOf = (win: WindowSummary) => Math.max(1, win.endTick - win.startTick)
export const fraction = (tick: number, win: WindowSummary) => (tick - win.startTick) / spanOf(win)

export const visibleBuckets = ({ s, win }: Pick<PageProps, 's' | 'win'>) =>
  s.buckets.filter((b) => b.endTick > win.startTick && b.startTick <= win.endTick)
    .map((b) => ({
      b,
      start: Math.max(win.startTick, b.startTick - 1),
      end: Math.min(win.endTick, b.endTick),
    }))

export const tickAt = (e: MouseEvent<HTMLElement>, win: WindowSummary) => {
  const { left, width } = e.currentTarget.getBoundingClientRect()
  const ratio = e.detail === 0 && e.type === 'click' ? 0 : (e.clientX - left) / Math.max(width, 1)
  return Math.min(win.endTick, win.startTick + Math.max(1, Math.ceil(ratio * spanOf(win))))
}

export function ChartCursor({ tick, win }: { tick?: number; win: WindowSummary }) {
  return tick != null && tick >= win.startTick && tick <= win.endTick
    ? <span className="ad-cursor" style={{ left: fraction(tick, win) * 100 + '%' }} aria-hidden="true" />
    : null
}

export function TimeScale({ win, rate }: { win: WindowSummary; rate: number }) {
  return (
    <div className="ad-scale aw-muted">
      {[0, 0.5, 1].map((v) => <span key={v}>{at((win.startTick + v * spanOf(win)) / rate)}</span>)}
    </div>
  )
}

export function pageSlice<T>(rows: T[], index: number, size = 6) {
  const last = Math.max(0, Math.ceil(rows.length / size) - 1)
  const current = Math.min(index, last)
  return { values: rows.slice(current * size, (current + 1) * size), current, last }
}

export function PageTurn({ current, last, change }: { current: number; last: number; change: (n: number) => void }) {
  return last > 0 ? (
    <div className="aw-row ad-turn">
      <button aria-label="上一页" disabled={current === 0} onClick={() => change(current - 1)}><ChevronLeft /></button>
      {current + 1} / {last + 1}
      <button aria-label="下一页" disabled={current === last} onClick={() => change(current + 1)}><ChevronRight /></button>
    </div>
  ) : null
}
