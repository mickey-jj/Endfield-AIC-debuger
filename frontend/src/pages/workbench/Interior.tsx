import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  Boxes,
  ChevronRight,
  CircuitBoard,
  Layers,
  Minus,
  PackageOpen,
  Plus,
  Search,
  X,
  Zap,
} from 'lucide-react'
import type { Catalog, Entity, Frame } from '../../api/model'
import { capabilities, capacityText, slotName, type Slot } from './capabilities.ts'
import { icon, label } from './catalog'
import { ports, rect } from './geometry.ts'
import { initialStack, transfer } from './transfer.ts'

type Props = {
  c: Catalog
  e: Entity
  frame?: Frame
  update: (e: Entity) => void
  close: () => void
  mode: ReactNode
  settings: ReactNode
  runtime: ReactNode
}
type Drag = { item: string } | { slot: Slot }

function Material({ c, id }: { c: Catalog; id: string }) {
  const url = icon(c, id, 'item-icons')
  if (url) return <img draggable={false} src={url} alt="" />
  const [vessel, fill] = id.split('_filled_')
  const base = fill ? vessel : id.replace(/^(item_corp_.+)_2$/, '$1_1')
  const art = icon(c, base, 'item-icons')
  const liquid = fill && icon(c, fill === 'water' ? 'item_liquid_water' : 'item_' + fill, 'item-icons')
  return art ? (
    <div className="composite">
      <img draggable={false} src={art} alt="" />
      {liquid ? <img draggable={false} src={liquid} alt="" /> : <b>★</b>}
    </div>
  ) : (
    <Boxes />
  )
}

function Schematic({ c, e }: { c: Catalog; e: Entity }) {
  const ps = ports(c, e),
    r = rect(c, e)
  if (!ps.length) return <p>无物流端口</p>
  return (
    <>
      <div className="row justify-between">
        <b>端口布局</b>
        <small>
          {r.w} × {r.h}　{e.rotation}°
        </small>
      </div>
      <div
        className="portmap"
        style={{
          width: Math.min(1, r.w / r.h) * 78 + '%',
          aspectRatio: r.w + '/' + r.h,
          backgroundSize: 100 / r.w + '% ' + 100 / r.h + '%',
        }}
      >
        {ps.map((t) => (
          <span
            key={t.i + '-' + t.j}
            className={(t.pipe ? 'fluid ' : '') + (t.input ? '' : 'out')}
            title={t.port.id + ' · ' + t.stores.map(slotName).join('、')}
            style={{
              left: (100 * (t.cell.x - r.x + 0.5 + [0, 0.5, 0, -0.5][t.dir])) / r.w + '%',
              top: (100 * (t.cell.y - r.y + 0.5 + [-0.5, 0, 0.5, 0][t.dir])) / r.h + '%',
              width: Math.min(32, 200 / Math.max(r.w, r.h)),
              height: Math.min(32, 200 / Math.max(r.w, r.h)),
            }}
          >
            {'↑→↓←'[t.input ? (t.dir + 2) % 4 : t.dir]}
          </span>
        ))}
      </div>
      <div className="row justify-center">
        <b className="beltKey">● 传送带</b>
        <b className="pipeKey">● 管道</b>
      </div>
      {ps.map((t) => (
        <div className="blockrow" key={t.i + '-' + t.j}>
          <div className="row justify-between">
            {'北东南西'[t.dir]}侧 · {t.pipe ? '管道' : '传送带'}
            {t.input ? '输入' : '输出'}
            <small>
              ({t.cell.x}, {t.cell.y})
            </small>
          </div>
          {t.stores.length > 0 && <small>关联 · {t.stores.map(slotName).join('、')}</small>}
        </div>
      ))}
    </>
  )
}

