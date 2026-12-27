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
import { normalizeRunSummary, type RunSummary } from './analysis.ts'

export type WorkerBreakpointKind =
  | 'device-blocked'
  | 'device-power-loss'
  | 'slot-full'
  | 'slot-empty'
  | 'item-passes'
  | 'warehouse-threshold'

export type WorkerBreakpointRule = {
  id: string
  enabled: boolean
  kind: WorkerBreakpointKind
  entityId?: string
  itemId?: string
  op?: '<' | '<=' | '>=' | '>'
  threshold?: number
  label?: string
}

export type WorkerBreakpointHit = {
  rule: WorkerBreakpointRule
  tick: number
  entityId?: string
  message: string
}

export type ReplayOptions = {
  summaryOnly?: boolean
  traceEntityIds?: string[]
  compress?: boolean
  breakpoints?: WorkerBreakpointRule[]
  onBreakpoint?: (hit: WorkerBreakpointHit) => void
}

export type WorkerSemanticFrameDiff = {
  tick: number
  classification: 'throughput-gain' | 'throughput-loss' | 'state-change' | 'same'
  inflowA: Record<string, number>
  inflowB: Record<string, number>
  outflowA: Record<string, number>
  outflowB: Record<string, number>
  offAdded: string[]
  offRemoved: string[]
  waitingAdded: string[]
  waitingRemoved: string[]
}

export type WorkerCompareSummarySide = {
  input: Record<string, number>
  output: Record<string, number>
  events: number
  off: number
  waiting: number
  full: number
  unknown: number
  first?: number
}

export type WorkerCompareResult = {
  A: WorkerCompareSummarySide
  B: WorkerCompareSummarySide
  changes: number
  gainTicks: number
  lossTicks: number
  stateChangeTicks: number
  first?: number
  end: number
  diffs: WorkerSemanticFrameDiff[]
  summaryA?: RunSummary
  summaryB?: RunSummary
}

export type WorkerCompareRequest = {
  catalog: Catalog
  docA: Blueprint
  docB: Blueprint
  membersA?: string[]
  membersB?: string[]
  secondsA: number
  secondsB?: number
  strictBase?: boolean
  onProgress?: (pct: number, tick: number, totalTicks: number) => void
  signal?: AbortSignal
}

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
  readonly blueprint: Blueprint
  readonly seconds: number
  readonly revision: number
  readonly strictBase: boolean
  readonly catalog?: Catalog
  readonly summaryOnly: boolean
  readonly traceEntityIds?: string[]
  readonly compress?: boolean
  readonly breakpoints?: WorkerBreakpointRule[]
  readonly onBreakpoint?: (hit: WorkerBreakpointHit) => void

  constructor(
    blueprint: Blueprint,
    seconds: number,
    revision: number,
    strictBase = false,
    catalog?: Catalog,
    options?: ReplayOptions,
  ) {
    this.blueprint = blueprint
    this.seconds = seconds
    this.revision = revision
    this.strictBase = strictBase
    this.catalog = catalog
    this.summaryOnly = options?.summaryOnly ?? false
    const cleanTraces = options?.traceEntityIds?.filter(Boolean)
    this.traceEntityIds = cleanTraces && cleanTraces.length > 0 ? cleanTraces : undefined
    this.compress = options?.compress
    this.breakpoints = options?.breakpoints
    this.onBreakpoint = options?.onBreakpoint
  }

  async *records(signal?: AbortSignal, compact = false) {
    const { blueprint, seconds, revision } = this
    let meta: Extract<z.infer<typeof streamSchema>, { type: 'prepared' }> | undefined
    let count = 0,
      total = 0,
      sawProgress = false,
      lastProgressTick = -1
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
        if (!Number.isFinite(off) || off < 0 ||
            (typeof on === 'number' && (!Number.isFinite(on) || Math.round(on * 1000) <= Math.round(off * 1000)))) {
          throw Error(`设备 ${device} 的断电时刻须非负，恢复时刻须晚于断电时刻`)
        }
        return [
          { device, atMs: Math.round(off * 1000), powered: false },
          ...(typeof on === 'number' ? [{ device, atMs: Math.round(on * 1000), powered: true }] : []),
        ]
      })
      .filter((t) => t.atMs <= seconds * 1000)

    const payload: Record<string, unknown> = {
      blueprint,
      seconds,
      revision,
      powerChanges,
      compact,
      diagnostics: !!this.catalog,
      intern: compact && !!this.catalog && blueprint.entityOrder.length >= 96,
      strictBase: this.strictBase,
    }
    if (this.summaryOnly) payload.summaryOnly = true
    if (this.traceEntityIds && this.traceEntityIds.length > 0) {
      payload.traceEntityIds = this.traceEntityIds
    }

    for await (const raw of stream('ReplayIndustrialMessage', payload, signal, {
      compress: this.compress,
    })) {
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
      if (record.type === 'progress') {
        if (record.tickNumber < lastProgressTick || record.tickNumber > meta.lastTick)
          throw Error('回放进度顺序错误')
        sawProgress = true
        lastProgressTick = record.tickNumber
        total = record.transfers
        yield record
        continue
      }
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
        if (this.summaryOnly || (sawProgress && count === 0)) {
          if (lastProgressTick !== meta.lastTick || total !== record.transfers)
            throw Error('回放缺少终帧或传输总数不一致')
          yield record
          return
        }
        if (count !== meta.lastTick + 1 || total !== record.transfers)
          throw Error('回放缺少终帧或传输总数不一致')
        yield record
        return
      }
    }
    throw Error('仿真流在完成前断开')
  }

  async send(signal?: AbortSignal, publish?: (replay: Replay) => void) {
    if (this.summaryOnly) {
      let meta: Extract<z.infer<typeof streamSchema>, { type: 'prepared' }> | undefined
      for await (const r of this.records(signal, false)) {
        if (r.type === 'rejected') return r
        if (r.type === 'prepared') meta = r
        else if (r.type === 'progress') {
          publish?.({
            ...meta!,
            frames: [],
            transfers: r.transfers,
            progressTick: r.tickNumber,
          })
        } else if (r.type === 'complete') {
          const summary = r.summary ? normalizeRunSummary(r.summary) : undefined
          return {
            ...meta!,
            frames: [],
            transfers: r.transfers,
            summary,
            progressTick: meta!.lastTick,
          }
        }
      }
      throw Error('缺少终帧')
    }
    if (typeof Worker !== 'undefined') return this.background(signal, publish)
    // Headless clients can consume records() directly for long comparisons.
    let meta: Extract<z.infer<typeof streamSchema>, { type: 'prepared' }> | undefined
    const frames: Frame[] = []
    for await (const r of this.records(signal)) {
      if (r.type === 'rejected') return r
      if (r.type === 'prepared') meta = r
      else if (r.type === 'complete') {
        const summary = r.summary ? normalizeRunSummary(r.summary) : undefined
        return { ...meta!, frames, transfers: r.transfers, ...(summary ? { summary } : {}) }
      } else if (r.type === 'frame' || r.type === 'delta') {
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
      let lastSummary: RunSummary | undefined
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
        if (r.type === 'breakpoint-hit') {
          this.onBreakpoint?.(r.hit as WorkerBreakpointHit)
          return
        }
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
        if (r.summary) lastSummary = r.summary
        const result: Replay = {
          ...r,
          summary: r.summary ?? lastSummary,
          links,
          priorities,
          read,
        }
        if (r.done) resolve(result)
        else publish?.(result)
      }
      worker.postMessage({
        blueprint: this.blueprint,
        seconds: this.seconds,
        revision: this.revision,
        strictBase: this.strictBase,
        catalog: this.catalog,
        traceEntityIds: this.traceEntityIds,
        compress: this.compress,
        breakpoints: this.breakpoints,
      })
    })
  }
}

