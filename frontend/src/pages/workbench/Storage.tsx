import type { Blueprint, Catalog, Entity, Frame } from '../../api/model'
import { allowed, capabilities, capacityText, slotName } from './capabilities.ts'
import { icon, label } from './catalog'

type Props = {
  c: Catalog
  e: Entity
  links: Blueprint['slotLinks']
  setLinks: (l: Blueprint['slotLinks']) => void
  patch: (v: Record<string, unknown>) => void
}
export function Storage({ c, e, links, setLinks, patch }: Props) {
  const d = c.defs[e.definitionId],
    cfg = e.config,
    profile = capabilities(d)
  const { box, tank, warehouse, source } = profile
  const visible = profile.slots.filter((s) => s.warehouse || s.infinite || s.editable)
  if (!visible.length) return null
  const submit = (cfg.channelRecipes as Record<string, string>)?.warehouse_submit === 'r_warehouse_submit'
  return (
    <section>
      <h3>
        {warehouse.length
          ? '取货设置'
          : source.length
            ? '模拟供货'
            : tank
              ? '罐内物料'
              : box
                ? '储存与转仓'
                : '初始槽位'}
      </h3>
      {(box || tank) && <strong>{capacityText(d, e)}</strong>}
      {box && (
        <>
          <p>各格可存不同物品。</p>
          <div className="six">
            {visible.map((s) => {
              const item = String(cfg[s.prefix + 'initialItemType'] ?? '')
              const url = item && icon(c, item)
              return (
                <div key={s.prefix} title={label(c, item)}>
                  {url ? (
                    <img className="art" src={url} alt={label(c, item)} />
                  ) : (
                    <span className="empty">—</span>
                  )}
                  {Number(cfg[s.prefix + 'initialCount'] ?? 0)}/
                  {Number(cfg[s.prefix + 'capacity'] ?? s.capacity)}
                </div>
              )
            })}
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={submit}
              onChange={(ev) =>
                patch({ channelRecipes: ev.target.checked ? { warehouse_submit: 'r_warehouse_submit' } : {} })
              }
            />
            通电时转入仓库
          </label>
        </>
      )}
      {visible.map((s, i) => {
        const k = s.prefix,
          it = k + 'initialItemType',
          qty = k + 'initialCount',
          flag = k + 'ignoreStock'
        const cap = Number(cfg[k + 'capacity'] ?? s.capacity)
        const binding = links.find(
          (l) =>
            l.source.entityId === e.id &&
            l.source.storageSlotGroupId === s.group &&
            l.source.slotId === s.id &&
            l.target.entityId === 'warehouse',
        )
        const id = String(cfg[it] ?? binding?.target.slotId ?? s.initialItemType ?? '')
        const title = s.warehouse
          ? '取货物品' + (warehouse.length > 1 ? ' ' + (i + 1) : '')
          : slotName(s.group)
        const options = Object.keys(c.itemDomains).filter((id) => allowed(c.itemDomains[id], s, id))
        return (
          <div key={k} className="blockrow">
            <div className="row justify-between">
              {title}
              {s.editable && !tank && <small>容量 {cap}</small>}
            </div>
            <select
              aria-label={title}
              value={id}
              onChange={(ev) => {
                const item = ev.target.value
                patch({
                  [it]: item || null,
                  [qty]: item ? (s.warehouse && !cfg[flag] ? 0 : 1) : 0,
                  ...(s.infinite ? { [flag]: true } : {}),
                })
              }}
            >
              <option value="">{s.warehouse ? '未指定物品' : '空槽'}</option>
              {options.map((key) => (
                <option key={key} value={key}>
                  {label(c, key)}
                </option>
              ))}
            </select>
            {s.editable && (
              <div className="row">
                数量
                <input
                  aria-label={title + '数量'}
                  type="number"
                  disabled={!id}
                  min={0}
                  max={cap}
                  value={Number(cfg[qty] ?? s.initialCount ?? 0)}
                  onChange={(ev) =>
                    patch({ [qty]: Math.min(cap, Math.max(0, Math.trunc(+ev.target.value))) })
                  }
                />{' '}
                / {cap}
              </div>
            )}
            {s.warehouse && (
              <>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={Boolean(cfg[flag] ?? s.ignoreStock)}
                    onChange={(ev) =>
                      patch({ [flag]: ev.target.checked, [qty]: ev.target.checked && id ? 1 : 0 })
                    }
                  />
                  调试时忽略库存
                </label>
                {!cfg[flag] && !binding && <p>未绑定共享仓，请设置取货来源。</p>}
                <label>
                  共享仓绑定
                  <select
                    value={binding?.target.slotId ?? ''}
                    onChange={(ev) => {
                      const rest = links.filter((l) => l !== binding)
                      const item = ev.target.value
                      setLinks(
                        !item
                          ? rest
                          : [
                              ...rest,
                              {
                                id: binding?.id ?? crypto.randomUUID(),
                                linkType: 'share-all',
                                source: { entityId: e.id, storageSlotGroupId: s.group, slotId: s.id },
                                target: {
                                  entityId: 'warehouse',
                                  storageSlotGroupId: 'warehouse',
                                  slotId: item,
                                },
                              },
                            ],
                      )
                    }}
                  >
                    <option value="">不绑定</option>
                    {c.rules.virtualWarehouseItems
                      .filter((key) => allowed(c.itemDomains[key], s, key))
                      .map((key) => (
                        <option key={key} value={key}>
                          {label(c, key)}
                        </option>
                      ))}
                  </select>
                </label>
                {binding && id !== binding.target.slotId && (
                  <p className="warn">取货物品与绑定的仓库物品不一致</p>
                )}
              </>
            )}
          </div>
        )
      })}
    </section>
  )
}
export function Inventory({ c, e, frame }: { c: Catalog; e: Entity; frame: Frame }) {
  const d = c.defs[e.definitionId],
    profile = capabilities(d)
  const snap = frame.devices[e.id]
  if (!snap?.slotItems.length) return null
  const internal = profile.warehouse.length > 0 || profile.logistics || e.definitionId === 'loader_1'
  return (
    <>
      <h3>{profile.box ? '箱内物品' : profile.tank ? '罐内物料' : internal ? '当前物流' : '内部槽位'}</h3>
      {capacityText(d, e) && <p>{capacityText(d, e)}</p>}
      {profile.box && (
        <div className="six">
          {snap.slotItems.map((s, i) => {
            const url = s.itemType && icon(c, s.itemType)
            const slot = profile.slots.find((t) => t.group === s.storageGroupId && t.id === s.slotId)
            return (
              <div key={i} title={label(c, s.itemType)}>
                {url ? (
                  <img className="art" src={url} alt={label(c, s.itemType)} />
                ) : (
                  <span className="empty">—</span>
                )}
                {s.count}/{slot ? Number(e.config[slot.prefix + 'capacity'] ?? slot.capacity) : '—'}
              </div>
            )
          })}
        </div>
      )}
      {snap.slotItems.map((s, i) => {
        const spec = profile.slots.find((t) => t.group === s.storageGroupId && t.id === s.slotId)
        const cap = spec ? Number(e.config[spec.prefix + 'capacity'] ?? spec.capacity) : undefined
        const photo = s.itemType && icon(c, s.itemType)
        return (
          <div className="blockrow" key={i} title={s.storageGroupId + ' · ' + s.slotId}>
            <small>
              {slotName(s.storageGroupId)}{' '}
              {s.viewRole === 'input-view' ? '入' : s.viewRole === 'output-view' ? '出' : ''}
            </small>
            <div className="row">
              {photo && <img className="art" src={photo} alt="" />}
              <span className="grow">{label(c, s.itemType)}</span>
              {s.ignoreStock ? '∞' : s.count}
              {!internal && cap ? ' / ' + cap : ''}
            </div>
            {s.reserved > 0 && <small>已预留 {s.reserved}</small>}
          </div>
        )
      })}
    </>
  )
}
