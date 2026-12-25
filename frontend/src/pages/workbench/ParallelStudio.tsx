import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookmarkPlus,
  Layers,
  Package,
  Play,
  Plus,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import type { Blueprint, Catalog, Replay } from '../../api/model'
import { NormalizeIndustrialBlueprintMessage, ReplayIndustrialMessage } from '../../apis/simulation/messages'
import { forecast } from '../../apis/simulation/analysis'
import { combine } from './cases'
import { capabilities } from './capabilities'
import { humanBase, icon, label } from './catalog'
import {
  builtinBlueprintGroups,
  quickAnalyze,
  readBlueprintGroups,
  writeBlueprintGroups,
  type BlueprintGroup,
} from './blueprints'
import { diagnoseAdvice, formatMajorEvents } from './advisor'

type Member = {
  key: string
  kind: 'base' | 'draft' | 'library'
  ref: string
  name: string
  baseId: string
  copies: number
  doc?: Blueprint
}

type Props = {
  c: Catalog
  bases: Blueprint[]
  saved: Blueprint[]
  initialGroup?: BlueprintGroup
  close: () => void
  openInCanvas: (doc: Blueprint, seconds: number) => void
}

function fmtDuration(sec: number) {
  if (sec <= 0) return '现在'
  if (sec < 60) return `${Math.ceil(sec)} 秒`
  if (sec < 3600) return `${Math.ceil(sec / 60)} 分钟`
  return `${(sec / 3600).toFixed(1)} 小时`
}

