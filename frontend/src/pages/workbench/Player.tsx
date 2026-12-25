import { useEffect, useRef } from 'react'
import { Pause, Play, SkipBack, StepForward, StepBack, SkipForward } from 'lucide-react'
import type { Replay } from '../../api/model'
export function Player({
  result,
  busy,
  speed,
  setSpeed,
  index,
  seek,
  playing,
  play,
  onUserControl,
}: {
  result?: Replay
  busy: boolean
  speed: number
  setSpeed: (n: number) => void
  index: number
  seek: (i: number) => void
  playing: boolean
  play: (v: boolean) => void
  onUserControl?: () => void
}) {
  const max = result?.latest?.tickNumber ?? 0,
    rate = result?.rate ?? 4
  const latest = useRef({ max, busy, index, seek, play })
  latest.current = { max, busy, index, seek, play }
  useEffect(() => {
    if (!playing) return
    let then = performance.now(),
      handle = 0,
      cursor = latest.current.index
    let time = cursor / rate
    function tick(now: number) {
      const { max: last, busy, seek, play } = latest.current

      time = Math.min(last / rate, time + (Math.max(0, now - then) * speed) / 1000)
      then = now
      const before = cursor
      cursor = Math.floor(time * rate)
      if (cursor !== before) seek(cursor)
      if (cursor >= last && !busy) play(false)
      else handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(handle)
  }, [playing, speed, rate])
  function jump(i: number) {
    play(false)
    seek(i)
    onUserControl?.()
  }
  return (
    <footer className="row">
      <button title="回到起点" disabled={!index} onClick={() => jump(0)}>
        <SkipBack />
      </button>
      <button title="上一帧" disabled={!index} onClick={() => jump(index - 1)}>
        <StepBack />
      </button>
      <button
        title={playing ? '暂停' : '播放'}
        className="play"
        disabled={!max}
        onClick={() => {
          if (index === max && !playing) seek(0)
          play(!playing)
          onUserControl?.()
        }}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      <button title="下一帧" disabled={index >= max} onClick={() => jump(index + 1)}>
        <StepForward />
      </button>
      <button title="到最新帧" disabled={!max} onClick={() => jump(max)}>
        <SkipForward />
      </button>
      <strong>{(index / rate).toFixed(2)} s</strong>
      <input
        aria-label="时间线"
        type="range"
        disabled={!max}
        min="0"
        max={max}
        value={index}
        onChange={(e) => jump(+e.target.value)}
      />
      <span>
        {busy ? '已收到 ' : ''}
        {max / rate} s
      </span>
      <select
        value={speed}
        aria-label="播放速度"
        onChange={(e) => {
          setSpeed(+e.target.value)
          onUserControl?.()
        }}
      >
        {[0.25, 1, 2, 5, 10, 25, 100, 3600].map((n) => (
          <option key={n} value={n}>
            {n}×
          </option>
        ))}
      </select>
      {result ? (
        <label className="row">
          {rate} 拍/秒
          <input
            className="exactTick"
            aria-label="跳转拍号"
            type="number"
            min={0}
            max={max}
            value={index}
            onChange={(e) => jump(Math.max(0, Math.min(max, Math.floor(+e.target.value))))}
          />
          拍
        </label>
      ) : (
        <span>尚未运行</span>
      )}
    </footer>
  )
}