export function compareBlueprintsInWorker(req: WorkerCompareRequest): Promise<WorkerCompareResult> {
  if (typeof Worker === 'undefined') {
    throw Error('当前运行环境不支持 Web Worker 语义比对')
  }
  return new Promise<WorkerCompareResult>((resolve, reject) => {
    const worker = new Worker(new URL('./replay.worker.ts', import.meta.url), { type: 'module' })
    const jobId = 'cmp-' + Date.now()
    const close = () => worker.terminate()
    const abort = () => {
      close()
      reject(new DOMException('已停止', 'AbortError'))
    }
    if (req.signal?.aborted) return abort()
    req.signal?.addEventListener('abort', abort, { once: true })
    worker.onerror = (e) => {
      close()
      reject(Error(e.message))
    }
    worker.onmessage = ({ data: r }) => {
      if (r.type === 'compare-progress' && r.id === jobId) {
        req.onProgress?.(r.pct, r.tick, r.totalTicks)
        return
      }
      if (r.type === 'compare-done' && r.id === jobId) {
        close()
        resolve(r.result as WorkerCompareResult)
        return
      }
      if (r.error) {
        close()
        reject(Error(r.error))
      }
    }
    worker.postMessage({
      type: 'compare',
      id: jobId,
      catalog: req.catalog,
      docA: req.docA,
      docB: req.docB,
      membersA: req.membersA,
      membersB: req.membersB,
      secondsA: req.secondsA,
      secondsB: req.secondsB ?? req.secondsA,
      strictBase: req.strictBase ?? false,
    })
  })
}

const imported = z.object({ blueprint: blueprintSchema, warnings: z.array(z.string()).default([]) })

export class NormalizeIndustrialBlueprintMessage {
  readonly blueprint: unknown
  readonly revision: number
  constructor(blueprint: unknown, revision: number) {
    this.blueprint = blueprint
    this.revision = revision
  }
  send() {
    return request('NormalizeIndustrialBlueprintMessage', imported, {
      revision: this.revision,
      blueprint: this.blueprint,
    })
  }
}

export class ImportLayoutMessage {
  readonly layout: unknown
  constructor(layout: unknown) {
    this.layout = layout
  }
  send() {
    return request('ImportLayoutMessage', imported, this.layout)
  }
}
