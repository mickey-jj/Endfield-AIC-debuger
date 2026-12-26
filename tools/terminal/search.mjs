// Run explicitly to refresh the small reproducible placement choices used by Vite.
import { writeFileSync } from 'node:fs'
import { candidate, targets } from './generate.mjs'
import { products } from './products.mjs'

function prefer(a, b, ports) {
  if (!b) return true
  const diff = a.inputs.length - b.inputs.length
  return ((ports && diff) || a.area - b.area || diff || a.nodes.length - b.nodes.length) < 0
}

function optimize(key, minimal, buffer) {
  let area, ports
  function consider(spec) {
    const a = candidate(key, minimal, buffer, spec)
    if (!a) return false
    a.spec = spec
    if (prefer(a, area, false)) area = a
    if (prefer(a, ports, true)) ports = a
    return true
  }
  const shareable = /battery_[3456]|equip_script_[34]$|bottled_.*_3$/.test(key)
  for (const split of minimal || !shareable ? [false] : [false, true]) {
    const parts = products({ minimal, split, buffer })[key]()
    if (!Array.isArray(parts)) {
      consider({})
      break
    }
    const half = Math.floor((parts.reduce((n, b) => n + b.w, 0) - 6) / 2)
    const offsets = new Set([0, 1, -1, 2, -2, half, -half, Math.floor(half / 2), -Math.floor(half / 2)])
    for (const reverse of parts.length > 1 ? [false, true] : [false]) {
      const base = { ...(reverse && { reverse }), ...(split && { split }) }
      const height = Math.max(...parts.map((b) => b.h))
      if (!minimal && !reverse && /^equip_script_4_[23]$/.test(key)) {
        for (const gap of [0, 1, 2]) for (const shift of [0, 1, -1, 2]) consider({ nest: true, gap, shift })
        if (key === 'equip_script_4_3')
          for (const gap of [0, 1, 2, 3, 4])
            for (const shift of [-2, -1, 0, 1, 2]) consider({ folded: true, gap, shift })
      }
      for (const gap of [-8, -6, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]) {
        if (gap + height < 2 || (gap < 1 && parts.length < 2)) continue
        let found = false
        for (const shift of offsets) {
          if (consider({ ...base, gap, shift })) found = true
        }
        if (found && gap >= 1) break
      }
      for (let fold = 1; fold < parts.length; fold++) {
        for (const shift of [0, 1, -1]) consider({ ...base, fold, shift, gap: 0 })
      }
    }
  }
  if (!area) throw Error('无法布线 ' + key + (minimal ? ' 最小' : buffer ? ' 防爆' : ' 满速'))
  return { area, ports }
}

const plans = {}
for (const key of targets) {
  const minimal = optimize(key, true, false).area
  const { area, ports } = optimize(key, false, false)
  const buffer = optimize(key, false, true).area
  const choices = { minimal, area, ports, buffer }
  plans[key] = Object.fromEntries(Object.entries(choices).map(([mode, winner]) => [mode, winner.spec]))
  console.log(key, ...Object.values(choices).map((w) => w.width + '×' + w.height + '/' + w.inputs.length))
}
writeFileSync(
  'tools/terminal/plans.json',
  '{\n' +
    Object.entries(plans)
      .map(([key, plan]) => '  "' + key + '": ' + JSON.stringify(plan))
      .join(',\n') +
    '\n}\n',
)
