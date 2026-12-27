import { useState } from 'react'
import { isStorageContainerDefinition, readSlotCapacity } from '../../../apis/simulation/deviceState'
import { label } from '../catalog'
import { PageTurn, pageSlice } from './DeviceMetrics'
import { ItemLink, MaterialSearch, MaterialTrend, fmt, signed, matches, tone } from './MaterialTrend'
import type { PageProps } from './types'

const tabs = ['基地仓库', '库存分布', '储存设备', '设备缓存', '在途物料'] as const
type Tab = typeof tabs[number]

function inventoryGroup(p: PageProps, definitionId: string) {
  const def = p.c.defs[definitionId]
  return p.c.transportByDefinitionId[def.id] ? '在途物料'
    : isStorageContainerDefinition(def) ? '储存设备' : '设备缓存'
}

function Distribution({ p, domain, query }: { p: PageProps; domain: number; query: string }) {
  const { frame, doc } = p
  if (!frame) return <div className="aw-card aw-muted">未加载当前回放帧</div>
  const rows = new Map<string, {储存设备: number; 设备缓存: number; 在途物料: number; locations: Map<string, number>}>()
  function row(id: string) {
    const entry = rows.get(id) ?? { 储存设备: 0, 设备缓存: 0, 在途物料: 0, locations: new Map<string, number>() }
    rows.set(id, entry)
    return entry
  }
  for (const id of Object.keys(frame.warehouseStats?.items ?? {})) row(id)
  for (const [id, device] of Object.entries(frame.devices)) {
    const defId = doc.entities[id]?.definitionId
    if (!p.c.defs[defId]) continue
    const group = inventoryGroup(p, defId)
    for (const slot of device.slotItems) {
      if (!slot.itemType || slot.count <= 0 || slot.ignoreStock) continue
      const entry = row(slot.itemType)
      entry[group] += slot.count
      entry.locations.set(id, group === '在途物料' ? 0x51dcf1 : group === '储存设备' ? 0x59dbba : 0xffbf61)
    }
  }
  const entries = [...rows].filter(([id]) => matches(p, id, query, domain))
  return <>
    <span className="aw-muted">第 {frame.tickNumber} 拍 · 统计有限槽位实存，按物料查看所在设备。</span>
    {entries.length ? <div className="mt-scroll"><table className="aw-table">
      <thead><tr><th>物料</th><th>基地仓库</th><th>储存设备</th><th>设备缓存</th><th>在途物料</th><th>位置</th></tr></thead>
      <tbody>{entries.map(([id, entry]) => {
        const w = frame.warehouseStats?.items[id]
        return <tr key={id}>
          <td><ItemLink p={p} id={id}/></td>
          <td>{!frame.warehouseStats ? '—' : w?.infinite ? '∞' : fmt(w?.warehouseCount ?? 0)}</td>
          <td>{fmt(entry.储存设备)}</td><td>{fmt(entry.设备缓存)}</td><td>{fmt(entry.在途物料)}</td>
          <td><button disabled={!entry.locations.size} onClick={() => p.overlay(entry.locations,
            label(p.c,id) + ' · 第 ' + frame.tickNumber + ' 拍 · 绿储存 橙缓存 蓝在途')}>查看画布</button></td>
        </tr>
      })}</tbody>
    </table></div> : <div className="aw-muted">当前帧没有匹配的库存。</div>}
  </>
}