export function ParallelStudio({ c, bases, saved, initialGroup, close, openInCanvas }: Props) {
  const [tab, setTab] = useState<'compose' | 'warehouse' | 'report'>('compose')
  const [members, setMembers] = useState<Member[]>(() =>
    bases.map((b) => ({
      key: 'base:' + b.baseId,
      kind: 'base',
      ref: b.baseId,
      name: b.name || humanBase(b.baseId),
      baseId: b.baseId,
      copies: 1,
      doc: b,
    })),
  )
  const [groups, setGroups] = useState<BlueprintGroup[]>(readBlueprintGroups)
  const [groupName, setGroupName] = useState('')
  const [seconds, setSeconds] = useState(300)
  const [bindPorts, setBindPorts] = useState(true)
  const [stock, setStock] = useState<Record<string, number>>({})
  const [rates, setRates] = useState<Record<string, number>>({})
  const [itemFilter, setItemFilter] = useState<'used' | 'minerals' | 'edited' | 'all'>('used')
  const [itemQuery, setItemQuery] = useState('')
  const [pickerQuery, setPickerQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ replay: Replay; merged: Blueprint }>()
  const [chartItem, setChartItem] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const docCache = useRef(new Map<string, Blueprint>())

  const builtinGroups = useMemo(() => builtinBlueprintGroups(c), [c])
  const minerals = useMemo(
    () => new Set(c.itemDefinitions.filter((i) => i.tags.includes('矿石')).map((i) => i.id)),
    [c],
  )
  const allItems = useMemo(
    () => c.rules.virtualWarehouseItems.filter((id) => !c.routeRules.infiniteItems.includes(id)),
    [c],
  )

  useEffect(() => () => abortRef.current?.abort(), [])

  async function resolveDoc(m: Member): Promise<Blueprint> {
    if (m.doc) return m.doc
    if (m.kind === 'base') {
      const found = bases.find((b) => b.baseId === m.ref)
      if (found) return found
    }
    if (m.kind === 'draft') {
      const found = saved.find((d) => d.blueprintId === m.ref || d.name === m.ref)
      if (found) return found
    }
    const cached = docCache.current.get(m.ref)
    if (cached) return cached
    const raw = await (await fetch('/' + m.ref)).json()
    const reply = await new NormalizeIndustrialBlueprintMessage(raw, 1).send()
    docCache.current.set(m.ref, reply.blueprint)
    return reply.blueprint
  }

  function applyGroup(g: BlueprintGroup) {
    const next: Member[] = []
    for (const s of g.sources) {
      if (s.kind === 'base') {
        const found = bases.find((b) => b.baseId === s.ref)
        if (found)
          next.push({
            key: 'base:' + found.baseId,
            kind: 'base',
            ref: found.baseId,
            name: found.name || humanBase(found.baseId),
            baseId: found.baseId,
            copies: s.copies ?? 1,
            doc: found,
          })
      } else if (s.kind === 'draft') {
        const found = saved.find((d) => String(d.blueprintId ?? d.name) === s.ref || d.name === s.ref)
        if (found) {
          const ref = String(found.blueprintId ?? found.name)
          next.push({
            key: 'draft:' + ref,
            kind: 'draft',
            ref,
            name: found.name,
            baseId: found.baseId,
            copies: s.copies ?? 1,
            doc: found,
          })
        }
      } else {
        const found = c.library.find((e) => e.url === s.ref || e.name === s.label)
        if (found)
          next.push({
            key: 'lib:' + found.url,
            kind: 'library',
            ref: found.url,
            name: found.name,
            baseId: found.baseId,
            copies: s.copies ?? 1,
          })
      }
    }
    if (next.length) {
      setMembers(next)
      setResult(undefined)
      setError('')
    }
  }

  useEffect(() => {
    if (initialGroup) applyGroup(initialGroup)
  }, [initialGroup])

  const usedItems = useMemo(() => {
    const set = new Set<string>()
    for (const m of members) {
      const doc = m.doc ?? docCache.current.get(m.ref)
      if (!doc) continue
      for (const id of quickAnalyze(c, doc).usedItems) {
        if (allItems.includes(id)) set.add(id)
      }
    }
    return set
  }, [members, c, allItems, result])

  const visibleItems = useMemo(() => {
    const q = itemQuery.trim().toLowerCase()
    return allItems
      .filter((id) => {
        if (q && !(label(c, id) + id).toLowerCase().includes(q)) return false
        if (itemFilter === 'used') return usedItems.size > 0 ? usedItems.has(id) || minerals.has(id) : minerals.has(id)
        if (itemFilter === 'minerals') return minerals.has(id)
        if (itemFilter === 'edited') return (stock[id] ?? 0) > 0 || (rates[id] ?? 0) > 0
        return true
      })
      .sort((a, b) => Number(usedItems.has(b)) - Number(usedItems.has(a)) || Number(minerals.has(b)) - Number(minerals.has(a)))
  }, [allItems, itemQuery, itemFilter, usedItems, minerals, stock, rates, c])

  function addCandidate(candidate: Omit<Member, 'copies'>) {
    setMembers((prev) => {
      const idx = prev.findIndex((m) => m.key === candidate.key)
      if (idx >= 0) return prev.map((m, i) => (i === idx ? { ...m, copies: Math.min(8, m.copies + 1) } : m))
      return [...prev, { ...candidate, copies: 1 }]
    })
    setResult(undefined)
  }

  function saveCurrentGroup() {
    const name = groupName.trim()
    if (!name || !members.length) return
    const next: BlueprintGroup = {
      id: 'grp-' + crypto.randomUUID(),
      name,
      description: `${members.length} 项蓝图 · 共 ${members.reduce((s, m) => s + m.copies, 0)} 份副本`,
      sources: members.map((m) => ({ kind: m.kind, ref: m.ref, label: m.name, copies: m.copies })),
    }
    const list = [next, ...groups.filter((g) => g.name !== name)]
    writeBlueprintGroups(list)
    setGroups(list)
    setGroupName('')
  }

  function removeGroup(id: string) {
    const list = groups.filter((g) => g.id !== id)
    writeBlueprintGroups(list)
    setGroups(list)
  }

  async function buildCombined(): Promise<Blueprint> {
    const docs: Blueprint[] = []
    for (const m of members) {
      const resolved = await resolveDoc(m)
      for (let i = 0; i < m.copies; i++) {
        docs.push(m.copies > 1 ? { ...resolved, name: `${m.name} #${i + 1}` } : resolved)
      }
    }
    if (!docs.length) throw Error('请至少选择一张蓝图或基地')
    const merged = docs.length === 1 ? { ...docs[0], blueprintId: crypto.randomUUID() } : combine(c, docs)

    const entities = { ...merged.entities }
    const slotLinks = merged.slotLinks.slice()
    if (bindPorts) {
      for (const id of merged.entityOrder) {
        const e = entities[id]
        const def = c.defs[e.definitionId]
        if (!def || !def.inspectors.some((i) => i.type === 'warehouse-item-link')) continue
        for (const s of capabilities(def).slots) {
          if (!s.warehouse) continue
          const link = slotLinks.find(
            (l) =>
              l.source.entityId === e.id &&
              l.source.storageSlotGroupId === s.group &&
              l.source.slotId === s.id &&
              l.target.entityId === 'warehouse',
          )
          const itemId = String(
            e.config[s.prefix + 'initialItemType'] ?? link?.target.slotId ?? s.initialItemType ?? '',
          )
          if (!allItems.includes(itemId)) continue
          entities[id] = {
            ...entities[id],
            config: {
              ...entities[id].config,
              [s.prefix + 'ignoreStock']: false,
              [s.prefix + 'initialCount']: 0,
            },
          }
          if (link) {
            slotLinks[slotLinks.indexOf(link)] = { ...link, target: { ...link.target, slotId: itemId } }
          } else {
            slotLinks.push({
              id: crypto.randomUUID(),
              linkType: 'share-all',
              source: { entityId: e.id, storageSlotGroupId: s.group, slotId: s.id },
              target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: itemId },
            })
          }
        }
      }
    }

    const customStock = Object.fromEntries(Object.entries(stock).filter(([, n]) => n > 0))
    const customRates = Object.fromEntries(Object.entries(rates).filter(([, n]) => n > 0))
    const mergedStock = { ...(merged.aicWarehouse?.stock ?? {}), ...customStock }
    const mergedRates = { ...(merged.aicWarehouse?.rates ?? {}), ...customRates }

    return {
      ...merged,
      name: `多基地并行 · ${members.length} 项`,
      entities,
      slotLinks,
      aicWarehouse: {
        stock: mergedStock,
        rates: mergedRates,
      },
    }
  }

  async function runParallel() {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 536870911) {
      setError('仿真时长需为 1 至 536870911 的整数秒')
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError('')
    setProgress('正在合并蓝图与初始化共享仓…')
    setTab('report')
    try {
      const merged = await buildCombined()
      const res = await new ReplayIndustrialMessage(merged, seconds, 1, false, c).send(
        controller.signal,
        (partial) => {
          if (controller.signal.aborted) return
          const sec = partial.latest?.elapsedSimulationSeconds ?? 0
          setProgress(`并行计算中 ${sec} / ${seconds} s · 运输 ${partial.transfers} 次`)
        },
      )
      if (controller.signal.aborted) return
      if (res.verdict === 'Rejected') {
        setError('仿真被拒绝：' + res.issues.join(' · '))
      } else {
        setResult({ replay: res, merged })
        setProgress('')
        const keys = Object.keys(res.summary?.warehouse ?? {}).filter((k) => !res.summary?.warehouse[k]?.infinite)
        if (keys.length && !keys.includes(chartItem)) setChartItem(keys[0])
      }
    } catch (err) {
      if (!controller.signal.aborted) setError((err as Error).message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const summary = result?.replay.summary
  const warehouseRows = useMemo(() => {
    if (!summary) return []
    const dur = summary.ticks / (summary.rate || 4)
    return Object.entries(summary.warehouse)
      .filter(([, w]) => !w.infinite)
      .map(([id, w]) => {
        const pr = forecast(w, dur)
        const netPerMin = dur > 0 ? ((w.count - w.start) * 60) / dur : 0
        const risk: 'full' | 'empty' | 'ok' =
          netPerMin > 0 && w.cap && (w.count >= w.cap || (pr.eta !== undefined && pr.eta < 7200))
            ? 'full'
            : netPerMin < 0 && (w.count === 0 || (pr.eta !== undefined && pr.eta < 7200))
              ? 'empty'
              : 'ok'
        return { id, w, pr, netPerMin, risk }
      })
      .sort((a, b) => {
        const score = (r: 'full' | 'empty' | 'ok') => (r === 'empty' ? 0 : r === 'full' ? 1 : 2)
        return score(a.risk) - score(b.risk) || Math.abs(b.netPerMin) - Math.abs(a.netPerMin)
      })
  }, [summary])

  const advice = useMemo(
    () => (summary && result ? diagnoseAdvice(c, result.merged.entities, summary) : []),
    [c, result, summary],
  )
  const majorEvents = useMemo(
    () => (summary && result ? formatMajorEvents(c, result.merged.entities, summary) : []),
    [c, result, summary],
  )

  const candidates = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    const list: Omit<Member, 'copies'>[] = [
      ...bases.map((b) => ({
        key: 'base:' + b.baseId,
        kind: 'base' as const,
        ref: b.baseId,
        name: b.name || humanBase(b.baseId),
        baseId: b.baseId,
        doc: b,
      })),
      ...saved.map((d) => {
        const ref = String(d.blueprintId ?? d.name)
        return {
          key: 'draft:' + ref,
          kind: 'draft' as const,
          ref,
          name: d.name,
          baseId: d.baseId,
          doc: d,
        }
      }),
      ...c.library
        .filter((e) => !e.fixture)
        .map((e) => ({
          key: 'lib:' + e.url,
          kind: 'library' as const,
          ref: e.url,
          name: e.name,
          baseId: e.baseId,
        })),
    ]
    return q ? list.filter((x) => (x.name + humanBase(x.baseId)).toLowerCase().includes(q)) : list
  }, [bases, saved, c.library, pickerQuery])

  const history = summary?.warehouseHistory ?? []
  const activeChartKey = chartItem || warehouseRows[0]?.id || ''
  const chartMeta = useMemo(() => {
    if (!history.length || !activeChartKey) return undefined
    const vals = history.map((h) => h.stock[activeChartKey] ?? 0)
    const minV = Math.min(...vals)
    const maxV = Math.max(...vals)
    const pad = maxV === minV ? Math.max(10, Math.round(maxV * 0.05)) : Math.max(1, (maxV - minV) * 0.12)
    const lo = Math.max(0, minV - pad)
    const hi = maxV + pad
    const span = Math.max(1, hi - lo)
    const endTick = Math.max(1, history.at(-1)!.tick)
    const points = history
      .map((h, i) => `${((1000 * h.tick) / endTick).toFixed(1)},${(166 - (150 * (vals[i] - lo)) / span).toFixed(1)}`)
      .join(' ')
    return { points, minV, maxV }
  }, [history, activeChartKey])

  return (
    <div className="shade" onClick={close}>
      <div
        className="dialog parallelDialog"
        role="dialog"
        aria-modal="true"
        aria-label="多基地并行与仓储余量分析"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="head row">
          <Layers />
          <b>多基地并行 · 仓储余量分析</b>
          <div className="row parallelRunBar">
            {[60, 300, 600, 3600].map((n, i) => (
              <button
                key={n}
                className={seconds === n ? 'activeChip' : 'chipBtn'}
                disabled={busy}
                onClick={() => setSeconds(n)}
              >
                {['1 分', '5 分', '10 分', '1 小时'][i]}
              </button>
            ))}
            <input
              type="number"
              aria-label="并行仿真秒数"
              disabled={busy}
              min={1}
              max={536870911}
              value={seconds || ''}
              onChange={(e) => setSeconds(+e.target.value)}
            />
            <span>秒</span>
            <button
              className="primary"
              onClick={() => (busy ? abortRef.current?.abort() : void runParallel())}
            >
              {busy ? (
                <>
                  <Square />
                  停止
                </>
              ) : (
                <>
                  <Play fill="currentColor" />
                  运行并行分析
                </>
              )}
            </button>
          </div>
          <button title="关闭" onClick={close}>
            <X />
          </button>
        </div>

        <div className="tabs row parallelTabs">
          <button className={tab === 'compose' ? 'on' : ''} onClick={() => setTab('compose')}>
            1. 蓝图组编排（{members.reduce((s, m) => s + m.copies, 0)}）
          </button>
          <button className={tab === 'warehouse' ? 'on' : ''} onClick={() => setTab('warehouse')}>
            2. 初始库存与外界产速
          </button>
          <button className={tab === 'report' ? 'on' : ''} onClick={() => setTab('report')}>
            3. 仓储余量与诊断报告
          </button>
        </div>

        {error && (
          <div className="parallelAlert row" role="alert">
            <AlertTriangle />
            <span>{error}</span>
          </div>
        )}

        {tab === 'compose' && (
          <div className="parallelGrid">
            <section className="parallelCol">
              <h3>快捷套装与我的蓝图组</h3>
              <div className="scroll parallelList">
                <div className="groupCard">
                  <div className="row justify-between">
                    <b>当前本机全部基地（{bases.length} 座）</b>
                    <button
                      onClick={() =>
                        setMembers(
                          bases.map((b) => ({
                            key: 'base:' + b.baseId,
                            kind: 'base',
                            ref: b.baseId,
                            name: b.name || humanBase(b.baseId),
                            baseId: b.baseId,
                            copies: 1,
                            doc: b,
                          })),
                        )
                      }
                    >
                      一键载入
                    </button>
                  </div>
                </div>
                {builtinGroups.map((g) => (
                  <div className="groupCard" key={g.id}>
                    <div className="row justify-between">
                      <b>{g.name}</b>
                      <button className="primary" onClick={() => applyGroup(g)}>
                        载入套装
                      </button>
                    </div>
                    <small>{g.description}</small>
                  </div>
                ))}
                {groups.map((g) => (
                  <div className="groupCard" key={g.id}>
                    <div className="row justify-between">
                      <b>{g.name}</b>
                      <div className="row">
                        <button onClick={() => applyGroup(g)}>载入</button>
                        <button title="删除蓝图组" onClick={() => removeGroup(g.id)}>
                          <Trash2 />
                        </button>
                      </div>
                    </div>
                    <small>{g.description}</small>
                  </div>
                ))}

                <h3>添加单张蓝图</h3>
                <input
                  type="search"
                  placeholder="搜索本机基地、草稿或公开蓝图"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                />
                {candidates.slice(0, 30).map((cand) => (
                  <div className="row blockrow justify-between" key={cand.key}>
                    <div className="truncate">
                      <b>{cand.name}</b> <small>{humanBase(cand.baseId)}</small>
                    </div>
                    <button onClick={() => addCandidate(cand)}>
                      <Plus />
                      加入
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section className="parallelCol">
              <h3>已选并行蓝图（共 {members.reduce((s, m) => s + m.copies, 0)} 份）</h3>
              <div className="scroll parallelList">
                {!members.length && <p>请从左侧载入套装或添加蓝图。</p>}
                {members.map((m) => (
                  <div className="row blockrow justify-between" key={m.key}>
                    <div className="truncate">
                      <b>{m.name}</b>
                      <small> · {humanBase(m.baseId)}</small>
                    </div>
                    <div className="row">
                      <button
                        disabled={m.copies <= 1}
                        onClick={() =>
                          setMembers((prev) =>
                            prev.map((x) => (x.key === m.key ? { ...x, copies: x.copies - 1 } : x)),
                          )
                        }
                      >
                        -
                      </button>
                      <span>× {m.copies}</span>
                      <button
                        onClick={() =>
                          setMembers((prev) =>
                            prev.map((x) => (x.key === m.key ? { ...x, copies: Math.min(8, x.copies + 1) } : x)),
                          )
                        }
                      >
                        +
                      </button>
                      <button
                        title="移除"
                        onClick={() => setMembers((prev) => prev.filter((x) => x.key !== m.key))}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="row parallelSaveRow">
                <input
                  placeholder="输入蓝图组名称（保存以便复用）"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                />
                <button disabled={!groupName.trim() || !members.length} onClick={saveCurrentGroup}>
                  <BookmarkPlus />
                  保存蓝图组
                </button>
              </div>
            </section>
          </div>
        )}

        {tab === 'warehouse' && (
          <div className="parallelWarehouse">
            <div className="row flex-wrap">
              {(
                [
                  ['used', '本组用到 / 矿石'],
                  ['minerals', '全部矿石'],
                  ['edited', '已配置'],
                  ['all', '全部物品'],
                ] as const
              ).map(([k, title]) => (
                <button
                  key={k}
                  className={itemFilter === k ? 'activeChip' : 'chipBtn'}
                  onClick={() => setItemFilter(k)}
                >
                  {title}
                </button>
              ))}
              <input
                type="search"
                className="ml-auto"
                placeholder="搜索物品名称或 ID"
                value={itemQuery}
                onChange={(e) => setItemQuery(e.target.value)}
              />
            </div>
            <div className="row flex-wrap">
              <button
                onClick={() => {
                  const next = { ...stock }
                  for (const id of minerals) next[id] = 90000
                  setStock(next)
                }}
              >
                全部矿石置满 90,000
              </button>
              <button
                onClick={() => {
                  const next = { ...rates }
                  for (const id of minerals) next[id] = 120
                  setRates(next)
                }}
              >
                矿石外界产速设为 120/分
              </button>
              <button
                onClick={() => {
                  setStock({})
                  setRates({})
                }}
              >
                清空自定义
              </button>
              <label className="row ml-auto">
                <input type="checkbox" checked={bindPorts} onChange={(e) => setBindPorts(e.target.checked)} />
                自动绑定取货口至共享仓库（真实库存消耗）
              </label>
            </div>
            <div className="stockLine stockLineHead">
              <b>物品（{visibleItems.length}）</b>
              <b>初始库存（0–90,000）</b>
              <b>外界产速 / 分（0–100,000）</b>
            </div>
            <div className="scroll">
              {visibleItems.map((id) => (
                <div key={id} className="stockLine">
                  <span className="row" title={id}>
                    <img width="26" height="26" alt="" src={icon(c, id)} />
                    {label(c, id)}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={90000}
                    aria-label={'并行初始库存 ' + id}
                    value={stock[id] ?? 0}
                    onChange={(ev) =>
                      setStock({
                        ...stock,
                        [id]: Math.min(90000, Math.max(0, Math.trunc(+ev.target.value || 0))),
                      })
                    }
                  />
                  {minerals.has(id) ? (
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      aria-label={'并行外界产速 ' + id}
                      value={rates[id] ?? 0}
                      onChange={(ev) =>
                        setRates({
                          ...rates,
                          [id]: Math.min(100000, Math.max(0, Math.trunc(+ev.target.value || 0))),
                        })
                      }
                    />
                  ) : (
                    <span className="muted">—</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'report' && (
          <div className="parallelReportWrap">
            {busy && <p className="good">{progress || '正在并行仿真…'}</p>}
            {!busy && !result && (
              <div className="parallelEmpty">
                <Package />
                <p>先编排蓝图组并配置初始库存与外界产速，再点击右上角「运行并行分析」。</p>
              </div>
            )}
            {result && summary && (
              <>
                <div className="parallelKpis">
                  <div className="kpiCard">
                    <small>总功耗</small>
                    <strong>{result.replay.latest?.totalPowerDemand ?? 0} kW</strong>
                  </div>
                  <div className="kpiCard">
                    <small>断供风险</small>
                    <strong className={warehouseRows.some((r) => r.risk === 'empty') ? 'warn' : 'good'}>
                      {warehouseRows.filter((r) => r.risk === 'empty').length} 项
                    </strong>
                  </div>
                  <div className="kpiCard">
                    <small>爆仓风险</small>
                    <strong className={warehouseRows.some((r) => r.risk === 'full') ? 'warn' : 'good'}>
                      {warehouseRows.filter((r) => r.risk === 'full').length} 项
                    </strong>
                  </div>
                  <div className="kpiCard">
                    <small>大事件</small>
                    <strong>{majorEvents.length} 条</strong>
                  </div>
                  <button
                    className="primary"
                    onClick={() => {
                      openInCanvas(result.merged, seconds)
                      close()
                    }}
                  >
                    <Activity />
                    在主画布查看并行实况
                  </button>
                </div>

                <div className="parallelReportSplit">
                  <section className="parallelMaster">
                    <div className="row justify-between parallelMasterHead">
                      <span>仓储余量明细（{warehouseRows.length} 种）</span>
                      <small>点击任意行联动右侧曲线</small>
                    </div>
                    <div className="whTableHeader">
                      <span>物品</span>
                      <span>起 → 终库存</span>
                      <span>净速率</span>
                      <span>仓容占比</span>
                      <span>余量预测</span>
                    </div>
                    <div className="scroll warehouseTable">
                      {!warehouseRows.length && (
                        <p className="p-4">
                          本次仿真未记录有限仓储物品变动，可勾选「自动绑定取货口至共享仓库」后重跑。
                        </p>
                      )}
                      {warehouseRows.map(({ id, w, pr, netPerMin, risk }) => {
                        const cap = w.cap ?? 90000
                        const pct = Math.min(100, Math.round((w.count * 100) / cap))
                        return (
                          <button
                            key={id}
                            type="button"
                            className={'whRow ' + (activeChartKey === id ? 'selected ' : '') + risk}
                            onClick={() => setChartItem(id)}
                          >
                            <span className="row truncate">
                              <img width="24" height="24" alt="" src={icon(c, id)} />
                              <b className="truncate">{label(c, id)}</b>
                            </span>
                            <span>
                              {w.start} → <b>{w.count}</b>
                            </span>
                            <span className={netPerMin < 0 ? 'warn' : netPerMin > 0 ? 'good' : 'muted'}>
                              {netPerMin > 0 ? '+' : ''}
                              {Number(netPerMin.toFixed(1))} / 分
                            </span>
                            <div className="whBar">
                              <div style={{ width: pct + '%' }} className={risk} />
                            </div>
                            <span className={risk === 'ok' ? 'muted' : 'warn'}>
                              {pr.eta !== undefined
                                ? `${fmtDuration(pr.eta)}后${netPerMin < 0 ? '耗尽' : '爆仓'}`
                                : pr.text}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </section>

                  <aside className="scroll parallelDetail">
                    {activeChartKey && chartMeta && (
                      <div className="parallelChartBox">
                        <div className="row justify-between">
                          <b>仓储趋势 · {label(c, activeChartKey)}</b>
                          <small>
                            {summary.warehouse[activeChartKey]?.start ?? 0} →{' '}
                            {summary.warehouse[activeChartKey]?.count ?? 0}（谷 {chartMeta.minV} / 峰{' '}
                            {chartMeta.maxV}）
                          </small>
                        </div>
                        <svg className="trend" viewBox="0 0 1000 180" preserveAspectRatio="none">
                          <polygon
                            points={`0,180 ${chartMeta.points} 1000,180`}
                            fill="#ffe43b1c"
                            stroke="none"
                          />
                          <polyline points={chartMeta.points} fill="none" stroke="#ffe43b" strokeWidth={3} />
                        </svg>
                      </div>
                    )}

                    {advice.length > 0 && (
                      <div className="parallelAdviceList">
                        {advice.slice(0, 4).map((a) => (
                          <div key={a.id} className={'adviceCard ' + a.level}>
                            <b>{a.title}</b>
                            <p>{a.cause}</p>
                            <small className="adviceFix">建议：{a.fix}</small>
                          </div>
                        ))}
                      </div>
                    )}

                    {majorEvents.length > 0 && (
                      <div className="parallelTimeline">
                        <h4>并行大事件时间轴（{majorEvents.length}）</h4>
                        {majorEvents.slice(0, 10).map((ev, i) => (
                          <div key={i} className={'blockrow eventRow ' + ev.level}>
                            <div className="row">
                              <span className={'eventBadge ' + ev.level}>{ev.badge}</span>
                              <b>{ev.seconds} s</b>
                              <strong className="truncate">{ev.title}</strong>
                            </div>
                            <small>{ev.detail}</small>
                          </div>
                        ))}
                      </div>
                    )}
                  </aside>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
