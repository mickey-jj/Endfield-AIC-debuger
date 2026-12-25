import { Meter } from './analysis'
import { ReplayIndustrialMessage } from './messages'
import type { Frame } from '../../api/model'

// Intern shared snapshots per page so immutable twins stay shared on seek and postMessage.
type Snapshot = Frame['devices'][string]
function pack(frames: Frame[]) {
  const indexes = new Map<Snapshot, number>()
  const rows = frames.map((f) => {
    const devices: Record<string, number> = Object.create(null)
    for (const id in f.devices) {
      const value = f.devices[id]
      let index = indexes.get(value)
      if (index === undefined) {
        index = indexes.size
        indexes.set(value, index)
      }
      devices[id] = index
    }
    return { ...f, devices }
  })
  return { rows, values: [...indexes.keys()] }
}
function unpack({ rows, values }: ReturnType<typeof pack>): Frame[] {
  return rows.map((r) => {
    const devices: Frame['devices'] = Object.create(null)
    for (const id in r.devices) devices[id] = values[r.devices[id]]
    return { ...r, devices }
  })
}
const archive: Promise<Blob>[] = []
let current: Frame[] = [],
  pageSize = 128
const send = (message: unknown) => self.postMessage(message)
function expand(frames: Frame[]) {
  return frames.reduce<Frame[]>((out, frame) => {
    out.push(out.length ? { ...frame, devices: { ...out.at(-1)!.devices, ...frame.devices } } : frame)
    return out
  }, [])
}
async function read(tick: number) {
  const page = Math.floor(tick / pageSize)
  const block = archive[page]
  if (!block) return expand(current)
  const json = await new Response((await block).stream().pipeThrough(new DecompressionStream('gzip'))).json()
  return expand(Array.isArray(json) ? json : unpack(json))
}
async function run(msg: ReplayIndustrialMessage) {
  pageSize = Math.max(8, Math.min(512, Math.floor(6000 / msg.blueprint.entityOrder.length)))
  const large = msg.blueprint.entityOrder.length >= 96
  const faults = Object.create(null) as Record<string, number>
  let meter: Meter | undefined
  let meta,
    latest: Frame | undefined,
    last = 0
  for await (const record of msg.records(undefined, true)) {
    if (record.type === 'prepared') {
      meta = record
      if (msg.catalog) meter = new Meter(msg.blueprint, msg.catalog, record.links, record.rate)
      continue
    }
    if (record.type === 'rejected') {
      send(record)
      return
    }
    const done = record.type === 'complete'
    if (!done) {
      const f = record.frame
      latest = latest && record.type === 'delta' ? { ...f, devices: { ...latest.devices, ...f.devices } } : f
      for (const [id, d] of Object.entries(f.devices))
        if (!(id in faults) && Object.values(d.channelRecipes).some((ch) => ch?.state === 'waiting-output'))
          faults[id] = f.tickNumber
      meter?.push(latest)
      current.push(current.length ? f : latest)
      if (current.length === pageSize) {
        // Each compressed block has its own keyframe. No preceding block is needed to seek.
        const stream = new Blob([JSON.stringify(large ? pack(current) : current)])
          .stream()
          .pipeThrough(new CompressionStream('gzip'))
        archive.push(new Response(stream).blob())
        if (archive.length > 2) await archive[archive.length - 3]
        current = []
      }
    }
    if (done) await Promise.all(archive.slice(-2))
    if (latest && (done || latest.tickNumber <= 1 || performance.now() - last > (large ? 180 : 80))) {
      send({
        ...meta,
        priorities: latest.tickNumber === 0 ? meta?.priorities : undefined,
        links: latest.tickNumber === 0 ? meta?.links : undefined,
        latest,
        frames: [latest],
        transfers: latest.totalTransfers,
        faults,
        pageSize,
        summary: !large || done ? meter?.summary : undefined,
        done,
      })
      last = performance.now()
    }
  }
}
self.onmessage = ({ data }) => {
  const job = data.id
    ? read(data.tick).then((frames) => send({ id: data.id, frames }))
    : run(
        new ReplayIndustrialMessage(
          data.blueprint,
          data.seconds,
          data.revision,
          data.strictBase,
          data.catalog,
        ),
      )
  job.catch((err) => send({ error: err.message }))
}
