import { useState } from 'react'
import { Boxes, FlaskConical, MapPin, Pencil } from 'lucide-react'
import type { BlueprintIndexEntry, Catalog } from '../../api/model'
import { icon, label } from './catalog'

type Line = BlueprintIndexEntry & { terminal: NonNullable<BlueprintIndexEntry['terminal']> }
type Mode = Line['terminal']['mode']
const modes: Record<Mode, string> = {
  minimal: '最小实现',
  area: '满速省地',
  ports: '满速省口',
  buffer: '满速防爆',
}

export function TerminalBuilder({
  c,
  urls,
  load,
  edit,
}: {
  c: Catalog
  urls: Set<string>
  load: (url: string, place?: boolean, fullOutput?: string) => void
  edit: (url: string) => void
}) {
  const [picked, pick] = useState('')
  const [mode, choose] = useState<Mode>('area')
  const lines = c.library.filter((e): e is Line => !!e.terminal && urls.has(e.url))
  const products = [...new Set(lines.map((e) => e.mainOutputs[0]))]
  const product = products.includes(picked) ? picked : products[0]
  const choices = lines.filter((e) => e.mainOutputs[0] === product)
  const current = choices.find((e) => e.terminal.mode === mode) ?? choices[0]
  if (!current) return <p className="p-6 text-[30px]">没有匹配的产线。可以搜索产物名称、物品 ID 或取货原料。</p>
  const info = current.terminal
  const inputs = Object.entries(info.pickupsByItem).map(([id, count]) => label(c, id) + ' × ' + count)
  const resources = Object.entries(info.resources).map(([id, rate]) => label(c, id) + ' ' + rate + ' 件/分')
  const shared = choices.find(
    (e) =>
      e.terminal.mode !== info.mode &&
      ['ports', 'area'].includes(e.terminal.mode) &&
      e.terminal.area === info.area &&
      e.terminal.pickups === info.pickups,
  )
  return (
    <section
      aria-label="终端蓝图自建"
      className="grid min-h-0 flex-1 grid-cols-[29%_1fr] gap-4 text-[30px] leading-snug"
    >
      <div className="flex min-h-0 flex-col border border-slate-700 bg-[#0e151c]">
        <b className="border-b border-slate-700 px-5 py-3 text-slate-300">终端产物 · {products.length}</b>
        <div className="min-h-0 overflow-y-auto">
          {products.map((id) => {
            const art = icon(c, id, 'item-icons')
            return (
              <button
                key={id}
                aria-pressed={product === id}
                title={id}
                onClick={() => pick(id)}
                className="w-full justify-start! gap-4! rounded-none! border-l-4 border-transparent px-4! py-2! text-[30px]! aria-pressed:border-yellow-300 aria-pressed:bg-yellow-300/10 aria-pressed:text-yellow-300"
              >
                {art && <img className="size-12 object-contain" src={art} alt="" />}
                {label(c, id)}
              </button>
            )
          })}
        </div>
      </div>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto border border-slate-700 bg-[#0d161f] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b className="text-[36px]">{label(c, product)}</b>
          <span className="text-slate-300">
            {current.machineCount} 台生产设备 · {current.powerDemandKw} kW
          </span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {choices.map((e) => (
            <button
              key={e.id}
              aria-pressed={e === current}
              onClick={() => choose(e.terminal.mode)}
              className="flex-col border border-slate-600 bg-slate-800 py-3! text-[30px]! aria-pressed:border-cyan-300 aria-pressed:bg-cyan-300/10 aria-pressed:text-cyan-200"
            >
              <b>{modes[e.terminal.mode]}</b>
              <span>
                {e.terminal.area} 格 · {e.terminal.pickups} 口
              </span>
            </button>
          ))}
        </div>
        <div className="grid min-h-64 flex-1 grid-cols-[40%_1fr] gap-5">
          <div className="flex min-h-0 flex-col items-center gap-2 bg-[#080f16] p-3">
            <img
              className="min-h-0 w-full flex-1 object-contain"
              src={'/' + current.url + '.svg'}
              alt={current.name + '布局'}
            />
            <span>
              {current.width} × {current.height} 格 · <span className="text-yellow-200">末机</span>
              {info.branch && <span className="text-pink-300"> · 转产分支</span>}
            </span>
          </div>
          <div className="space-y-2 overflow-y-auto">
            <b className="text-cyan-200">
              {info.mode === 'minimal' ? '单条基础链，允许末机等料' : '设计产量 · ' + info.rate + ' 件/分'}
            </b>
            <div>取货口　{inputs.join('、')}</div>
            {!!resources.length && <div>气矿合计　{resources.join('、')}</div>}
            {info.pickupsByItem.item_xiranite_enr_heng && (
              <div className="text-amber-300">衡息壤需预先加工，使用 1 个取货口。</div>
            )}
            {info.branch && (
              <div className="text-emerald-300">
                满仓转产{label(c, info.branch.itemId)}。主线优先，积压传到分流器后才切换。
                {info.branch.itemId === 'item_liquid_xiranite' && '储液罐容量 500 件。'}
              </div>
            )}
            {shared && (info.mode === 'area' || info.mode === 'ports') && (
              <div className="text-slate-400">省地与省口方案的面积、口数相同。</div>
            )}
          </div>
        </div>
        <div className="text-slate-400">独立调试自带原料库存。摆放后按基地接存取线，泵需对齐外圈资源。</div>
        <div className="flex flex-wrap justify-end gap-3">
          {info.branch && (
            <button className="text-[30px]!" onClick={() => load(current.url, false, product)}>
              <Boxes />
              满仓压测 · {info.branch.seconds} 秒
            </button>
          )}
          <button className="text-[30px]!" onClick={() => edit(current.url)}>
            <Pencil />编辑副本
          </button>
          <button className="text-[30px]!" onClick={() => load(current.url, true)}>
            <MapPin />
            摆放
          </button>
          <button className="primary text-[30px]!" onClick={() => load(current.url)}>
            <FlaskConical />
            独立调试
          </button>
        </div>
      </div>
    </section>
  )
}
