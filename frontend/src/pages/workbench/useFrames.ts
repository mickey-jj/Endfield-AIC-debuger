import { useEffect, useState, useRef } from 'react'
import type { Frame, Replay } from '../../api/model'

type Block = { reader: Replay['read']; frames: Frame[]; page: number }
// Hold the visible block and a read-ahead block. Ignore late replies after a seek or edit.
export function useFrames(result: Replay | undefined, index: number) {
  const [blocks, setBlocks] = useState<Block[]>([])
  const reader = result?.read,
    size = result?.pageSize ?? 1
  const page = Math.floor(index / size),
    received = result?.latest?.tickNumber ?? -1
  const visible = blocks.find((b) => b.reader === reader && b.page === page)
  const ahead = blocks.some((b) => b.reader === reader && b.page === page + 1)
  const end = Math.min(received, (page + 1) * size - 1)
  const ready = visible && page * size + visible.frames.length > end
  const prefetch = ready && !ahead && received >= (page + 2) * size - 1 && index % size > size * 0.4
  const target = ready ? (prefetch ? page + 1 : -1) : page
  const upto = ready ? -1 : end
  useEffect(() => {
    if (!reader) {
      setBlocks((prev) => (prev.length ? [] : prev))
      return
    }
    if (target < 0) return
    let alive = true
    void reader(target * size).then((frames) => {
      if (alive && frames.length)
        setBlocks((prev) =>
          [
            { reader, page: target, frames },
            ...prev.filter((b) => b.reader === reader && b.page !== target),
          ].slice(0, 2),
        )
    })
    return () => {
      alive = false
    }
  }, [reader, target, size, upto])
  const frame = visible?.frames[index % size]
  const shown = frame ?? (result?.latest?.tickNumber === index ? result.latest : undefined)
  const frames = frame ? visible.frames : result?.frames
  const previous = useRef<{ reader: Replay['read']; frame: Frame; frames: Frame[] } | null>(null)
  useEffect(() => {
    if (shown && frames) previous.current = { reader, frame: shown, frames }
    else if (previous.current?.reader !== reader) previous.current = null
  }, [shown, frames, reader])
  if (shown) return { frame: shown, frames }
  if (reader && previous.current?.reader === reader) return previous.current
  return { frame: undefined, frames: undefined }
}
