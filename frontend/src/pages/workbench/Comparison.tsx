import { useEffect, useMemo, useState } from 'react'
import type { Blueprint, Catalog, Frame, Replay } from '../../api/model'
import { boundary, compare, compose, totals, type Sample, type Trial } from './experiment'
import { useFrames } from './useFrames'
import { label } from './catalog'
import { owner } from '../../apis/simulation/analysis'

type Diff = Awaited<ReturnType<typeof compare>>
const format = (n?: number) => (n === undefined ? '—' : String(+n.toFixed(4)))
function Observation({ v, c }: { v: Sample; c: Catalog }) {
  return (
    <div className="break-all">
      {v.moves.map((m, i) => (
        <div key={i} title={m.from + ' → ' + m.to}>
          {m.input ? '输入' : '输出'} {label(c, m.item)} × {m.n} · {owner(m.from)} → {owner(m.to)}
        </div>
      ))}
      {!v.moves.length && <p>无跨界运输</p>}
      {v.power.length > 0 && <div>供电 {v.power.join('、')}</div>}
      {v.off.length > 0 && <div className="warn">断电 {v.off.join('、')}</div>}
      {v.unknown.length > 0 && <div>状态未知 {v.unknown.join('、')}</div>}
      {v.waiting.length > 0 && <div>外部等待输出 {v.waiting.join('、')}</div>}
      {v.full.map((k) => (
        <div key={k}>外部满格 {k}</div>
      ))}
    </div>
  )
}
export function Comparison({
  c,
  trial,
  doc,
  result,
  frame,
  jump,
}: {
  c: Catalog
  trial: Trial
  doc: Blueprint
  result: Replay
  frame: Frame
  jump: (n: number) => void
}) {
  const [diff, setDiff] = useState<Diff>(),
    [error, fail] = useState('')
  const { original, reference, members } = trial
  const { frame: baseline } = useFrames(reference, frame.tickNumber)
  const [a, b] = useMemo(
    () => [totals(reference, members), totals(result, doc.entityOrder)],
    [trial, doc, result],
  )
  const [left, right] = useMemo(
    () => [
      boundary(c, original, reference, members),
      boundary(c, compose(c, trial, doc), result, doc.entityOrder),
    ],
    [trial, c, doc, result],
  )
  useEffect(() => {
    const abort = new AbortController()
    setDiff(undefined)
    fail('')
    compare(c, trial, doc, result, abort.signal).then(
      (data) => {
        if (!abort.signal.aborted) setDiff(data)
      },
      (err) => {
        if (!abort.signal.aborted) fail(err.message)
      },
    )
    return () => abort.abort()
  }, [trial, c, doc, result])
  function row(k: string, x?: number, y?: number) {
    return (
      <div className="grid grid-cols-[1.6fr_1fr_1fr] gap-1 break-all" key={k}>
        <span>{k}</span>
        <b>{format(x)}</b>
        <b>{format(y)}</b>
      </div>
    )
  }
  function items(k: string, x: Record<string, number>, y: Record<string, number>, scale = 1) {
    return Array.from(new Set([...Object.keys(x), ...Object.keys(y)]), (id) =>
      row(k + label(c, id), (x[id] ?? 0) * scale, (y[id] ?? 0) * scale),
    )
  }
  const scale = (60 * result.rate) / result.summary!.ticks
  return (
    <section className="analysis" aria-label="方案对比">
      <h3>实录对比 · A 原图 / B 副本</h3>
      <p>选区指标 · 外部与初始条件沿用原图，按原时钟重算。</p>
      <div className="grid grid-cols-[1.6fr_1fr_1fr] gap-1 border-b border-white/20 pb-1">
        <b>选区指标</b>
        <b>A</b>
        <b>B</b>
      </div>
      {row('利用率 %', a.utilisation, b.utilisation)}
      {row('堵塞 台秒', a.blocked, b.blocked)}
      {row('额定 kWh', a.energy, b.energy)}
      {row('转出量', a.transport, b.transport)}
      {items('产出 ', a.produced, b.produced)}
      {!diff ? (
        <p>{error || '正在逐拍核对边界…'}</p>
      ) : (
        <>
          <h3>
            {diff.end + 1} 帧 · {diff.changes ? '边界变化 ' + diff.changes + ' 帧' : '边界观测一致'}
          </h3>
          {diff.first !== undefined && (
            <button onClick={() => jump(diff.first!)}>首次变化 · 第 {diff.first} 拍</button>
          )}
          {row('跨界次数', diff.A.events, diff.B.events)}
          {items('入 / 分 ', diff.A.input, diff.B.input, scale)}
          {items('出 / 分 ', diff.A.output, diff.B.output, scale)}
          {row('外部等候 s', diff.A.waiting / result.rate, diff.B.waiting / result.rate)}
          {row('外部满格 s', diff.A.full / result.rate, diff.B.full / result.rate)}
          {row('断电 s', diff.A.off / result.rate, diff.B.off / result.rate)}
          {row('未知 s', diff.A.unknown / result.rate, diff.B.unknown / result.rate)}
          {diff.A.first !== undefined && (
            <button onClick={() => jump(diff.A.first!)}>首笔跨界 · 第 {diff.A.first} 拍</button>
          )}
        </>
      )}
      <p>时长按任一相邻外部设备或选区断电计。满格不一定受阻，无运输时无法推断外部需求。修改会改变反馈。</p>
      <details>
        <summary>逐拍边界 · 第 {frame.tickNumber} 拍</summary>
        <h3>A 原图</h3>
        {baseline?.tickNumber === frame.tickNumber ? (
          <Observation c={c} v={left(baseline)} />
        ) : (
          <p>读取中…</p>
        )}
        <h3>B 副本</h3>
        <Observation c={c} v={right(frame)} />
      </details>
    </section>
  )
}
