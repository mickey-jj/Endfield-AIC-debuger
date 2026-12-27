import { useMemo, useState } from 'react'
import { GitBranch, MapPin } from 'lucide-react'
import { FaultMaterials } from './FaultMaterials'
import { deviceTag, diagnoseAdvice, formatMajorEvents } from '../advisor'
import { label } from '../catalog'
import type { PageProps } from './types'
import { PageTurn, at, faultKinds, faultNames, fmt, pageSlice, stateColors, spanOf } from './DeviceMetrics'

const tabs = ['问题列表', '事件时间线', '排查建议'] as const
type Tab = typeof tabs[number]

// A line that never started can still be a direct source via its assigned recipe.
export function sourceIndex({ c, doc, s }: Pick<PageProps, 'c' | 'doc' | 's'>) {
  const sources = new Map<string, Set<string>>()
  const recipes = new Map(c.recipeDefinitions
    .filter((r) => !r.tags?.includes(c.consumptionRecipeTag ?? 'ConsumptionChannelRecipe'))
    .map((r) => [(r.ownerDeviceId ?? r.machineId) + '\0' + r.id, r]))
  for (const [id, m] of Object.entries(s.machines)) {
    const e = doc.entities[id]
    if (!m.producer || !e) continue
    const items = new Set(Object.keys(m.produced))
    const configured = e.config.channelRecipes
    if (configured && typeof configured === 'object') {
      for (const recipeId of Object.values(configured)) {
        if (typeof recipeId !== 'string') continue
        const recipe = recipes.get(e.definitionId + '\0' + recipeId)
        for (const output of recipe?.outputs ?? []) items.add(output.itemId)
      }
    }
    for (const item of items) {
      const ids = sources.get(item) ?? new Set<string>()
      ids.add(id)
      sources.set(item, ids)
    }
  }
  return sources
}

function Faults({ p, query }: { p: PageProps; query: string }) {
  const { c, doc, s, win, windowed, select, locate, seek } = p
  const [page, setPage] = useState(0)
  const [category, setCategory] = useState('')
  const [target, setTarget] = useState('')
  const sources = useMemo(() => sourceIndex({ c, doc, s }), [c, doc, s])
  const ids = sources.get(target)
  const faults = useMemo(() => Object.entries(s.machines).flatMap(([id, m]) => {
    if (ids && !ids.has(id)) return []
    const name = deviceTag(c, doc.entities, id) + ' · ' + id
    const data = windowed ? win.machineTicks?.[id] : m
    if (!data || !doc.entities[id] || !name.toLowerCase().includes(query)) return []
    return faultKinds.flatMap((kind) => {
      if ((category && category !== kind) || !data[kind]) return []
      return [{ id, name, kind, ticks: data[kind], first: m.faults[kind] }]
    })
  }).sort((a, b) => b.ticks - a.ticks), [category, ids, query, c, doc, win, s, windowed])
  const slice = pageSlice(faults, page, 5)
  const canInspect = !windowed || !!win.machineTicks
  return (
    <>
      <div className="aw-row">
        <select aria-label="问题类型" value={category} onChange={(e) => { setCategory(e.target.value); setPage(0) }}>
          <option value="">全部问题</option>
          {faultKinds.map((k) => <option key={k} value={k}>{faultNames[k]}</option>)}
        </select>
        {sources.size > 0 && <select aria-label="目标产物" value={target} onChange={(e) => { setTarget(e.target.value); setPage(0) }}>
          <option value="">全部产物</option>
          {[...sources.keys()].map((item) => <option key={item} value={item}>{label(c, item)}</option>)}
        </select>}
        <button onClick={() => p.investigate({itemId:target || Object.keys(s.produced)[0] || [...sources.keys()][0] || '',tab:'loss'})}>目标分析</button>
        <span className="aw-muted">按累计时长排序 · {faults.length} 项{win.estimated && ' · 边界按时长折算'}</span>
        <PageTurn {...slice} change={setPage} />
      </div>
      {ids && <div className="aw-row">
        <button onClick={() => select({ kind: 'item', id: target })}>{label(c, target)}</button>
        <span className="aw-muted">仅看全程产出过该物料或已配置相应配方的 {ids.size} 台设备</span>
      </div>}
      {!slice.values.length && <div className="aw-card ad-empty">
        {canInspect ? '当前区间没有符合筛选条件的问题' : '本次运行缺少设备分时记录，请切换至全程。'}
      </div>}
      {slice.values.map(({ id, name, kind, ticks, first }) => {
        const caption = faultNames[kind]
        const color = stateColors[kind]
        const path = first?.path ?? []
        const inWindow = first && first.tick > win.startTick && first.tick <= win.endTick
        return (
          <div key={id + kind} className="aw-card aw-stack ad-fault" style={{ borderLeftColor: color }}>
            <div className="aw-row">
              <strong style={{ color }}>{caption} {fmt(ticks / s.rate)}s</strong>
              <span className="aw-muted">{fmt(ticks * 100 / spanOf(win), 1)}%</span>
              <button onClick={() => select({ kind: 'machine', id })}>{name}</button>
              {first && inWindow && <button onClick={() => seek(first.tick)}>查看首发拍</button>}
            </div>
            {first && (
              <div className="aw-row">
                <button title="在编辑画布定位全程首次异常" onClick={() => locate(id, first.tick, { rootId: id, tick: first.tick, nodeIds: path })}>
                  <MapPin />{caption} · 第 {first.tick} 拍 · {name}
                </button>
                <span className="aw-muted">{inWindow ? '全程首发' : '全程首发在区间外'}</span>
              </div>
            )}
            {first?.materials?.length ? <FaultMaterials p={p} id={id} kind={kind} fault={first}/> : null}
            {path.length > 1 && <details>
              <summary>{kind === 'blocked' ? '下游' : '上游'} · 首发时的关联路径 · {path.length - 1} 个节点</summary>
              <div className="aw-row">
                {path.slice(1).map((node) => (
                  <button key={node} onClick={() => select({ kind: 'machine', id: node })}>
                    {deviceTag(c, doc.entities, node)} · {node}
                  </button>
                ))}
              </div>
            </details>}
          </div>
        )
      })}
    </>
  )
}