function Channels({ c, e, frame }: Pick<Props, 'c' | 'e' | 'frame'>) {
  const def = c.defs[e.definitionId]
  const config = e.config.channelRecipes as Record<string, string> | undefined
  const snap = frame?.devices[e.id]
  return (
    <div className="channels">
      {def.recipeChannels.map(({ id, type }, i) => {
        const ch = snap?.channelRecipes[id]
        const recipe = c.recipeDefinitions.find((r) => r.id === (frame ? ch?.recipeId : config?.[id]))
        const ratio = ch?.desiredSeconds ? ch.progressSeconds / ch.desiredSeconds : 0
        return (
          <div key={id} className="channel">
            <div className="row">
              <b>
                {type === 'consumption-channel'
                  ? '消耗 ' + (i + 1)
                  : def.recipeChannels.length > 1
                    ? '通道 ' + id
                    : '加工配方'}
              </b>
              <span className="ml-auto">
                {frame
                  ? ch?.state === 'waiting-output'
                    ? '输出受阻'
                    : ch?.isProgressing
                      ? '运行中'
                      : '待机'
                  : recipe
                    ? recipe.durationSeconds + ' s'
                    : '设备默认'}
              </span>
            </div>
            {recipe?.periodicRangeConversion ? (
              <p>{label(c, recipe.machineId)}</p>
            ) : (
              recipe && (
                <div className="row formulaStrip">
                  {[recipe.inputs, recipe.outputs].map((list, n) => (
                    <div key={n} className="row flex-wrap">
                      {n === 1 && <ChevronRight />}
                      {list.map((t, j) => (
                        <div key={j} className="row">
                          <Material c={c} id={t.itemId} />
                          {label(c, t.itemId)} × {t.amount}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )
            )}
            {ch && (
              <div className="row">
                <progress className="flex-1" max={1} value={ratio} />
                {ch.progressSeconds} / {ch.desiredSeconds} s
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function Interior({ c, e, frame, close, update, mode, settings }: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  const [live, setLive] = useState(Boolean(frame))
  const [query, search] = useState('')
  const [domain, filter] = useState(0)
  const [selection, select] = useState('')
  const [target, aim] = useState('')
  const [qty, setQty] = useState<number>()
  const [drag, start] = useState<Drag>()
  const [notice, tell] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const d = c.defs[e.definitionId],
    profile = capabilities(d)
  const ps = ports(c, e)
  const output = (s: Slot) =>
    ps.some((p) => !p.input && p.stores.includes(s.group)) &&
    !ps.some((p) => p.input && p.stores.includes(s.group))
  const inputs = profile.slots.filter((s) => s.editable && !output(s))
  const read = live ? frame : undefined
  const snap = read?.devices[e.id]
  const current = inputs.find((s) => s.prefix === target) ?? inputs[0]
  const cap = current ? initialStack(e, current).capacity : 0
  const amount = Math.min(qty ?? cap, cap)
  const items = Object.keys(c.itemDomains).filter(
    (id) =>
      (!domain || c.itemDomains[id] === domain) &&
      (label(c, id) + id).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const preferred = profile.producer
    ? c.recipeDefinitions.find(
        (r) => r.id === Object.values((e.config.channelRecipes ?? {}) as Record<string, string>)[0],
      )?.inputs[0]?.itemId
    : undefined
  const quickRecipeItems = profile.producer
    ? [
        ...new Set(
          c.recipeDefinitions
            .filter((r) => (r.ownerDeviceId ?? r.machineId) === e.definitionId && !r.periodicRangeConversion)
            .flatMap((r) => r.inputs.map((inp) => inp.itemId))
            .filter((id) => Boolean(c.itemDomains[id]) && (!current || Boolean(c.itemDomains[id] & (current.itemFilterType ?? 7)))),
        ),
      ].slice(0, 5)
    : []
  const selected =
    [
      selection,
      preferred,
      items.find((id) => !current || Boolean(c.itemDomains[id] & (current.itemFilterType ?? 7))),
    ].find((id) => id && items.includes(id)) ?? items[0]
  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    if (grid.current) grid.current.scrollTop = 0
  }, [query, domain])
  useEffect(() => {
    if (!frame) setLive(false)
  }, [!!frame])
  function move(slot: Slot, item?: string) {
    if (read) return
    aim(slot.prefix)
    const result = transfer(c, e, slot, amount, item)
    if (!result.entity) {
      tell(result.error)
      return
    }
    update(result.entity)
    tell((item ? '已放入 ' : '已取出 ') + label(c, item || initialStack(e, slot).item) + ' × ' + result.moved)
  }
  function begin(ev: DragEvent, data: Drag) {
    ev.dataTransfer.setData('text/plain', 'item' in data ? data.item : data.slot.prefix)
    ev.dataTransfer.effectAllowed = 'copyMove'
    start(data)
    tell('')
  }
  function end() {
    start(undefined)
  }
  const taking = drag && 'slot' in drag
  function slotTile(s: Slot, view?: Frame['devices'][string]['slotItems'][number]) {
    const init = initialStack(e, s)
    const sample = view ?? snap?.slotItems.find((t) => t.storageGroupId === s.group && t.slotId === s.id)
    const item = read ? sample?.itemType : init.item
    const count = read ? sample?.count : init.count
    const index = profile.slots.filter((x) => x.group === s.group)
    const name =
      slotName(s.group) +
      (view?.viewRole === 'input-view' ? ' · 入' : view?.viewRole === 'output-view' ? ' · 出' : '') +
      (index.length > 1 ? ' ' + (index.indexOf(s) + 1) : '')
    const input = inputs.includes(s)
    const enabled = !read && input
    const draggable = enabled && Boolean(count)
    const receive = enabled && drag && 'item' in drag
    return (
      <div key={s.prefix + (view?.viewRole ?? '')} className="pocket">
        <div className="slotName">{name}</div>
        <button
          aria-label={name + '槽位'}
          data-slot={s.id}
          disabled={!enabled}
          title={item ? label(c, item) : name}
          className={
            'socket ' +
            (s.itemFilterType !== 1 ? 'fluidSlot ' : '') +
            (current === s && !read ? 'focused ' : '') +
            (receive ? 'receiving' : '')
          }
          draggable={draggable}
          onDragStart={(ev) => begin(ev, { slot: s })}
          onDragOver={(ev) => {
            if (receive) {
              ev.preventDefault()
              ev.dataTransfer.dropEffect = 'copy'
            }
          }}
          onDrop={(ev) => {
            ev.preventDefault()
            if (receive) move(s, drag.item)
            end()
          }}
          onClick={() => {
            aim(s.prefix)
            tell('')
          }}
        >
          {item ? (
            <Material key={item + '-' + count} c={c} id={item} />
          ) : input && !read ? (
            <Plus />
          ) : (
            <span>—</span>
          )}
          {s.editable && (
            <b>
              {count ?? '—'} / {init.capacity}
            </b>
          )}
        </button>
        <div className="stackLabel" key={item + '-' + count}>
          {item ? label(c, item) : read && !sample ? '无槽位记录' : '空槽'}
        </div>
        {sample?.reserved ? <small>预留 {sample.reserved}</small> : null}
      </div>
    )
  }
  function renderSlot(s: Slot) {
    const views = snap?.slotItems.filter((t) => t.storageGroupId === s.group && t.slotId === s.id)
    return views && views.length > 1 ? views.map((t) => slotTile(s, t)) : slotTile(s)
  }
  const split = profile.producer && profile.slots.some(output) && inputs.length > 0
  const deviceTitle = profile.box
    ? '储存与转仓'
    : profile.tank
      ? '罐内物料'
      : profile.producer
        ? '加工结构'
        : '内部结构'
  const power = snap?.powerStatus
  return (
    <dialog
      ref={modal}
      className={'interior ' + (current ? '' : 'interiorCompact')}
      aria-label="设备内部"
      onCancel={(ev) => {
        ev.preventDefault()
        close()
      }}
      onKeyDown={(ev) => ev.stopPropagation()}
      onDragEnd={end}
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) close()
      }}
    >
      <div className="interiorWindow">
        <div className="row interiorTitle">
          <CircuitBoard />
          <strong>{label(c, e.definitionId)}</strong>
          <span>设备内部</span>
          <span className="row">
            <Zap />
            {d.powerDemand} kW
          </span>
          <div className="grow" />
          {mode}
          <button title="关闭详情" onClick={close}>
            <X />
          </button>
        </div>
        <div className="interiorBody">
          {current ? (
            <section
              className={'stockroom ' + (taking ? 'returning' : '')}
              aria-label="物品库"
              onDragOver={(ev) => {
                if (taking) {
                  ev.preventDefault()
                  ev.dataTransfer.dropEffect = 'move'
                }
              }}
              onDrop={(ev) => {
                ev.preventDefault()
                if (taking) move(drag.slot)
                end()
              }}
            >
              <div className="row bayHeading">
                <PackageOpen />
                物品库<small className="ml-auto">{items.length} 种</small>
              </div>
              <div className="search row">
                <Search />
                <input
                  type="search"
                  aria-label="搜索全部物品"
                  placeholder="搜索全部物品"
                  value={query}
                  onChange={(ev) => search(ev.target.value)}
                />
              </div>
              <div className="row innerTabs">
                {['全部', '固体', '液体', '气体'].map((name, i) => (
                  <button
                    key={name}
                    className={domain === [0, 1, 2, 4][i] ? 'on' : ''}
                    onClick={() => filter([0, 1, 2, 4][i])}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {quickRecipeItems.length > 0 && !query.trim() && (
                <div className="recipeQuickPicks" aria-label="适用原料快捷选">
                  <span className="recipeQuickLabel">适用原料</span>
                  {quickRecipeItems.map((id) => {
                    const art = icon(c, id, 'item-icons')
                    return (
                      <button
                        type="button"
                        key={id}
                        aria-label={'快捷选用 ' + label(c, id)}
                        className={'recipeQuickChip ' + (selected === id ? 'active' : '')}
                        onClick={() => {
                          filter(0)
                          select(id)
                          tell('')
                        }}
                      >
                        {art && <img src={art} alt="" draggable={false} />}
                        {label(c, id)}
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="scroll itemGrid" ref={grid}>
                {items.map((id) => (
                  <button
                    type="button"
                    key={id}
                    title={label(c, id)}
                    aria-label={label(c, id)}
                    aria-pressed={selected === id}
                    draggable={!read}
                    onDragStart={(ev) => {
                      select(id)
                      begin(ev, { item: id })
                    }}
                    onClick={() => {
                      select(id)
                      tell('')
                    }}
                  >
                    <Material c={c} id={id} />
                  </button>
                ))}
                {!items.length && <p className="col-span-4">未找到物品</p>}
              </div>
              <div className="quantity">
                <div className="row">
                  <b title={selected && label(c, selected)} className="truncate">
                    {selected ? label(c, selected) : '未选择物品'}
                  </b>
                  <input
                    type="number"
                    aria-label="移送数量"
                    min={0}
                    max={cap}
                    value={amount}
                    disabled={!!read}
                    onChange={(ev) => setQty(Math.max(0, Math.min(cap, Math.trunc(+ev.target.value))))}
                  />
                  <span>/ {cap}</span>
                </div>
                <div className="row">
                  <button
                    aria-label="减少数量"
                    disabled={!!read || amount <= 0}
                    onClick={() => setQty(amount - 1)}
                  >
                    <Minus />
                  </button>
                  <input
                    type="range"
                    aria-label="物品数量"
                    min={0}
                    max={cap}
                    value={amount}
                    disabled={!!read}
                    onChange={(ev) => setQty(+ev.target.value)}
                  />
                  <button
                    aria-label="增加数量"
                    disabled={!!read || amount >= cap}
                    onClick={() => setQty(amount + 1)}
                  >
                    <Plus />
                  </button>
                </div>
                <div className="row">
                  <button
                    className="primary grow"
                    onClick={() => move(current, selected)}
                    disabled={!!read || !selected || !amount}
                  >
                    <ArrowDownToLine />
                    放入选中格
                  </button>
                  <button
                    onClick={() => move(current)}
                    disabled={!!read || !initialStack(e, current).count || !amount}
                  >
                    <ArrowLeft />
                    取出
                  </button>
                </div>
              </div>
              {taking && (
                <div className="returnHint">
                  <PackageOpen />
                  松开取出物品
                </div>
              )}
            </section>
          ) : (
            <section className="scroll inspector">
              <h3>设备配置</h3>
              {settings}
            </section>
          )}
          <section className="structure">
            <div className="row bayHeading">
              <Layers />
              {deviceTitle}
              <div className="row innerTabs ml-auto">
                <button className={!read ? 'on' : ''} onClick={() => setLive(false)}>
                  初始配置
                </button>
                <button
                  className={read ? 'on' : ''}
                  disabled={!frame}
                  onClick={() => {
                    setLive(true)
                    tell('')
                  }}
                >
                  回放状态
                </button>
              </div>
            </div>
            <div className="scroll structureScroll">
              {capacityText(d, e) && <b className="text-center">{capacityText(d, e)}</b>}
              {read && !snap ? (
                <p>本次仿真未包含该设备</p>
              ) : split ? (
                <div className="processing">
                  <div>{profile.slots.filter((s) => !output(s)).map(renderSlot)}</div>
                  <div
                    className={
                      'conduit ' +
                      (snap && Object.values(snap.channelRecipes).some((t) => t?.isProgressing)
                        ? 'moving'
                        : '')
                    }
                  >
                    <ChevronRight />
                    <ChevronRight />
                    <ChevronRight />
                  </div>
                  <div>{profile.slots.filter(output).map(renderSlot)}</div>
                </div>
              ) : profile.slots.length ? (
                <div className={'pockets ' + (profile.box ? 'boxSlots' : '')}>
                  {profile.slots.map(renderSlot)}
                </div>
              ) : (
                <div className="text-center">
                  <p>
                    {d.inspectors.some((i) => i.type === 'regional-rebuilding-depot')
                      ? '接入区域重建仓库'
                      : '无内部储物格'}
                  </p>
                  <p>{ps.length} 个物流端口</p>
                </div>
              )}
              {d.inspectors.some((i) => i.type === 'regional-rebuilding-depot') && snap && (
                <div className="pockets">
                  {snap.slotItems.map((s) => (
                    <div key={s.slotId}>
                      {label(c, s.itemType ?? s.slotId)} × {s.count}
                    </div>
                  ))}
                </div>
              )}
              {profile.producer && <Channels c={c} e={e} frame={read} />}
              {profile.box &&
                (read ? (
                  <div className="text-center">
                    转仓 · {snap?.channelRecipes.warehouse_submit?.isProgressing ? '进行中' : '未在转仓'}
                  </div>
                ) : (
                  <label className="row justify-center">
                    <input
                      type="checkbox"
                      checked={
                        (e.config.channelRecipes as Record<string, string>)?.warehouse_submit ===
                        'r_warehouse_submit'
                      }
                      onChange={(ev) =>
                        update({
                          ...e,
                          config: {
                            ...e.config,
                            channelRecipes: ev.target.checked
                              ? { warehouse_submit: 'r_warehouse_submit' }
                              : {},
                          },
                        })
                      }
                    />
                    通电时转入仓库
                  </label>
                ))}
            </div>
            <div className="transferHint" role="status">
              {read
                ? '回放只读 · 切换到初始配置可编辑'
                : notice || (current ? '拖入物品，拖回左侧取出' : '按设备配置与端口关联运行')}
            </div>
          </section>
          <section className="wiring">
            <div className="scroll inspector">
              <Schematic c={c} e={e} />
            </div>
          </section>
        </div>
        <div className="row interiorBar">
          <i />
          {read
            ? read.elapsedSimulationSeconds +
              ' s　' +
              (power === 'out-of-power-range'
                ? (snap?.gridBlackout ? '地区停电' : snap?.scheduledPowerCut ? '计划断电' : '超出供电范围')
                : power === 'in-power-range'
                  ? '供电范围内'
                  : power === 'no-power-needed'
                    ? '无需供电'
                    : '未采样')
            : '初始配置'}
          <span className="ml-auto">
            {frame && !read
              ? '编辑会清除本次回放'
              : 'X ' + e.position.x + '　Y ' + e.position.y + '　' + e.rotation + '°'}
          </span>
        </div>
      </div>
    </dialog>
  )
}
