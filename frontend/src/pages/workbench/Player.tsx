import { useEffect, useRef } from 'react'
import { GitFork, Pause, Play, RotateCcw, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-react'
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
  onPlaybackAdvance,
  onForkFromTick,
  onClearReplay,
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
  onPlaybackAdvance?: (fromTick: number, toTick: number) => number | null
  onForkFromTick?: () => void
  onClearReplay?: () => void
}) {
  const max = result?.latest?.tickNumber ?? 0
  const rate = result?.rate ?? 4
  const latest = useRef({ max, busy, index, seek, play, onPlaybackAdvance })
  latest.current = { max, busy, index, seek, play, onPlaybackAdvance }

  useEffect(() => {
    if (!playing) return
    let then = performance.now()
    let handle = 0
    let cursor = latest.current.index
    let time = cursor / rate
    function tick(now: number) {
      const { max: last, busy: running, seek: go, play: setPlaying, onPlaybackAdvance: checkBp } = latest.current
      time = Math.min(last / rate, time + (Math.max(0, now - then) * speed) / 1000)
      then = now
      const before = cursor
      cursor = Math.floor(time * rate)
      if (cursor !== before) {
        const hitTick = checkBp ? checkBp(before, cursor) : null
        if (hitTick !== null) {
          cursor = hitTick
          go(hitTick)
          setPlaying(false)
          return
        }
        go(cursor)
      }
      if (cursor >= last && !running) setPlaying(false)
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
      <button type="button" title="回到起点" disabled={!index} onClick={() => jump(0)}>
        <SkipBack />
      </button>
      <button type="button" title="上一帧" disabled={!index} onClick={() => jump(index - 1)}>
        <StepBack />
      </button>
      <button
        type="button"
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
      <button type="button" title="下一帧" disabled={index >= max} onClick={() => jump(index + 1)}>
        <StepForward />
      </button>
      <button type="button" title="到最新帧" disabled={!max} onClick={() => jump(max)}>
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
      {result && !busy && onForkFromTick && (
        <button
          type="button"
          className="ghostBtn text-xs"
          title="以当前拍设备与仓库库存派生热续跑子层"
          onClick={onForkFromTick}
        >
          <GitFork className="h-3.5 w-3.5" />
          从当前拍继续推演
        </button>
      )}
      {result && !busy && onClearReplay && (
        <button
          type="button"
          className="iconGhostBtn"
          title="清空回放"
          aria-label="清空回放"
          onClick={onClearReplay}
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      )}
    </footer>
  )
}
