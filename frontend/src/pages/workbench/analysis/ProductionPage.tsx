import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { theoreticalTotals } from '../../../apis/simulation/analysis'
import { inferTopologicalRecipes } from '../blueprints'
import { label } from '../catalog'
import { MaterialTrend, MaterialSearch, ItemLink, fmt, matches, perMinute, signed, tone } from './MaterialTrend'
import type { PageProps } from './types'
import { PageTurn, pageSlice } from './DeviceMetrics'

function balanceRows(p: PageProps, theoretical: Record<string, number>, inferred: Set<string>) {
  const { c, win } = p
  const ids = new Set([...Object.keys(win.produced), ...Object.keys(win.consumed), ...Object.keys(theoretical)])
  return Array.from(ids, id => {
    const produced = win.produced[id] ?? 0
    const consumed = win.consumed[id] ?? 0
    const actual = perMinute(produced, win.durationSeconds)
    const demand = perMinute(consumed, win.durationSeconds)
    const net = perMinute(produced - consumed, win.durationSeconds)
    const rated = theoretical[id] ?? 0
    return { id, name: label(c, id), produced, consumed, actual, demand, net, rated,
      achievement: rated > 0 ? actual / rated * 100 : undefined, inferred: inferred.has(id) }
  })
}

function exportCsv(rows: ReturnType<typeof balanceRows>, { win, s }: PageProps) {
  const cells = [
    ['物品ID', '物品名称', '总产出', '总消耗', '生产/分', '消耗/分', '净产出/分', '理论产能/分', '达成率(%)', '理论来源', '起点(秒)', '终点(秒)', '区间估算'],
    ...rows.map(r => [r.id, r.name, r.produced, r.consumed, r.actual, r.demand, r.net, r.rated || '',
      r.achievement ?? '', r.inferred ? '拓扑推导理论值' : r.rated ? '显式配置' : '',
      win.startTick / s.rate, win.endTick / s.rate, win.estimated ? '是' : '否']),
  ]
  const csv = cells.map(row => row.map(value => {
    const raw = typeof value === 'number' ? String(value) : value.replace(/^[=+@\-\t\r]/, "'$&")
    return '"' + raw.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'aic-material-balance-' + win.startTick + '-' + win.endTick + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type SortKey = 'name' | 'actual' | 'demand' | 'net' | 'rated' | 'achievement'

function Recipes({ p, domain, query }: { p: PageProps; domain: number; query: string }) {
  const [page, setPage] = useState(0)
  const { c, doc, s } = p
  const rows = useMemo(() => {
    const recipes = new Map(c.recipeDefinitions.map(r => [(r.ownerDeviceId ?? r.machineId) + '\0' + r.id, r]))
    return Object.entries(s.machines).flatMap(([id, machine]) => {
      if (!machine.producer) return []
      const def = doc.entities[id]?.definitionId
      return Object.entries(machine.recipes).flatMap(([recipe, count]) => {
        const data = recipes.get(def + '\0' + recipe)
        const items = data ? [...data.inputs, ...data.outputs] : []
        if ((query || domain) && !items.some(item => matches(p, item.itemId, query, domain))) return []
        return [{ id, def, recipe, count, data }]
      })
    }).sort((a, b) => b.count - a.count)
  }, [c, doc, s, domain, query])
  const slice = pageSlice(rows, page, 8)
  const ingredients = (items?: { itemId: string; amount: number }[]) =>
    items?.length ? items.map(({ itemId, amount }, i) =>
      <div key={i}><ItemLink p={p} id={itemId} /> × {fmt(amount)}</div>) : '—'
  return <>
    <div className="aw-row">
      <strong>全程配方完成次数</strong>
      <span className="aw-muted">仅记录完整周期，按设备拆分。</span>
      <PageTurn {...slice} change={setPage} />
    </div>
    {rows.length ? <div className="mt-scroll"><table className="aw-table">
      <thead><tr><th>设备</th><th>每次输入</th><th>每次输出</th><th>周期</th><th>完成次数</th></tr></thead>
      <tbody>{slice.values.map(({id, def, recipe, count, data}) =>
        <tr key={id + '/' + recipe} title={recipe}>
          <td><button onClick={() => p.select({kind: 'machine', id})}>{label(c, def)} · {id}</button>
            {!data && <div>{recipe}</div>}</td>
          <td>{ingredients(data?.inputs)}</td><td>{ingredients(data?.outputs)}</td>
          <td>{data ? fmt(data.durationSeconds) + ' s' : '—'}</td>
          <td>{fmt(count)}</td>
        </tr>)}</tbody>
    </table></div> : <div className="aw-muted">没有匹配的配方完成记录。</div>}
  </>
}

export function ProductionPage(p: PageProps) {
  const { c, doc, selected } = p
  const [domain, setDomain] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [compare, setCompare] = useState<string[]>([])
  const [totals, setTotals] = useState(false)
  const [recipes, setRecipes] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; dir: number }>({ key: 'actual', dir: -1 })
  const { theoretical, inferred } = useMemo(() => {
    const theoretical = theoreticalTotals(c, doc).producedPerMin
    const inferred = new Set<string>()
    for (const output of inferTopologicalRecipes(c, doc).outputs) {
      if (output.inferred && output.perMin > 0 && !theoretical[output.itemId]) {
        theoretical[output.itemId] = output.perMin
        inferred.add(output.itemId)
      }
    }
    return { theoretical, inferred }
  }, [c, doc])
  const rows = balanceRows(p, theoretical, inferred).filter(r => {
    if (!matches(p, r.id, query, domain)) return false
    if (filter === 'low') return r.achievement !== undefined && r.achievement < 80
    if (filter === 'surplus') return r.net > .01
    if (filter === 'deficit') return r.net < -.01
    if (filter === 'balanced') return Math.abs(r.net) <= .01
    return true
  }).sort((a, b) => {
    const delta = sort.key === 'name' ? a.name.localeCompare(b.name, 'zh-CN')
      : (a[sort.key] ?? -1) - (b[sort.key] ?? -1)
    return sort.dir * delta || a.id.localeCompare(b.id)
  })
  const selectedId = selected?.kind === 'item' && rows.some(r => r.id === selected.id) ? selected.id : undefined
  const pinned = compare.filter(id => rows.some(r => r.id === id))
  const shown = pinned.length ? pinned : rows.length ? [selectedId ?? rows[0].id] : []
  const sources = useMemo(() => {
    const colors = new Map<string, number>()
    if (shown.length === 1) {
      for (const [id, machine] of Object.entries(p.s.machines)) {
        const produced = machine.produced[shown[0]]
        const consumed = machine.consumed[shown[0]]
        if (produced || consumed) colors.set(id, produced && consumed ? 0xc4a3ff : produced ? 0x59dbba : 0xffbf61)
      }
    }
    return colors
  }, [shown[0], shown.length, p.s])
  const header = (key: SortKey, title: string) => (
    <th aria-sort={sort.key === key ? sort.dir === 1 ? 'ascending' : 'descending' : 'none'}>
      <button onClick={() => setSort({ key, dir: sort.key === key ? -sort.dir : key === 'name' ? 1 : -1 })}>
        {title}{sort.key === key && (sort.dir === 1 ? ' ↑' : ' ↓')}
      </button>
    </th>
  )
  return <div className="aw-stack mt-page">
    <div className="aw-row">
      <button className={recipes ? '' : 'active'} onClick={() => setRecipes(false)}>物料收支</button>
      <button className={recipes ? 'active' : ''} onClick={() => setRecipes(true)}>全程配方</button>
      <MaterialSearch {...{query, setQuery, domain, setDomain}} />
      {!recipes && <>
      <select value={filter} aria-label="物料平衡筛选" onChange={e => setFilter(e.target.value)}>
        <option value="">全部收支</option>
        <option value="surplus">净产出</option><option value="deficit">净消耗</option>
        <option value="balanced">平衡 ±0.01/分</option><option value="low">达成率低于 80%</option>
      </select>
      <button onClick={() => setTotals(!totals)}>{totals ? '显示每分' : '显示总量'}</button>
      <button disabled={!rows.length} onClick={() => exportCsv(rows, p)}><Download/>导出 CSV</button>
      </>}
    </div>
    {recipes ? <Recipes key={query + domain} {...{p, query, domain}} /> : rows.length ? <>
      <section className="aw-card"><MaterialTrend p={p} ids={shown} /></section>
      <div className="aw-row">
        <strong>物料平衡总表 · {rows.length}</strong>
        <span className="aw-muted">勾选最多 3 种物料对比{inferred.size ? '　* 拓扑推导理论值' : ''}</span>
        {shown.length === 1 && <button onClick={() => p.investigate({itemId:shown[0],tab:'loss'})}>目标分析</button>}
        {!!sources.size && <button onClick={() => p.overlay(sources, label(c, shown[0]) + ' · 全程绿产橙耗紫兼有')}>
          画布查看全程产耗设备
        </button>}
        {compare.length > 0 && <button onClick={() => setCompare([])}>重置对比</button>}
      </div>
      <div className="mt-scroll">
        <table className="aw-table"><thead><tr>
          <th>对比</th>{header('name', '物料')}{header('actual', totals ? '总产出' : '生产/分')}
          {header('demand', totals ? '总消耗' : '消耗/分')}{header('net', '净值/分')}
          {header('rated', '理论/分')}{header('achievement', '达成率')}
        </tr></thead><tbody>
          {rows.map(r => <tr key={r.id} className={shown.includes(r.id) ? 'mt-on' : ''}>
            <td><input type="checkbox" aria-label={'对比 ' + r.name} checked={pinned.includes(r.id)}
              disabled={!pinned.includes(r.id) && pinned.length >= 3}
              onChange={e => setCompare(e.target.checked ? [...pinned, r.id] : pinned.filter(id => id !== r.id))}/></td>
            <td><ItemLink p={p} id={r.id}/></td>
            <td>{fmt(totals ? r.produced : r.actual)}</td><td>{fmt(totals ? r.consumed : r.demand)}</td>
            <td className={tone(r.net)}>{signed(r.net)}</td>
            <td>{r.rated ? fmt(r.rated) + (r.inferred ? '*' : '') : '—'}</td>
            <td>{r.achievement === undefined ? '—' : fmt(r.achievement) + '%'}</td>
          </tr>)}
        </tbody></table>
      </div>
    </> : <div className="aw-card aw-muted">未找到符合条件的产耗记录或配方。</div>}
  </div>
}
