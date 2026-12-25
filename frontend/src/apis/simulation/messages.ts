import { z } from 'zod'
import { request, stream } from '../../api/http.ts'
import {
  blueprintSchema,
  catalogSchema,
  manifestSchema,
  streamSchema,
  type Blueprint,
  type Replay,
  type Frame,
  type Catalog,
} from '../../api/model.ts'

export class GetDenseCatalogMessage {
  async send() {
    const [data, art] = await Promise.all([
      request('GetDenseCatalogMessage', catalogSchema),
      request('/manifest.json', manifestSchema),
    ])
    return { ...data, ...art, defs: Object.fromEntries(data.definitions.map((d) => [d.id, d])) }
  }
}
export class ReplayIndustrialMessage {
  constructor(
    readonly blueprint: Blueprint,
    readonly seconds: number,
    readonly revision: number,
    readonly strictBase = false,
    readonly catalog?: Catalog,
  ) {}
  async *records(signal?: AbortSignal, compact = false) {
    const { blueprint, seconds, revision } = this
    let meta: Extract<z.infer<typeof streamSchema>, { type: 'prepared' }> | undefined
    let count = 0,
      total = 0
    const powerChanges = blueprint.entityOrder
      .flatMap((device) => {
        const { aicPowerOffAt: off, aicRestoreAt: on } = blueprint.entities[device].config
        const schedule = blueprint.entities[device].config.aicSchedule
        if (typeof off !== 'number') {
          if (!Array.isArray(schedule)) return []
          const parsed = z
            .array(z.object({ atMs: z.int().nonnegative(), powered: z.boolean() }))
            .parse(schedule)
          return parsed.filter((t) => t.atMs <= seconds * 1000).map((t) => ({ ...t, device }))
        }
        return [
          { device, atMs: Math.round(off * 1000), powered: false },
          ...(typeof on === 'number' ? [{ device, atMs: Math.round(on * 1000), powered: true }] : []),
        ]
      })
      .filter((t) => t.atMs <= seconds * 1000)
    for await (const raw of stream(
      'ReplayIndustrialMessage',
      {
        blueprint,
        seconds,
        revision,
        powerChanges,
        compact,
        diagnostics: !!this.catalog,
        intern: compact && !!this.catalog && blueprint.entityOrder.length >= 96,
        strictBase: this.strictBase,
      },
      signal,
    )) {
      const record = streamSchema.parse(raw)
      if (record.revision !== revision) throw Error('回放版本不匹配')
      if (record.type === 'rejected') {
        yield record
        return
      }
      if (record.type === 'prepared') {
        if (meta || record.stride !== 1 || record.lastTick !== record.rate * seconds)
          throw Error('回放时长不匹配')
        meta = record
        yield record
        continue
      }
      if (!meta) throw Error('回放缺少准备记录')
      if (record.type !== 'complete') {
        const frame = record.frame
        if (frame.aliases) {
          const aliases = frame.aliases
          delete frame.aliases
          for (const name in aliases) {
            const ref = aliases[name]
            if (
              Object.hasOwn(frame.devices, name) ||
              Object.hasOwn(aliases, ref) ||
              !Object.hasOwn(frame.devices, ref)
            )
              throw Error('回放包含无效设备引用')
            frame.devices[name] = frame.devices[ref]
          }
        }
        if (
          frame.tickNumber !== count ||
          count > meta.lastTick ||
          (record.type === 'delta' && (!compact || !count)) ||
          frame.elapsedSimulationSeconds !== count / meta.rate
        )
          throw Error('回放帧顺序错误')
        total += frame.transfers.length
        if (total !== frame.totalTransfers) throw Error('运输计数不连续')
        count++
        yield record
      } else {
        if (count !== meta.lastTick + 1 || total !== record.transfers)
          throw Error('回放缺少终帧或传输总数不一致')
        yield record
        return
      }
    }
    throw Error('仿真流在完成前断开')
  }
  async send(signal?: AbortSignal, publish?: (replay: Replay) => void) {
    if (typeof Worker !== 'undefined') return this.background(signal, publish)
    // Headless clients can consume records() directly for long comparisons.
    let meta: Extract<z.infer<typeof streamSchema>, { type: 'prepared' }> | undefined
    const frames: Frame[] = []
    for await (const r of this.records(signal)) {
      if (r.type === 'rejected') return r
      if (r.type === 'prepared') meta = r
      else if (r.type === 'complete') return { ...meta!, frames, transfers: r.transfers }
      else {
        frames.push(r.frame)
        if (publish) publish({ ...meta!, frames: frames.slice(), transfers: r.frame.totalTransfers })
      }
    }
    throw Error('缺少终帧')
  }
  private background(signal?: AbortSignal, publish?: (replay: Replay) => void) {
    type Reject = Extract<z.infer<typeof streamSchema>, { type: 'rejected' }>
    return new Promise<Replay | Reject>((resolve, reject) => {
      const worker = new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' })
      const pending = new Map<number, (frames: Frame[]) => void>()
      let seq = 0
      let links: Replay['links'] = []
      let priorities: Replay['priorities']
      // Playback, prefetch and A/B comparison can request the same sealed page concurrently.
      const loading = new Map<number, Promise<Frame[]>>()
      let size = 1,
        latest = -1
      const read = (tick: number) => {
        if (signal?.aborted) return Promise.resolve([])
        const page = Math.floor(tick / size)
        const sealed = (page + 1) * size <= latest + 1
        if (sealed && loading.has(page)) return loading.get(page)!
        const next = new Promise<Frame[]>((done) => {
          pending.set(++seq, done)
          worker.postMessage({ id: seq, tick })
        })
        if (sealed) {
          loading.set(page, next)
          void next.then(() => loading.delete(page))
        }
        return next
      }
      const close = () => {
        worker.terminate()
        pending.forEach((fn) => fn([]))
        pending.clear()
      }
      const abort = () => {
        close()
        reject(new DOMException('已停止', 'AbortError'))
      }
      if (signal?.aborted) return abort()
      signal?.addEventListener('abort', abort, { once: true })
      worker.onerror = (e) => {
        close()
        reject(Error(e.message))
      }
      worker.onmessage = ({ data: r }) => {
        if (r.id) {
          pending.get(r.id)?.(r.frames)
          pending.delete(r.id)
          return
        }
        if (r.error) {
          close()
          reject(Error(r.error))
          return
        }
        if (r.verdict === 'Rejected') {
          close()
          resolve(r)
          return
        }
        size = r.pageSize
        latest = r.latest.tickNumber
        if (r.links) links = r.links
        if (r.priorities) priorities = r.priorities
        const result: Replay = { ...r, links, priorities, read }
        if (r.done) resolve(result)
        else publish?.(result)
      }
      worker.postMessage({
        blueprint: this.blueprint,
        seconds: this.seconds,
        revision: this.revision,
        strictBase: this.strictBase,
        catalog: this.catalog,
      })
    })
  }
}
const imported = z.object({ blueprint: blueprintSchema, warnings: z.array(z.string()).default([]) })
export class NormalizeIndustrialBlueprintMessage {
  constructor(
    readonly blueprint: unknown,
    readonly revision: number,
  ) {}
  send() {
    return request('NormalizeIndustrialBlueprintMessage', imported, {
      revision: this.revision,
      blueprint: this.blueprint,
    })
  }
}
export class ImportLayoutMessage {
  constructor(readonly layout: unknown) {}
  send() {
    return request('ImportLayoutMessage', imported, this.layout)
  }
}
