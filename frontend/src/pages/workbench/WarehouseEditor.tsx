import { useState } from 'react'
import type { Blueprint, Catalog } from '../../api/model'
import { capabilities } from './capabilities'
import { icon, label } from './catalog'

type Props = { c: Catalog; doc: Blueprint; close: () => void; apply: (doc: Blueprint) => void }

export function WarehouseEditor({ c, doc, close, apply }: Props) {
  const [query, search] = useState('')
  const [bind, setBind] = useState(false)
  const [stock, setStock] = useState(doc.aicWarehouse?.stock ?? {})
  const [rates, setRates] = useState(doc.aicWarehouse?.rates ?? {})
  const legacy = new Set(
    Object.values(doc.entities).flatMap((e) =>
      Array.isArray(e.config.aicWarehouse90000) ? e.config.aicWarehouse90000 : [],
    ),
  )
  const start = (id: string) => (legacy.has('*') || legacy.has(id) ? 90000 : 0)
  const minerals = new Set(c.itemDefinitions.filter((i) => i.tags.includes('矿石')).map((i) => i.id))
  const items = c.rules.virtualWarehouseItems.filter((id) => !c.routeRules.infiniteItems.includes(id))
  const visible = items
    .filter((id) => (label(c, id) + id).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(minerals.has(b)) - Number(minerals.has(a)))
  const ports = Object.values(doc.entities).flatMap((e) => {
    const def = c.defs[e.definitionId]
    if (!def || !def.inspectors.some((i) => i.type === 'warehouse-item-link')) return []
    return capabilities(def).slots.flatMap((s) => {
      if (!s.warehouse) return []
      const link = doc.slotLinks.find(
        (l) =>
          l.source.entityId === e.id &&
          l.source.storageSlotGroupId === s.group &&
          l.source.slotId === s.id &&
          l.target.entityId === 'warehouse',
      )
      const id = String(
        e.config[s.prefix + 'initialItemType'] ?? link?.target.slotId ?? s.initialItemType ?? '',
      )
      if (!items.includes(id) || (link && !(e.config[s.prefix + 'ignoreStock'] ?? s.ignoreStock))) return []
      return [{ entityId: e.id, s, id, link }]
    })
  })
  function save() {
    const entities = { ...doc.entities }
    const slotLinks = doc.slotLinks.slice()
    if (bind)
      for (const { entityId, s, id, link } of ports) {
        const e = entities[entityId]
        entities[entityId] = {
          ...e,
          config: { ...e.config, [s.prefix + 'ignoreStock']: false, [s.prefix + 'initialCount']: 0 },
        }
        if (link) slotLinks[slotLinks.indexOf(link)] = { ...link, target: { ...link.target, slotId: id } }
        else
          slotLinks.push({
            id: crypto.randomUUID(),
            linkType: 'share-all',
            source: { entityId, storageSlotGroupId: s.group, slotId: s.id },
            target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: id },
          })
      }
    const changed = Object.fromEntries(Object.entries(stock).filter(([id, n]) => n !== start(id)))
    const supply = Object.fromEntries(Object.entries(rates).filter(([, n]) => n > 0))
    apply({
      ...doc,
      entities,
      slotLinks,
      aicWarehouse:
        Object.keys(changed).length || Object.keys(supply).length
          ? { ...doc.aicWarehouse, stock: changed, rates: supply }
          : undefined,
    })
    close()
  }
  return (
    <div className="shade" onClick={close}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="仓库与矿产"
        className="dialog warehouseEditor gap-4"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="row">
          <h2>仓库与矿产</h2>
          <input
            className="ml-auto"
            autoFocus
            type="search"
            placeholder="搜索物品名称或 ID"
            value={query}
            onChange={(ev) => search(ev.target.value)}
          />
        </div>
        <p>每种物品最多 90,000 件。外部矿石按产速持续入仓，满仓时暂停。水和沉积酸沿用无限供应。</p>
        <div className="stockLine">
          <b>物品 · {visible.length}</b>
          <b>初始库存</b>
          <b>外部产量 / 分</b>
        </div>
        <div className="scroll min-h-0">
          {visible.map((id) => (
            <div key={id} className="stockLine">
              <span className="row" title={id}>
                <img width="48" height="48" alt="" src={icon(c, id)} />
                {label(c, id)}
              </span>
              <input
                type="number"
                min="0"
                max="90000"
                aria-label={'初始库存 ' + id}
                value={stock[id] ?? start(id)}
                onChange={(ev) =>
                  setStock({ ...stock, [id]: Math.min(90000, Math.max(0, Math.trunc(+ev.target.value))) })
                }
              />
              {minerals.has(id) ? (
                <input
                  type="number"
                  min="0"
                  max="100000"
                  aria-label={'外部产量 ' + id}
                  value={rates[id] ?? 0}
                  onChange={(ev) =>
                    setRates({ ...rates, [id]: Math.min(100000, Math.max(0, Math.trunc(+ev.target.value))) })
                  }
                />
              ) : (
                <span>—</span>
              )}
            </div>
          ))}
          {!visible.length && <p>没有匹配的仓库物品</p>}
        </div>
        {!!ports.length && (
          <label className="row">
            <input type="checkbox" checked={bind} onChange={(e) => setBind(e.target.checked)} />将{' '}
            {ports.length} 个忽略库存或未绑定的取货口改为从共享仓取货
          </label>
        )}
        <div className="row">
          <button className="ml-auto" onClick={close}>
            取消
          </button>
          <button className="primary" onClick={save}>
            应用到初始状态
          </button>
        </div>
      </section>
    </div>
  )
}