function StockSlots({ p, tab, domain, query }: { p: PageProps; tab: Tab; domain: number; query: string }) {
  const [page, setPage] = useState(0)
  const { c, frame, doc } = p
  if (!frame) return <div className="aw-card aw-muted">未加载当前回放帧</div>
  const rows = doc.entityOrder.flatMap(id => {
    const entity = doc.entities[id]
    const def = c.defs[entity.definitionId]
    const snapshot = frame.devices[id]
    if (!def || !snapshot) return []
    const category = inventoryGroup(p, def.id)
    if (category !== tab) return []
    const slots = snapshot.slotItems
    return slots.flatMap((slot, index) => {
      if (!slot.itemType && (query || domain || tab !== '储存设备')) return []
      if (slot.itemType && !matches(p, slot.itemType, query, domain)) return []
      const group = def.storageSlotGroups.findIndex(g => g.id === slot.storageGroupId)
      const cell = def.storageSlotGroups[group]?.slots.findIndex(s => s.id === slot.slotId) ?? -1
      const cap = readSlotCapacity(def, group, cell, entity.config)
      const infinite = slot.ignoreStock ?? entity.config[`storageSlotGroups[${group}].slots[${cell}].ignoreStock`] === true
      return [{ id, def: def.id, slot, index, cap, infinite }]
    })
  })
  const slice = pageSlice(rows, page, 12)
  return <>
    <div className="aw-row"><b>游标快照 · 第 {frame.tickNumber} 拍</b>
      <span className="aw-muted">{rows.length} 格 · 按设备与槽位独立显示</span>
      <PageTurn {...slice} change={setPage} />
    </div>
    {rows.length ? <div className="mt-scroll"><table className="aw-table">
      <thead><tr><th>设备</th><th>槽位</th><th>物料</th><th>数量</th><th>预留</th><th>容量</th></tr></thead>
      <tbody>{slice.values.map(({ id, def, slot, index, cap, infinite }) =>
        <tr key={id + '/' + index}>
          <td><button onClick={() => p.select({ kind:'machine', id })}>{label(c, def)} · {id}</button></td>
          <td title={slot.storageGroupId + '/' + slot.slotId}>#{index + 1}</td>
          <td>{slot.itemType ? <ItemLink p={p} id={slot.itemType}/> : '空槽'}</td>
          <td>{infinite ? '∞' : fmt(slot.count)}</td><td>{fmt(slot.reserved)}</td>
          <td>{cap > 0 && !infinite ? fmt(cap) : '—'}</td>
        </tr>)}</tbody>
    </table></div> : <div className="aw-card aw-muted">当前帧没有匹配的槽位</div>}
  </>
}

export function StoragePage(p: PageProps) {
  const [tab, setTab] = useState<Tab>('基地仓库')
  const [domain, setDomain] = useState(0)
  const [query, setQuery] = useState('')
  const [order, setOrder] = useState('eta')
  const [focus, setFocus] = useState('')
  const items = Object.entries(p.win.warehouseForecast).filter(([id]) => matches(p, id, query, domain))
    .sort(([, a], [, b]) => {
      if (order === 'count') return b.endCount - a.endCount
      if (order === 'trend') return Math.abs(b.netPerMin) - Math.abs(a.netPerMin)
      return (a.etaSeconds ?? Infinity) - (b.etaSeconds ?? Infinity) ||
        Math.abs(b.endCount - b.startCount) - Math.abs(a.endCount - a.startCount)
    })
  const ids = items.filter(([, w]) => !w.infinite).map(([id]) => id)
  const shown = [focus, p.selected?.kind === 'item' ? p.selected.id : '', ids[0]].find(id => ids.includes(id))
  return <div className="aw-stack mt-page">
    <div className="aw-row">
      {tabs.map(k => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{k}</button>)}
      <MaterialSearch {...{ query, setQuery, domain, setDomain }} />
    </div>
    {tab === '库存分布' ? <Distribution {...{p, domain, query}} /> :
      tab !== '基地仓库' ? <StockSlots key={tab + domain + query} {...{p, tab, domain, query}} /> :
      items.length ? <>
        {shown && <section className="aw-card"><MaterialTrend p={p} ids={[shown]} warehouse /></section>}
        <div className="aw-row">
          <strong>仓库预测</strong>
          <select value={order} onChange={e => setOrder(e.target.value)} aria-label="仓库排序">
            <option value="eta">临界时间优先</option><option value="trend">变化最快优先</option><option value="count">库存最多优先</option>
          </select>
          <span className="aw-muted">按区间库存线性外推，至少观察 60 秒。</span>
        </div>
        <div className="mt-scroll"><table className="aw-table">
          <thead><tr><th>物料</th><th>区间初</th><th>区间末</th><th>上限</th><th>趋势/分</th><th>拟合 R²</th><th>预测</th></tr></thead>
          <tbody>{items.map(([id, w]) => <tr key={id} className={shown === id ? 'mt-on' : ''}>
            <td><ItemLink p={p} id={id} />
              {!w.infinite && <button aria-label={'查看库存趋势 ' + label(p.c, id)} className={shown === id ? 'active' : ''}
                onClick={() => setFocus(id)}>趋势</button>}
            </td>
            <td>{w.infinite ? '∞' : fmt(w.startCount)}</td><td>{w.infinite ? '∞' : fmt(w.endCount)}</td>
            <td>{w.cap && !w.infinite ? fmt(w.cap) : '—'}</td>
            <td className={tone(w.netPerMin)}>{w.infinite || w.r2 === undefined ? '—' : signed(w.netPerMin)}</td>
            <td>{w.r2 === undefined ? '—' : fmt(w.r2)}</td><td>{w.text}</td>
          </tr>)}</tbody>
        </table></div>
      </> : <div className="aw-card aw-muted">当前没有匹配的仓库物料。</div>}
  </div>
}