const eventKinds = [
  ['grid-blackout', '地区停电'],
  ['grid-backup', '备用供电'],
  ['power-loss', '设备断电'],
  ['storage-full', '满箱 / 满罐'],
  ['block-start', '输出堵塞'],
  ['warehouse-empty', '仓库断供'],
  ['warehouse-full', '仓库满载'],
  ['power-restore', '恢复供电'],
  ['first-output', '首次产出'],
] as const

function Events({ p, query }: { p: PageProps; query: string }) {
  const { c, doc, s, win, locate, seek, select } = p
  const [page, setPage] = useState(0)
  const [kindFilter, setKindFilter] = useState('')
  const formatted = useMemo(() => formatMajorEvents(c, doc.entities, s), [c, doc, s])
  const events = s.events.flatMap((ev, index) => {
    if (kindFilter && ev.kind !== kindFilter) return []
    const point = ev.kind === 'first-output' || ev.kind === 'power-restore'
    const before = ev.tick <= win.startTick && !(ev.tick === 0 && win.startTick === 0)
    if (ev.tick > win.endTick || (before && (point || (ev.endTick ?? Infinity) <= win.startTick + 1))) return []
    const t = formatted[index]
    const search = [
      t.title,
      t.detail,
      t.badge,
      ev.kind,
      ev.entityId,
      ev.entityId && deviceTag(c, doc.entities, ev.entityId),
      ev.itemId,
      ev.itemId && label(c, ev.itemId),
    ].join(' ').toLowerCase()
    return search.includes(query) ? [{ ev, t, index, before, point }] : []
  }).sort((a, b) => a.ev.tick - b.ev.tick)
  const slice = pageSlice(events, page)
  return (
    <>
      <div className="aw-row">
        <select aria-label="事件类型" value={kindFilter} onChange={(e) => { setKindFilter(e.target.value); setPage(0) }}>
          <option value="">全部事件</option>
          {eventKinds.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
        <b>记录 {events.length} 条</b>
        {s.droppedEventsCount > 0 && <span className="aw-neg">全程另有 {s.droppedEventsCount} 条未保留</span>}
        <PageTurn {...slice} change={setPage} />
      </div>
      <div className="aw-card">
        {!events.length && <div className="ad-empty">当前区间没有匹配的事件</div>}
        {slice.values.map(({ ev, t, index, before, point }) => {
          const time = before ? win.startTick + 1 : ev.tick
          const entity = ev.entityId
          const item = ev.itemId
          const end = Math.min(win.endTick, (ev.endTick ?? Infinity) - 1)
          return (
            <div className="ad-event" key={index}>
              <button onClick={() => seek(time)} title={'跳转到第 ' + time + ' 拍'}>{at(time / s.rate)}</button>
              <div>
                <b className={t.level === 'critical' ? 'aw-neg' : ''}>{t.title}</b>
                <div className="aw-muted">{before ? '延续自第 ' + ev.tick + ' 拍' : '第 ' + ev.tick + ' 拍'}
                  {!point && <> · 区间内 {fmt(Math.max(0, end - Math.max(1, time) + 1) / s.rate)}s</>}
                  {ev.occurrences && ev.occurrences > 1 && <> · 第 {ev.occurrences} 次</>}
                </div>
              </div>
              <div className="aw-row">
                {item && <button onClick={() => select({ kind: 'item', id: item })}>{label(c, item)}</button>}
                {entity && <button onClick={() => locate(entity, time)} title={deviceTag(c, doc.entities, entity)}><MapPin />定位</button>}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function AdviceList({ p, query }: { p: PageProps; query: string }) {
  const { c, doc, s, links, windowed, locate, select } = p
  const [page, setPage] = useState(0)
  const all = useMemo(() => windowed ? [] : diagnoseAdvice(c, doc.entities, s, links), [windowed, c, doc, s, links])
  const rows = all.filter((a) => [a.entityId, a.fix, a.entityId && deviceTag(c, doc.entities, a.entityId)].join(' ').toLowerCase().includes(query))
  const slice = pageSlice(rows, page, 4)
  if (windowed) return <div className="aw-card aw-row">
    建议需要全程事件与路径记录。
    <button onClick={() => p.range(0, s.ticks / s.rate)}>查看全程建议</button>
  </div>
  return (
    <>
      <div className="aw-row">
        <span className="aw-muted">由首发顺序与连接关系推断。改动前请核对现场，改动后复算。</span>
        <PageTurn {...slice} change={setPage} />
      </div>
      {!rows.length && <div className="aw-card ad-empty">没有匹配的排查建议</div>}
      {slice.values.map(({ id, entityId, fix, highlightChain, tick }) => (
        <div key={id} className="aw-card aw-stack">
          <div className="aw-row">
            {entityId && <button onClick={() => select({ kind: 'machine', id: entityId })}>{deviceTag(c, doc.entities, entityId)}</button>}
            {highlightChain && <button onClick={() => locate(highlightChain.rootId, highlightChain.tick, highlightChain)}>
              <GitBranch />查看关联设备
            </button>}
            {tick != null && <button onClick={() => p.seek(tick)}>第 {tick} 拍</button>}
          </div>
          <div>{fix}</div>
        </div>
      ))}
    </>
  )
}

export function DiagnosticsPage(p: PageProps) {
  const [tab, setTab] = useState<Tab>('问题列表')
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const View = tab === '问题列表' ? Faults : tab === '事件时间线' ? Events : AdviceList
  return (
    <div className="ad-view aw-stack">
      <div className="aw-row">
        {tabs.map((key) => <button key={key} className={key === tab ? 'active' : ''} aria-pressed={key === tab}
          onClick={() => { setTab(key); setSearch('') }}>{key}</button>)}
        <input type="search" aria-label="筛选诊断记录" placeholder={tab === '事件时间线' ? '事件、物料或 ID' : '设备名称或 ID'}
          value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <View p={p} query={query} />
    </div>
  )
}
