import { c, combine, edges, item, lay, lock, machine, names, rotate, row } from './layout.mjs'
import { box, byOutput, craft, stack } from './modules.mjs'
import { overflow } from './overflow.mjs'
import { products } from './products.mjs'

export const modes = { minimal: '最小实现', area: '满速省地', ports: '满速省口', buffer: '满速防爆' }

// Enumerate straight banks, offset end machines, and two opposing banks with a side exit.
export function candidate(key, minimal, buffer, { gap, shift, reverse, split, fold, nest, folded }) {
  const parts = products({ minimal, split, folded, buffer })[key]()
  if (Array.isArray(parts) && reverse) parts.reverse()
  const r = byOutput(key, Array.isArray(parts) ? undefined : parts.out[0].definitionId)
  const amount = r.outputs.find((o) => o.itemId === item(key)).amount
  const rate = (amount * 60) / r.durationSeconds
  const belts = Math.ceil((rate * c.transportByDefinitionId.belt_straight_1x1.durationSeconds) / 60)
  const sink = belts > 1 ? box() : machine('loader_1')
  let block, target
  if (folded) {
    const [upper, heavy] = parts
    const final = craft(key)
    target = final.out[0]
    const side = stack(final, sink)
    const y = upper.h - 13 + gap
    block = combine(
      [
        [upper, 0, 0],
        [rotate(heavy, 1), upper.w - heavy.w, y],
        [side, 21 + shift, y + heavy.h - side.h],
      ],
      [...edges(upper, final), ...edges(heavy, final)],
      side.out,
    )
  } else if (nest) {
    // Use the recess below the copper gasifiers. The heavy-xiranite bank
    // draws from the left edge, the two alloy banks from opposite edges.
    const upper = parts[0],
      heavy = rotate(parts.at(-1), 3)
    const lower = parts.length === 3 ? rotate(parts[1], 2) : undefined
    const final = craft(key)
    target = final.out[0]
    const side = rotate(stack(final, sink), 3)
    const y = 15 + gap
    block = combine(
      [
        [upper, 0, 0],
        [heavy, 0, y],
        ...(lower ? [[lower, 0, y + heavy.h + 1]] : []),
        [side, upper.w - side.w, upper.h + shift],
      ],
      [...edges(upper, final), ...edges(heavy, final), ...(lower ? edges(lower, final) : [])],
      side.out,
    )
  } else if (fold) {
    const upper = row(...parts.slice(0, fold))
    const lower = rotate(row(...parts.slice(fold)), 2)
    const final = craft(key)
    target = final.out[0]
    const side = rotate(stack(final, sink), 3)
    const w = Math.max(upper.w, lower.w, side.w + 1)
    const y = upper.h + gap
    block = combine(
      [
        [upper, shift < 0 ? w - upper.w : 0, 0],
        [lower, shift > 0 ? w - lower.w : 0, y + side.h],
        [side, w - side.w, y],
      ],
      [...edges(upper, final), ...edges(lower, final)],
      side.out,
    )
  } else {
    const final = Array.isArray(parts) ? stack(row(...parts), key, gap, shift) : parts
    target = final.out[0]
    const center = target.position.x + Math.floor((c.defs[target.definitionId].footprint.width - sink.w) / 2)
    block = stack(final, sink, 1, center - Math.floor((final.w - sink.w) / 2), belts)
  }
  const layout = lay(block, buffer ? overflow(key, target) : undefined)
  if (!layout) return
  const inputs = layout.nodes.filter((e) => e.definitionId === 'unloader_1')
  return { ...layout, target, sink: sink.out[0], inputs, rate, recipeId: r.id }
}

// Include the time for the output slots and the upstream belts to fill.
function pressureSeconds(key, rate) {
  if (key.startsWith('inn_drink_') || /^equip_script_4_[23]$/.test(key)) return 1260
  if (key === 'proc_battery_6') return 960
  if (rate === 6) return 780
  return key === 'xiranite_enr_powder' ? 720 : 600
}

function document(key, mode, layout) {
  const { nodes, target, sink, inputs, width, height, area, rate, recipeId } = layout
  const name = names[item(key)]
  const blueprintId = 'aic-terminal-' + key + '-' + mode
  const mainInputs = [...new Set(inputs.map((e) => e.config[lock]))]
  const wuling =
    nodes.some((e) => c.defs[e.definitionId].tags.includes('武陵')) ||
    mainInputs.some((i) => /copper|grass|xiranite|corp_|ranch|byproduct|sp_/.test(i))
  const tags = ['终端自建', modes[mode], ...mainInputs.map((k) => names[k])]
  const side = layout.branch
  const branch = side && {
    itemId: side.itemId,
    producerId: side.producer.id,
    sinkId: side.sink.id,
    splitterId: side.splitter.id,
    seconds: pressureSeconds(key, rate),
  }
  const buffered = sink.definitionId === 'storager_1'
  const summary = [
    width + '×' + height + ' 格',
    inputs.length + ' 取货口',
    ...(mode === 'minimal' ? [] : [rate + ' 件/分']),
    branch ? '满仓转产' + names[branch.itemId] : buffered ? '储存箱回仓' : '存货口',
  ].join(' · ')
  return {
    schemaVersion: 7,
    version: 'v1.3.0',
    blueprintId,
    name: name + ' · ' + modes[mode],
    aicRunSeconds: nodes.length > 250 ? 360 : nodes.length > 65 ? 240 : 150,
    description: summary + '。取料为' + mainInputs.map((k) => names[k]).join('、') + '。',
    baseId: wuling ? 'wuling_protocol_core' : 'valley4_protocol_core',
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
    initialGridPoint: { x: 0, y: 0 },
    regions: [],
    entities: Object.fromEntries(nodes.map(({ product, ...e }) => [e.id, e])),
    entityOrder: nodes.map((e) => e.id),
    slotLinks: inputs.map((e) => ({
      id: 'warehouse_' + e.id,
      linkType: 'share-all',
      source: { entityId: e.id, storageSlotGroupId: 'unloader_buffer', slotId: 'slot_1' },
      target: { entityId: 'warehouse', storageSlotGroupId: 'warehouse', slotId: e.config[lock] },
    })),
    aicWarehouse: { stock: Object.fromEntries(mainInputs.map((k) => [k, 90000])), rates: {} },
    aicMeta: {
      category: 'complete',
      author: 'AIC 自建',
      tags,
      mainInputs,
      mainOutputs: [item(key)],
      recipeId,
      terminal: { mode, summary, rate, area, pickups: inputs.length, finalId: target.id, sinkId: sink.id, branch },
    },
  }
}

export const targets = Object.keys(products({}))

export function generate(key, plans) {
  return Object.keys(modes).map((mode) => {
    const layout = candidate(key, mode === 'minimal', mode === 'buffer', plans[key][mode])
    if (!layout) throw Error('布局不再可用，请重新搜索 ' + key + ' ' + mode)
    return document(key, mode, layout)
  })
}

export const terminalLibrary = (plans) => targets.flatMap((key) => generate(key, plans))
